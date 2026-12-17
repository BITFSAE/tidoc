import { PaymentAiUI } from '../payment-ai-ui';
import { Api } from '../api';
import { mountVue } from '../mount';
import { State } from './state';
import {
  TITLE_SHORT,
  el,
  taskProgress,
  toast,
} from './common';
import { knownTitleValues, profileOptionsHtml } from './startup';
import { actualBatchId, refreshEntries } from './filters';
import { isBatchReimbursed } from './entries';
import { settlePaymentAmountAfterAdd } from './actions';
import { modal, mkBtn } from './modal';
import { openProfileManager } from './profiles';
import NewEntryModal from './create/NewEntryModal.vue';
import type {
  EntryMaterialPickKey,
  EntryRoleDescriptor,
  NewEntryFormValues,
  NewEntryPickKey,
  NewEntryTitleChoice,
} from './create/types';
import type { MaterialRole, ModalApi, SchemeDefinition, SchemeRecord } from '../adapter/types';

export type { EntryMaterialPickKey, EntryRoleDescriptor, NewEntryPickKey };

interface StateWithSchemes {
  schemes?: SchemeRecord[];
  scheme?: SchemeRecord | null;
}

// ------------------------------------------------------------------ 新建条目
// 新建条目弹窗里的材料卡：付款截图、实物图、查验单，按方案定义取舍和排序。
export const ENTRY_ROLE_KEYS: Record<string, EntryMaterialPickKey> = {
  payment_screenshot: 'payment',
  physical_image: 'physical',
  inspection_pdf: 'inspection',
};

export const ENTRY_ROLE_HINTS: Record<string, (role: EntryRoleDescriptor) => string> = {
  payment_screenshot: (role) => `可多张 · ${(role.min_count || 0) > 0 ? '必需' : '浅色背景'}`,
  physical_image: (role) => `可多张 · ${(role.min_count || 0) > 0 ? '必需' : '可选'}`,
  inspection_pdf: (role) => ((role.min_count || 0) > 0 ? '必需' : '可选'),
};

export const ENTRY_ROLE_DEFAULTS: EntryRoleDescriptor[] = [
  { id: 'payment_screenshot', label: '付款截图', order: 1 },
  { id: 'physical_image', label: '实物图', order: 3 },
  { id: 'inspection_pdf', label: '查验单 PDF', order: 4 },
];

export function entryMaterialRoles(definition?: Partial<SchemeDefinition> | null): EntryRoleDescriptor[] {
  if (!definition) return ENTRY_ROLE_DEFAULTS;
  const declared = Array.isArray(definition.declared_materials)
    ? new Set(definition.declared_materials)
    : null;
  return (definition.materials || [])
    .filter((role: MaterialRole) => (
      ENTRY_ROLE_KEYS[role.id]
      && role.presentation !== 'hidden'
      && (!declared || declared.has(role.id) || (role.min_count || 0) > 0)
    ))
    .sort((a, b) => (a.order || 0) - (b.order || 0));
}

export function openNewEntry(): void {
  if (!State.currentProfileId) {
    toast('请先创建报账人', 'err');
    openProfileManager(true);
    return;
  }

  const stateSchemes = State as typeof State & StateWithSchemes;
  const schemes = stateSchemes.schemes || [];
  const fallbackDefinition = stateSchemes.scheme?.definition || null;
  const initialSchemeId = stateSchemes.scheme?.id || schemes[0]?.id || '';
  const initialTitle = State.defaultEntryTitle || '';
  const titleChoices: NewEntryTitleChoice[] = [
    ...new Set([...knownTitleValues(), initialTitle].filter(Boolean)),
  ].map((value) => ({
    value,
    label: (TITLE_SHORT as Record<string, string>)[value] || value,
  }));
  const initialProfileId = State.currentProfileId || State.profiles[0]?.id || '';
  const profileOptionsMarkup = profileOptionsHtml(initialProfileId);

  const body = el('div') as HTMLElement;
  const mounted = mountVue<{ getValues: () => NewEntryFormValues }>(body, NewEntryModal, {
    schemes,
    fallbackDefinition,
    initialSchemeId,
    initialTitle,
    titleChoices,
    profileOptionsMarkup,
    initialProfileId,
  });

  let saveBtn: HTMLButtonElement | null = null;
  let m!: ModalApi;
  const create = async (): Promise<void> => {
    const values = mounted.instance.getValues();
    const picked = values.picks;
    const curBatchId = actualBatchId();
    const curBatchObj = curBatchId ? State.batches.find((b: { id: string }) => b.id === curBatchId) : null;
    const focusedReimbursed = !!(curBatchObj && isBatchReimbursed(curBatchObj));
    const targetBatchId = (curBatchId && !focusedReimbursed && !curBatchObj?.archived) ? curBatchId : null;
    window.TidocUI?.setBusy(saveBtn, true, '保存中…');
    const progress = taskProgress('正在保存条目并识别材料…');
    try {
      const paymentAiJobId = await PaymentAiUI.prepare(picked.payments, progress);
      const createdEntry = await Api.createEntry({
        profileId: values.profileId,
        title: values.title,
        xmlPath: picked.xml,
        pdfPath: picked.pdf,
        paymentPaths: picked.payments,
        physicalPaths: picked.physical,
        inspectionPath: picked.inspection,
        status: 'draft',
        schemeId: values.schemeId,
        batchId: targetBatchId,
        paymentAiJobId,
      });
      m.close();
      const payments = (createdEntry.attachments || [])
        .filter((att) => att.type === 'payment_screenshot')
        .map((att) => ({
          paid_amount: att.recognized_value || '',
          payment_ai: {
            needs_review: att.recognition_status === 'review',
            reason: att.recognition_message || '',
          },
        }));
      if (payments.length) await settlePaymentAmountAfterAdd(createdEntry.id, payments);
      await refreshEntries();
      toast(focusedReimbursed ? '当前批次已报销锁定，新导入条目已放入「未进批次」' : '已保存', 'ok');
    } catch (e) {
      window.TidocUI?.setBusy(saveBtn, false);
      toast(e instanceof Error ? e.message : String(e), 'err');
    } finally {
      progress.close();
    }
  };

  saveBtn = mkBtn('保存', 'primary', () => create()) as HTMLButtonElement;
  m = modal({
    title: '新建报账条目',
    subhead: '上传 PDF / XML 自动识别，材料不齐可先存草稿',
    wide: true,
    body,
    onClose: () => mounted.unmount(),
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      saveBtn,
    ],
  });
}
