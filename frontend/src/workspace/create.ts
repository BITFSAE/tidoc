import { PaymentAiUI } from '../payment-ai-ui';
import { AdapterUI } from '../adapter-ui';
import { Api } from '../api';
import { State } from './state';
import {
  $,
  el,
  esc,
  toast,
  taskProgress,
  CHECK_LABEL,
  fmtMoney,
  baseName,
  iconPdf,
  iconXml,
  iconImage,
  iconInspect,
  wrapSvg,
} from './common';
import { titleChoiceOptions, selectedClaimantId, claimantConfirmHtml } from './startup';
import { actualBatchId, refreshEntries } from './filters';
import { isBatchReimbursed, checkMessageLines } from './entries';
import { settlePaymentAmountAfterAdd } from './actions';
import { modal, mkBtn } from './modal';
import { openProfileManager } from './profiles';
import type { MaterialRole, ModalApi, SchemeDefinition, SchemeRecord } from '../adapter/types';

export type EntryMaterialPickKey = 'payment' | 'physical' | 'inspection';
export type NewEntryPickKey = 'pdf' | 'xml' | EntryMaterialPickKey;

export interface EntryRoleDescriptor {
  id: string;
  label?: string;
  order?: number;
  min_count?: number;
  presentation?: string;
}

interface NewEntryPicks {
  xml: string | null;
  pdf: string | null;
  payments: string[];
  physical: string[];
  inspection: string | null;
}

interface StateWithSchemes {
  schemes?: SchemeRecord[];
  scheme?: SchemeRecord | null;
}

interface ParseFilesPreviewResult {
  parsed: {
    invoice_no?: string;
    invoice_date?: string;
    seller?: string;
    buyer_name?: string;
    total?: string | number;
    items: unknown[];
  };
  check: {
    status: string;
    message?: string;
  };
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

  const picked: NewEntryPicks = { xml: null, pdf: null, payments: [], physical: [], inspection: null };
  const body = el('div') as HTMLElement;
  const schemeDefinition = (): SchemeDefinition | null => {
    const id = ($('[data-import-scheme]', body) as HTMLSelectElement | null)?.value;
    const stateSchemes = State as typeof State & StateWithSchemes;
    return (stateSchemes.schemes || []).find((scheme) => scheme.id === id)?.definition
      || stateSchemes.scheme?.definition
      || null;
  };

  function uploadTile(
    key: NewEntryPickKey,
    label: string,
    hint: string,
    ph: string,
    ico: string,
    attrs = '',
  ): string {
    return `<button type="button" class="upload-tile" data-tile="${key}" data-pick="${key}"${attrs}>
      <div class="ut-head"><span class="ut-title">${ico} ${label}</span><span class="ut-action">${ph}</span></div>
      <div class="ut-hint">${hint}</div>
      <div class="ut-name" id="ne-${key}-name" hidden></div>
    </button>`;
  }

  const utIco = (svg: string): string => wrapSvg(svg, 16);
  const materialTile = (role: EntryRoleDescriptor): string => {
    const key = ENTRY_ROLE_KEYS[role.id];
    const single = key === 'inspection';
    return uploadTile(
      key,
      esc(role.label || role.id),
      ENTRY_ROLE_HINTS[role.id](role),
      single ? '选择文件' : '选择图片',
      utIco(single ? iconInspect() : iconImage()),
      ' data-material-tile',
    );
  };

  body.innerHTML = `
    <div class="form-row">
      <label>抬头</label>
      <select id="neTitle">
        ${titleChoiceOptions(State.defaultEntryTitle)}
      </select>
    </div>
    ${claimantConfirmHtml()}
    <div class="upload-grid">
      ${uploadTile('pdf', '发票 PDF', '推荐上传', '选择文件', utIco(iconPdf()))}
      ${uploadTile('xml', '发票 XML', '识别更准', '选择文件', utIco(iconXml()))}
    </div>
    <div id="nePreview"></div>`;

  const roleFor = (key: EntryMaterialPickKey): EntryRoleDescriptor | undefined => (
    entryMaterialRoles(schemeDefinition()).find((item) => ENTRY_ROLE_KEYS[item.id] === key)
  );
  const roleLabel = (key: EntryMaterialPickKey): string => (
    roleFor(key)?.label || { payment: '付款截图', physical: '实物图', inspection: '查验单' }[key]
  );
  const showPickName = (key: NewEntryPickKey, paths: string[]): void => {
    const tile = body.querySelector(`[data-tile="${key}"]`) as HTMLElement | null;
    const nameEl = body.querySelector(`#ne-${key}-name`) as HTMLElement | null;
    if (!tile || !nameEl) return;
    nameEl.textContent = (key === 'pdf' || key === 'xml' || key === 'inspection')
      ? String(baseName(paths[0]))
      : `${paths.length} 张${roleLabel(key)}`;
    nameEl.hidden = false;
    tile.classList.add('has-file');
    const act = tile.querySelector('.ut-action');
    if (act) act.textContent = '已选';
  };
  const restorePicks = (): void => {
    if (picked.payments.length) showPickName('payment', picked.payments);
    if (picked.physical.length) showPickName('physical', picked.physical);
    if (picked.inspection) showPickName('inspection', [picked.inspection]);
  };

  function bindPick(node: Element): void {
    const btn = node as HTMLButtonElement;
    btn.onclick = async () => {
      const key = btn.dataset.pick as NewEntryPickKey | undefined;
      if (!key) return;
      try {
        const multiple = key === 'payment' || key === 'physical';
        const res = await Api.pickFiles(multiple);
        const paths = res.paths || [];
        if (!paths.length) return;
        if (key === 'payment') picked.payments = paths;
        else if (key === 'physical') picked.physical = paths;
        else if (key === 'inspection') picked.inspection = paths[0];
        else picked[key] = paths[0];
        showPickName(key, paths);
        if (key === 'xml' || key === 'pdf') await preview();
      } catch (e) {
        toast((e as Error).message, 'err');
      }
    };
  }

  // 换方案时只重建材料卡；发票文件仍按已选内容识别。
  const paintMaterialTiles = (): void => {
    const grid = body.querySelector('.upload-grid');
    if (!grid) return;
    grid.querySelectorAll('[data-material-tile]').forEach((tile) => tile.remove());
    grid.insertAdjacentHTML('beforeend', entryMaterialRoles(schemeDefinition()).map(materialTile).join(''));
    grid.querySelectorAll('[data-material-tile][data-pick], [data-material-tile] [data-pick]').forEach(bindPick);
  };

  body.querySelectorAll('[data-pick]').forEach(bindPick);

  async function preview(): Promise<void> {
    if (!picked.xml && !picked.pdf) return;
    const progress = taskProgress('正在识别发票信息…');
    try {
      const schemeId = ($('[data-import-scheme]', body) as HTMLSelectElement | null)?.value || null;
      const r = (await Api.parseFiles(picked.xml, picked.pdf, schemeId)) as ParseFilesPreviewResult;
      const p = r.parsed;
      const c = r.check;
      const prev = body.querySelector('#nePreview') as HTMLElement | null;
      if (prev) {
        prev.innerHTML = `
          <div class="detail-section" style="margin-top:18px">
            <h3>识别结果 <span class="badge ${c.status}">${CHECK_LABEL[c.status] || ''}</span></h3>
            <div class="kv">
              <span class="k">发票号码</span><span class="v-mono">${esc(p.invoice_no || '—')}</span>
              <span class="k">发票日期</span><span>${esc(p.invoice_date || '—')}</span>
              <span class="k">销售方</span><span>${esc(p.seller || '—')}</span>
              <span class="k">购买方抬头</span><span>${esc(p.buyer_name || '—')}</span>
              <span class="k">价税合计</span><span><b class="ne-preview-total">${fmtMoney(p.total)}</b></span>
              <span class="k">明细条数</span><span>${p.items.length}</span>
            </div>
            ${c.message ? `<ul class="hint warn compact-hint check-lines">${checkMessageLines(c.message).map((line) => `<li>${esc(line)}</li>`).join('')}</ul>` : ''}
          </div>`;
      }
      const titleSel = body.querySelector('#neTitle') as HTMLSelectElement | null;
      if (titleSel && !titleSel.value && p.buyer_name) titleSel.value = p.buyer_name;
    } catch (e) {
      toast('识别失败：' + (e as Error).message, 'err');
    } finally {
      progress.close();
    }
  }

  let saveBtn: HTMLButtonElement | null = null;
  let m!: ModalApi;
  const create = async (): Promise<void> => {
    const curBatchId = actualBatchId();
    const curBatchObj = curBatchId ? State.batches.find((b: { id: string }) => b.id === curBatchId) : null;
    const focusedReimbursed = !!(curBatchObj && isBatchReimbursed(curBatchObj));
    const targetBatchId = (curBatchId && !focusedReimbursed && !curBatchObj?.archived) ? curBatchId : null;
    window.TidocUI?.setBusy(saveBtn, true, '保存中…');
    const progress = taskProgress('正在保存条目并识别材料…');
    try {
      const paymentAiJobId = await PaymentAiUI.prepare(picked.payments, progress);
      const createdEntry = await Api.createEntry({
        profileId: selectedClaimantId(body),
        title: (body.querySelector('#neTitle') as HTMLSelectElement | null)?.value || '',
        xmlPath: picked.xml,
        pdfPath: picked.pdf,
        paymentPaths: picked.payments,
        physicalPaths: picked.physical,
        inspectionPath: picked.inspection,
        status: 'draft',
        schemeId: ($('[data-import-scheme]', body) as HTMLSelectElement | null)?.value || null,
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
      toast((e as Error).message, 'err');
    } finally {
      progress.close();
    }
  };

  body.insertAdjacentHTML('afterbegin', AdapterUI.chooser());
  paintMaterialTiles();
  const schemePicker = $('[data-import-scheme]', body) as HTMLSelectElement | null;
  if (schemePicker) {
    schemePicker.onchange = () => {
      const visible = new Set(entryMaterialRoles(schemeDefinition()).map((role) => ENTRY_ROLE_KEYS[role.id]));
      if (!visible.has('payment')) picked.payments = [];
      if (!visible.has('physical')) picked.physical = [];
      if (!visible.has('inspection')) picked.inspection = null;
      paintMaterialTiles();
      restorePicks();
      void preview();
    };
  }
  saveBtn = mkBtn('保存', 'primary', () => create()) as HTMLButtonElement;
  m = modal({
    title: '新建报账条目',
    subhead: '上传 PDF / XML 自动识别，材料不齐可先存草稿',
    wide: true,
    body,
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      saveBtn,
    ],
  });
}
