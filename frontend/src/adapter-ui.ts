/* Scheme controls share the existing invoice work surface and compact dialogs. */
import { Api } from './api';
import {
  $,
  applyOcrUiVisibility,
  confirmDialog,
  el,
  loadBatches,
  mkBtn,
  modal,
  MULTI_CLAIMANT_KEY,
  openOnce,
  refreshEntries,
  refreshTitleOptions,
  State,
  syncEntryAfterChange,
  TITLE_CLASS,
  TITLE_SHORT,
  toast,
} from './app';
import BitfsaeRecoveryDialog from './adapter/BitfsaeRecoveryDialog.vue';
import BatchFieldsDialog, { type BatchBindingSectionData } from './adapter/BatchFieldsDialog.vue';
import BatchFillDialog from './adapter/BatchFillDialog.vue';
import CopySchemeDialog from './adapter/CopySchemeDialog.vue';
import EditFieldsDialog from './adapter/EditFieldsDialog.vue';
import EntryAdapterSection from './adapter/EntryAdapterSection.vue';
import ExportJobsDialog from './adapter/ExportJobsDialog.vue';
import ExportSchemeDialog from './adapter/ExportSchemeDialog.vue';
import ImportPackageDialog from './adapter/ImportPackageDialog.vue';
import OperationDialog from './adapter/OperationDialog.vue';
import PayeeEditDialog from './adapter/PayeeEditDialog.vue';
import PayeesDialog from './adapter/PayeesDialog.vue';
import PrintDialog from './adapter/PrintDialog.vue';
import RebindDialog from './adapter/RebindDialog.vue';
import RevisionHistoryDialog from './adapter/RevisionHistoryDialog.vue';
import SchemeSettingsPage from './adapter/SchemeSettingsPage.vue';
import SetupChoiceDialog from './adapter/SetupChoiceDialog.vue';
import {
  afterCheck,
  cardActions,
  chooserMarkup,
  defaultSelected,
  errorMessage,
  exportOutputRows,
  exportRowState,
  materialSplitOutputs,
  mergeMaterialMemory,
  outputDescription,
  outputSettingsForm,
  payeeModes as computePayeeModes,
  reviewerControlMarkup,
  reviewerRequiredFor,
  roleAttachments,
  runStep,
  settingApplies,
  splitDiagnostics,
  titleColors,
  usesPayee as computeUsesPayee,
} from './adapter/logic';
import { mountVue } from './mount';
import type { SchemaField as FormField } from './adapter/types';
import type {
  AdapterPreview,
  BitfsaeRecoveryState,
  EntryRecord,
  MaterialRole,
  ModalApi,
  PayeeRecord,
  RebindPlan,
  SchemaFormInstance,
  SchemeDefinition,
  SchemeRecord,
  SettingCatalogSpec,
} from './adapter/types';

let schemes: SchemeRecord[] = [];
let current: SchemeRecord | null = null;

function settings(): Record<string, unknown> {
  return current?.definition?.effective_settings || {};
}

function reviewerRequired(): boolean {
  return reviewerRequiredFor(settings());
}

function reviewerControl(id: string, value = ''): string {
  return reviewerControlMarkup(settings(), id, value);
}

function payeeModes(definition: SchemeDefinition | undefined = current?.definition): Set<string> {
  return computePayeeModes(definition);
}

function usesPayee(definition: SchemeDefinition | undefined = current?.definition): boolean {
  return computeUsesPayee(definition);
}

function chooser(selected = ''): string {
  return chooserMarkup(schemes, current, selected);
}

async function operation<T>(message: string, action: (id: string) => Promise<T>): Promise<T> {
  const id =
    typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : Date.now().toString(16) + Math.random().toString(16).slice(2);
  const body = el('div');
  body.setAttribute('aria-busy', 'true');
  const mounted = mountVue<{ setStatus: (text: string) => void }>(body, OperationDialog, {
    initialMessage: message,
  });

  let settled = false;
  let polling = false;
  const cancel = mkBtn('取消操作', 'ghost', async () => {
    cancel.disabled = true;
    mounted.instance.setStatus('正在取消，等待当前步骤完成…');
    await Api.cancelAdapterOperation(id);
  });
  const dialog = modal({
    title: message,
    body,
    footer: [cancel],
    onClose: () => {
      mounted.unmount();
      if (!settled) Api.cancelAdapterOperation(id).catch(() => {});
    },
  });
  const timer = window.setInterval(async () => {
    if (polling || settled) return;
    polling = true;
    try {
      const state = await Api.adapterOperationStatus(id);
      if (state && !cancel.disabled) {
        mounted.instance.setStatus(
          (state.message || message) + (state.total ? ` ${state.completed}/${state.total}` : ''),
        );
      }
    } catch {
      // ignore transient polling failure
    } finally {
      polling = false;
    }
  }, 400);
  try {
    return await action(id);
  } finally {
    settled = true;
    clearInterval(timer);
    dialog.close();
  }
}

async function refresh(): Promise<void> {
  schemes = await Api.listSchemes();
  current = schemes.find((s) => s.is_default) || schemes[0] || null;
  State.schemes = schemes;
  State.scheme = current;
  State.titleProfiles = current?.definition?.scheme?.titles || [];
  for (const key of Object.keys(TITLE_CLASS)) delete TITLE_CLASS[key];
  for (const key of Object.keys(TITLE_SHORT)) delete TITLE_SHORT[key];
  const colors = titleColors(State.titleProfiles);
  State.titleProfiles.forEach((title, index) => {
    TITLE_CLASS[title.name] = `title-${colors[index]}`;
    TITLE_SHORT[title.name] = title.short_name || title.name;
  });
  State.defaultPaidToInvoice = Boolean(settings()['entry.default_paid_to_invoice']);
  State.defaultEntryTitle =
    State.titleProfiles.find((t) => t.id === settings()['entry.default_title_id'])?.name || '';
  State.materialRequirements = await Api.materialRequirements();
  const paymentAi = await Api.paymentAiSettings();
  State.paymentAiEnabled = Boolean(paymentAi.enabled && paymentAi.available);
  State.paymentAiAvailable = Boolean(paymentAi.available);
  applyOcrUiVisibility();
}

async function setup(): Promise<void> {
  const status = await Api.adapterSetupState();
  if (status.needs_legacy_preferences) {
    const preferences: Record<string, string> = {};
    for (const key of status.legacy_preference_keys || []) {
      const value = localStorage.getItem(key);
      if (value !== null) preferences[key] = value;
    }
    await Api.completeAdapterSetup(status.default_scheme_id ?? null, preferences);
  }
  await refresh();
  if (!status.needs_selection) return;
  await new Promise<void>((resolve) => {
    const body = el('div');
    let finished = false;
    let m: ModalApi;
    const choose = async (id: string) => {
      try {
        await Api.completeAdapterSetup(id);
        await refresh();
        finished = true;
        m.close();
        resolve();
      } catch (error) {
        toast(errorMessage(error), 'err');
      }
    };
    const mounted = mountVue(body, SetupChoiceDialog, {
      schemes,
      onChoose: choose,
      onImport: async () => {
        const installed = await importPackage();
        if (installed) {
          const targetId = installed.id || installed.scheme_id;
          if (targetId) await choose(targetId);
        }
      },
    });
    m = modal({
      title: '选择报账方案',
      body,
      footer: [],
      onClose: () => {
        mounted.unmount();
        if (!finished) {
          setTimeout(async () => {
            await setup();
            resolve();
          }, 0);
        }
      },
    });
  });
}

async function maybePromptBitfsaeRecovery(recovery: BitfsaeRecoveryState | null = null): Promise<void> {
  if (!recovery?.should_prompt) return;
  if ($('#modalRoot')?.lastChild) return;
  const body = el('div');
  const mounted = mountVue<{ isOptOut: () => boolean; setError: (e: unknown) => void }>(
    body,
    BitfsaeRecoveryDialog,
    { recovery },
  );
  let handled = false;
  let m: ModalApi;
  const dismiss = async () => {
    if (handled) return;
    handled = true;
    try {
      await Api.dismissBitfsaeSchemeRecovery(mounted.instance.isOptOut());
    } catch {
      // ignore dismiss error
    }
  };
  const skipBtn = mkBtn('暂不切换', 'ghost', async () => {
    skipBtn.disabled = true;
    await dismiss();
    m.close();
  });
  const confirmBtn = mkBtn('回到 BITFSAE 方案', 'primary', async () => {
    confirmBtn.disabled = true;
    skipBtn.disabled = true;
    confirmBtn.textContent = '切换中…';
    try {
      const res = await Api.restoreDefaultBitfsaeScheme();
      handled = true;
      await refresh();
      await refreshTitleOptions();
      await loadBatches();
      await refreshEntries();
      m.close();
      const detail = res?.rebound_entries ? `，已更新 ${res.rebound_entries} 条在办条目` : '';
      toast(`已切换回「${res?.target_scheme_name || 'BITFSAE 车队报账'}」${detail}`, 'ok');
    } catch (e) {
      mounted.instance.setError(e);
      confirmBtn.disabled = false;
      skipBtn.disabled = false;
      confirmBtn.textContent = '回到 BITFSAE 方案';
    }
  });
  m = modal({
    title: '回到默认 BITFSAE 报账方案？',
    compact: true,
    body,
    footer: [skipBtn, confirmBtn],
    onClose: () => {
      if (!handled) dismiss();
      mounted.unmount();
    },
  });
}

async function initializeViewPreference(): Promise<void> {
  const preference = await Api.appPreference(MULTI_CLAIMANT_KEY, '');
  if (preference === '') {
    const value = settings()['profile.default_view'] === 'delegate' ? '1' : '0';
    await Api.setAppPreference(MULTI_CLAIMANT_KEY, value);
    localStorage.setItem(MULTI_CLAIMANT_KEY, value);
  }
}

async function importPackage(
  path: string | null = null,
): Promise<{ id?: string; scheme_id?: string } | null> {
  let preview: AdapterPreview | null;
  try {
    preview = await operation('校验报账方案', (id) =>
      path ? Api.inspectAdapter(path, id) : Api.chooseAdapterFile(id),
    );
  } catch (error) {
    toast(errorMessage(error), 'err');
    return null;
  }
  if (!preview) return null;
  const resolvedPreview = preview;

  return new Promise((resolve) => {
    const body = el('div');
    let installed: { id?: string; scheme_id?: string } | null = null;
    let m: ModalApi;
    const submit = mkBtn('安装方案', 'primary', async () => {
      submit.disabled = true;
      submit.textContent = '安装中…';
      try {
        installed = await operation('安装报账方案', (id) =>
          Api.installAdapter(resolvedPreview.preview_id, mounted.instance.getOptions(), id),
        );
        await refresh();
        m.close();
        toast('报账方案已安装', 'ok');
      } catch (error) {
        mounted.instance.setError(error);
        submit.textContent = '安装方案';
        syncSubmitState(mounted.instance.isUnresolved());
      }
    });
    const syncSubmitState = (unresolved: boolean) => {
      submit.disabled = unresolved;
      submit.title = unresolved ? '请先为每项冲突选择处理方式' : '';
    };
    const mounted = mountVue<{
      getOptions: () => { mode: string; scheme_id: string | null; resolutions: Record<string, string> };
      isUnresolved: () => boolean;
      setError: (e: unknown) => void;
    }>(body, ImportPackageDialog, {
      preview: resolvedPreview,
      schemes,
      hostEl: body,
      onSyncSubmit: syncSubmitState,
    });
    m = modal({
      title: '导入报账方案',
      key: 'scheme-import',
      body,
      footer: [mkBtn('取消', 'ghost', () => m.close()), submit],
      onClose: () => {
        mounted.unmount();
        resolve(installed);
      },
    });
  });
}

function openSettings(): Promise<unknown> {
  return openOnce('scheme-page', openSchemePage, '报账方案', { wide: true });
}

async function openSchemePage(pending: ModalApi): Promise<void> {
  await refresh();
  if (!current) return;
  const [initialScheme, fieldsDesc, allSchemes] = await Promise.all([
    Api.schemeDetails(current.id),
    Api.getFormDescription('scheme', current.id, current.id).catch((): null => null),
    Api.listSchemes(true),
  ]);
  if (!pending.mask.isConnected) return;

  const body = el('div');
  const note = el('span', 'modal-foot-note');
  let dialog: ModalApi | null = null;

  const save = mkBtn('保存更改', 'primary', () => mounted.instance.save());
  const resetAll = mkBtn('全部恢复默认', 'ghost', async () => {
    const ok = await confirmDialog({
      title: '恢复默认设置',
      message: '将当前方案的所有自定义设置恢复为默认值？',
      confirmText: '恢复默认',
      danger: true,
    });
    if (ok) mounted.instance.resetAll();
  });

  const syncFooter = (count: number) => {
    note.textContent = count ? `有 ${count} 项未保存的更改` : '';
    note.classList.toggle('is-dirty', count > 0);
    save.disabled = count === 0;
    save.textContent = count ? `保存 ${count} 项更改` : '保存更改';
  };

  const mounted = mountVue<{
    dirtyCount: () => number;
    confirmLeave: () => Promise<boolean>;
    resetAll: () => void;
    save: () => Promise<void>;
  }>(body, SchemeSettingsPage, {
    initialScheme,
    initialSchemes: schemes,
    initialHasSchemeFields: Boolean(fieldsDesc?.fields?.length),
    initialStopped: allSchemes.filter((s) => s.disabled),
    hostEl: body,
    onRefreshState: async () => {
      await refresh();
      return schemes;
    },
    onSyncFooter: syncFooter,
    onScrollTop: () => {
      if (dialog) dialog.body.scrollTop = 0;
    },
    onImportPackage: () => importPackage(),
    onOpenPayees: (schemeId: string) => payees(schemeId),
    onOpenCopy: (scheme: SchemeRecord, onCopied: (copied?: SchemeRecord | null) => Promise<void>) =>
      copy(scheme, onCopied),
    onOpenExport: (scheme: SchemeRecord) => exportScheme(scheme),
    onOpenHistory: (
      scheme: SchemeRecord,
      beforeChange: () => Promise<boolean>,
      onChanged: () => Promise<void>,
    ) => revisionHistory(scheme, beforeChange, onChanged),
    onOpenEditFields: (scope: string, ownerId: string, schemeId: string) =>
      editFields(scope, ownerId, schemeId),
  });

  if (!pending.mask.isConnected) {
    mounted.unmount();
    return;
  }

  dialog = modal({
    title: '报账方案',
    wide: true,
    body,
    key: 'scheme-page',
    guard: () => mounted.instance.confirmLeave(),
    replace: pending.mask,
    footer: [resetAll, note, mkBtn('关闭', 'ghost', () => dialog?.requestClose()), save],
    onClose: () => mounted.unmount(),
  });
  syncFooter(mounted.instance.dirtyCount());
}

async function copy(
  scheme: SchemeRecord,
  onCopied: ((copied?: SchemeRecord | null) => Promise<void>) | null = null,
): Promise<void> {
  const body = el('div');
  const mounted = mountVue<{ getName: () => string; setError: (e: unknown) => void }>(
    body,
    CopySchemeDialog,
    { initialName: `${scheme.name} 副本` },
  );
  let m: ModalApi;
  let submitBtn: HTMLButtonElement;
  const submit = async () => {
    window.TidocUI?.setBusy(submitBtn, true);
    try {
      const copied = await Api.copyScheme(scheme.id, mounted.instance.getName());
      await refresh();
      m.close();
      if (onCopied) await onCopied(copied);
      toast('已复制方案', 'ok');
    } catch (e) {
      mounted.instance.setError(e);
    } finally {
      window.TidocUI?.setBusy(submitBtn, false);
    }
  };
  submitBtn = mkBtn('复制', 'primary', submit);
  m = modal({
    title: '复制报账方案',
    key: 'scheme-copy',
    compact: true,
    body,
    footer: [mkBtn('取消', 'ghost', () => m.close()), submitBtn],
    onClose: () => mounted.unmount(),
  });
}

async function exportScheme(scheme: SchemeRecord): Promise<void> {
  const body = el('div');
  const mounted = mountVue<{
    getValues: () => Record<string, string>;
    setError: (e: unknown) => void;
  }>(body, ExportSchemeDialog, { scheme });
  let m: ModalApi;
  const exportBtn = mkBtn('导出', 'primary', async () => {
    window.TidocUI?.setBusy(exportBtn, true);
    try {
      const r = await Api.exportAdapter(scheme.id, mounted.instance.getValues());
      if (!r.path) {
        mounted.instance.setError(new Error(r.message || '请填写修改后的方案标识'));
        return;
      }
      m.close();
      await Api.openPath(r.path);
      toast('方案已导出', 'ok');
    } catch (e) {
      mounted.instance.setError(e);
    } finally {
      window.TidocUI?.setBusy(exportBtn, false);
    }
  });
  m = modal({
    title: '导出报账方案',
    key: 'scheme-export',
    body,
    footer: [mkBtn('取消', 'ghost', () => m.close()), exportBtn],
    onClose: () => mounted.unmount(),
  });
}

async function editFields(
  scope: string,
  ownerId: string,
  schemeId: string | null = null,
  revisionId: string | null = null,
  onSaved: (() => Promise<void>) | null = null,
): Promise<void> {
  try {
    const description = await Api.getFormDescription(scope, ownerId, schemeId, revisionId);
    const body = el('div');
    const mounted = mountVue<{
      values: () => Record<string, unknown>;
      errors: (e: unknown) => void;
    }>(body, EditFieldsDialog, { description, scope, ownerId });
    let m: ModalApi;
    const save = mkBtn('保存', 'primary', async () => {
      save.disabled = true;
      try {
        await Api.saveExtensionValues(
          scope,
          ownerId,
          mounted.instance.values(),
          description.scheme_id || null,
          description.version ?? null,
          description.revision_id || null,
        );
        m.close();
        if (onSaved) await onSaved();
        toast('已保存', 'ok');
      } catch (e) {
        mounted.instance.errors(e);
      } finally {
        save.disabled = false;
      }
    });
    m = modal({
      title: '报账信息',
      body,
      footer: [mkBtn('取消', 'ghost', () => m.close()), save],
      onClose: () => mounted.unmount(),
    });
  } catch (e) {
    toast(errorMessage(e), 'err');
  }
}

function payees(
  schemeId?: string,
  onClose?: (() => void | Promise<void>) | undefined,
): Promise<unknown> {
  return openOnce(
    'payees',
    (pending) => payeesPage(schemeId, onClose, pending),
    '个人收款信息',
  );
}

async function payeesPage(
  schemeId: string | undefined = current?.id,
  onClose: (() => void | Promise<void>) | undefined,
  pending: ModalApi,
): Promise<void> {
  const targetSchemeId = schemeId || current?.id || '';
  const [initialPeople, initialScheme, initialClaimants] = await Promise.all([
    Api.listPayees(),
    Api.schemeDetails(targetSchemeId),
    Api.listProfiles(),
  ]);
  if (!pending.mask.isConnected) return;

  const body = el('div', 'settings-shell payees-dialog');
  const mounted = mountVue<{ reload: () => Promise<void> }>(body, PayeesDialog, {
    schemeId: targetSchemeId,
    initialPeople,
    initialScheme,
    initialClaimants,
    hostEl: body,
    onEditPayee: (person: PayeeRecord | null, sid: string, onSaved: () => Promise<void>) =>
      editPayee(person, sid, onSaved),
  });
  let m: ModalApi;
  m = modal({
    title: '个人收款信息',
    key: 'payees',
    replace: pending.mask,
    body,
    onClose: () => {
      mounted.unmount();
      if (onClose) onClose();
    },
    footer: [
      mkBtn('新建收款对象', 'ghost', () =>
        editPayee(null, targetSchemeId, () => mounted.instance.reload()),
      ),
      mkBtn('完成', 'primary', () => m.close()),
    ],
  });
}

async function editPayee(
  person: PayeeRecord | null,
  schemeId: string,
  onSaved: () => Promise<void>,
): Promise<void> {
  const scheme = await Api.schemeDetails(schemeId);
  const body = el('div');
  const mounted = mountVue<{
    values: () => Record<string, unknown>;
    errors: (e: unknown) => void;
  }>(body, PayeeEditDialog, { person, scheme });
  const hasPayeeFields = (scheme.definition.fields || []).some((f: FormField) => f.scope === 'payee');
  let m: ModalApi;
  const save = mkBtn('保存', 'primary', async () => {
    window.TidocUI?.setBusy(save, true);
    try {
      const values = mounted.instance.values();
      for (const field of ['name', 'personnel_id', 'contact', 'bank_name', 'account_number']) {
        values[field] = values[field] ?? '';
      }
      const updated = await Api.savePayee(person?.id || null, values);
      m.close();
      await onSaved();
      if (hasPayeeFields && updated.id) await editFields('payee', updated.id, schemeId);
    } catch (e) {
      mounted.instance.errors(e);
    } finally {
      window.TidocUI?.setBusy(save, false);
    }
  });
  m = modal({
    title: person ? '编辑收款对象' : '新建收款对象',
    key: 'payee-edit',
    body,
    footer: [mkBtn('取消', 'ghost', () => m.close()), save],
    onClose: () => mounted.unmount(),
  });
}

async function revisionHistory(
  scheme: SchemeRecord,
  beforeChange: (() => boolean | Promise<boolean>) | undefined,
  onChanged: (() => Promise<void>) | undefined,
): Promise<void> {
  const records = await Api.schemeRevisionHistory(scheme.id);
  const body = el('div', 'settings-shell');
  let m: ModalApi;
  const mounted = mountVue(body, RevisionHistoryDialog, {
    scheme,
    records,
    beforeChange,
    onChanged,
    onCloseModal: () => m.close(),
  });
  m = modal({
    title: '历史版本',
    key: 'scheme-history',
    body,
    footer: [mkBtn('完成', 'primary', () => m.close())],
    onClose: () => mounted.unmount(),
  });
}

async function rebind(ids: string[]): Promise<void> {
  await refresh();
  const entries = await Promise.all(ids.map((id) => Api.getEntry(id)));
  const body = el('div');
  let m: ModalApi;
  const preview = mkBtn('预览变化', 'ghost', () => mounted.instance.runPreview());
  const submit = mkBtn('应用到这些条目', 'primary', async () => {
    const plan = mounted.instance.getPlan();
    if (!plan) return;
    submit.disabled = true;
    try {
      await operation('应用报账方案', (id) => Api.applyRebind(plan.preview_id, id));
      m.close();
      await refreshEntries();
      toast('已应用并记录规则变化', 'ok');
    } catch (e) {
      mounted.instance.setError(e);
      submit.disabled = false;
    }
  });
  submit.disabled = true;

  const mounted = mountVue<{
    runPreview: () => Promise<void>;
    getPlan: () => RebindPlan | null;
    setError: (e: unknown) => void;
  }>(body, RebindDialog, {
    ids,
    entries,
    schemes,
    hostEl: body,
    onSyncButtons: ({
      previewDisabled,
      submitDisabled,
    }: {
      previewDisabled: boolean;
      submitDisabled: boolean;
    }) => {
      preview.disabled = previewDisabled;
      submit.disabled = submitDisabled;
    },
  });

  m = modal({
    title: '更改条目报账方案',
    body,
    footer: [mkBtn('取消', 'ghost', () => m.close()), preview, submit],
    onClose: () => mounted.unmount(),
  });
}

async function attachRole(
  entry: EntryRecord,
  role: MaterialRole,
  onSaved: () => Promise<void>,
): Promise<void> {
  try {
    const picked = await Api.pickFiles(
      true,
      role.extensions?.length
        ? [`${role.label} (${role.extensions.map((e) => '*' + e).join(';')})`]
        : null,
    );
    const paths = picked.paths || [];
    for (const path of paths) {
      let type = role.id.startsWith('custom:') ? 'other' : role.id;
      if (role.id === 'invoice') {
        type = String(path).toLowerCase().endsWith('.xml') ? 'invoice_xml' : 'invoice_pdf';
      }
      await Api.addAttachment(entry.id, path, type, '', { role_id: role.id });
    }
    if (paths.length) await onSaved();
  } catch (e) {
    toast(errorMessage(e), 'err');
  }
}

const decoratedEntryCleanups = new WeakMap<HTMLElement, () => void>();

// 详情页的材料分组由 DetailAttachments.vue 渲染；这里只补一个折叠的方案信息区：报账字段、规则提示、来源方案和变更记录。
function decorateEntry(
  body: HTMLElement,
  entry: EntryRecord,
  refreshDetail: () => Promise<void>,
): void {
  decoratedEntryCleanups.get(body)?.();
  const section = el('details', 'detail-section minor-section adapter-entry');
  const mounted = mountVue(section, EntryAdapterSection, {
    entry,
    onEditFields: () => editFields('entry', entry.id, null, null, refreshDetail),
    onRebind: () => rebind([entry.id]),
  });
  decoratedEntryCleanups.set(body, mounted.unmount);
  body.append(section);
}

async function batchFields(batchId: string): Promise<void> {
  const batch = await Api.getBatch(batchId);
  const entries = await Promise.all((batch.entry_ids || []).map((id) => Api.getEntry(id)));
  const bindings = new Map(
    entries
      .filter((e) => Boolean(e.scheme_id))
      .map((e) => [
        `${e.scheme_id}:${e.scheme_revision_id || ''}`,
        { id: e.scheme_id as string, revision: e.scheme_revision_id || '' },
      ]),
  );
  if (!bindings.size && batch.default_scheme_id) {
    bindings.set(`${batch.default_scheme_id}:${batch.default_revision_id || ''}`, {
      id: batch.default_scheme_id,
      revision: batch.default_revision_id || '',
    });
  }
  const people = await Api.listPayees();
  const definitions: SchemeDefinition[] = [];
  const sections: BatchBindingSectionData[] = [];

  for (const { id, revision } of bindings.values()) {
    const scheme = await Api.schemeDetails(id);
    const example = entries.find((e) => e.scheme_id === id && e.scheme_revision_id === revision);
    const definition =
      (example?.adapter?.definition as SchemeDefinition | undefined | null) || scheme.definition;
    definitions.push(definition);
    sections.push({
      id,
      revision,
      scheme,
      hasBatchFields: (definition.fields || []).some((f: FormField) => f.scope === 'batch'),
      hasSinglePayee: payeeModes(definition).has('single'),
      selectedPayeeId: batch.payee_mappings?.[id]?.id || '',
    });
  }

  let outputForm: SchemaFormInstance | null = null;
  if (definitions.length) {
    const firstId = [...bindings.values()][0].id;
    const scheme = await Api.schemeDetails(firstId);
    const catalog: Record<string, SettingCatalogSpec> =
      scheme.settings_catalog || scheme.settings_descriptions || {};
    const combined: Pick<SchemeDefinition, 'scheme' | 'effective_settings'> = {
      scheme: { settings: {}, titles: [] },
      effective_settings: {},
    };
    for (const definition of definitions) {
      for (const [key, policy] of Object.entries(definition.scheme.settings || {})) {
        if (!combined.scheme.settings[key] || 'fixed' in policy || policy.editable === false) {
          combined.scheme.settings[key] = policy;
          combined.effective_settings[key] = definition.effective_settings[key];
        }
      }
    }
    const keys = Object.keys(catalog).filter(
      (key) =>
        (catalog[key].scopes || []).includes('batch') &&
        definitions.some((d) => settingApplies(key, d)),
    );
    outputForm = outputSettingsForm(combined, catalog, keys, batch.output_settings || {});
  }

  const body = el('div');
  let m: ModalApi;
  const mounted = mountVue(body, BatchFieldsDialog, {
    batch,
    sections,
    people,
    outputSettingsForm: outputForm,
    onEditFields: (scope: string, ownerId: string, schemeId: string, revisionId: string) =>
      editFields(scope, ownerId, schemeId, revisionId),
  });
  m = modal({
    title: '批次报账信息',
    body,
    footer: [mkBtn('完成', 'primary', () => m.close())],
    onClose: () => mounted.unmount(),
  });
}

function print(ids: string[]): Promise<unknown> | undefined {
  if (!ids?.length) {
    toast('请先选择条目', 'err');
    return undefined;
  }
  return openOnce('print', (pending) => printDialog(ids, pending), '打印导出', { wide: true });
}

async function printDialog(ids: string[], pending: ModalApi): Promise<void> {
  try {
    const [entries, initialPeople, component] = await Promise.all([
      Promise.all(ids.map((id) => Api.getEntry(id))),
      Api.listPayees(),
      Api.printComponentStatus(),
    ]);
    const schemeIds = [
      ...new Set(
        entries
          .filter((e) => Boolean(e.adapter?.definition && e.scheme_id))
          .map((e) => e.scheme_id as string),
      ),
    ];
    const liveSchemes = new Map<string, SchemeRecord>(
      await Promise.all(schemeIds.map(async (id): Promise<[string, SchemeRecord]> => [id, await Api.schemeDetails(id)])),
    );
    if (!pending.mask.isConnected) return;

    const body = el('div', 'settings-shell export-dialog');
    const note = el('span', 'modal-foot-note');
    let m: ModalApi | null = null;

    const cancel = mkBtn('取消', 'ghost', () => mounted.instance.handleCancel());
    const run = mkBtn('生成', 'primary', () => mounted.instance.handleRun());

    const mounted = mountVue<{
      handleRun: () => Promise<void>;
      handleCancel: () => Promise<void>;
      cleanup: () => void;
    }>(body, PrintDialog, {
      ids,
      entries,
      initialPeople,
      component,
      liveSchemes,
      hostEl: body,
      getModal: () => m,
      onSyncFooter: ({
        noteText,
        runDisabled,
        runText,
        cancelDisabled,
        cancelText,
      }: {
        noteText: string;
        runDisabled: boolean;
        runText: string;
        cancelDisabled: boolean;
        cancelText: string;
      }) => {
        note.textContent = noteText;
        run.disabled = runDisabled;
        run.textContent = runText;
        cancel.disabled = cancelDisabled;
        cancel.textContent = cancelText;
      },
      onOpenPayees: (sid: string | undefined, onClose: () => Promise<void>) => payees(sid, onClose),
      onEditFields: (scope: string, ownerId: string, sid: string, rev: string) =>
        editFields(scope, ownerId, sid, rev),
      onOpenJobs: (focusId: string | null) => jobs(focusId),
    });

    if (!pending.mask.isConnected) {
      mounted.unmount();
      return;
    }

    m = modal({
      title: '打印导出',
      subhead: `已选 ${entries.length} 个条目`,
      key: 'print',
      replace: pending.mask,
      wide: true,
      body,
      footer: [note, cancel, run],
      onClose: () => {
        mounted.instance.cleanup();
        mounted.unmount();
      },
    });
    if (!run.disabled) run.focus({ preventScroll: true });
  } catch (e) {
    if (pending.mask.isConnected) toast(errorMessage(e), 'err');
  }
}

async function batchFill(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const descriptions = await Promise.all(ids.map((id) => Api.getFormDescription('entry', id)));
  const first = descriptions[0];
  const fields = (first.fields || []).filter((f: FormField) =>
    descriptions.every(
      (d) =>
        d.package_id === first.package_id &&
        (d.fields || []).some(
          (other: FormField) =>
            other.id === f.id &&
            other.type === f.type &&
            JSON.stringify(other.options || []) === JSON.stringify(f.options || []),
        ),
    ),
  );
  const body = el('div');
  const mounted = mountVue<{
    getSelectedFieldId: () => string;
    getValue: () => unknown;
    errors: (e: unknown) => void;
  }>(body, BatchFillDialog, { fields, hostEl: body });
  let m: ModalApi;
  m = modal({
    title: '批量填写报账信息',
    body,
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      mkBtn('保存到所选条目', 'primary', async () => {
        try {
          const id = mounted.instance.getSelectedFieldId();
          await Api.batchSaveExtensionValues(ids, id, mounted.instance.getValue());
          m.close();
          await refreshEntries();
        } catch (e) {
          mounted.instance.errors(e);
        }
      }),
    ],
    onClose: () => mounted.unmount(),
  });
}

function bindCardActions(root: ParentNode, entry: EntryRecord): void {
  for (const button of root.querySelectorAll<HTMLElement>('[data-card-role]')) {
    const roleId = button.dataset.cardRole;
    if (!roleId) continue;
    button.onclick = async (event: MouseEvent) => {
      event.stopPropagation();
      if (event.detail > 1) {
        event.preventDefault();
        return;
      }
      try {
        const detail = await Api.getEntry(entry.id);
        const role = (detail.material_roles || []).find((r) => r.id === roleId);
        if (role) {
          await attachRole(detail, role, () =>
            syncEntryAfterChange(entry.id, { affectsStatus: true }),
          );
        }
      } catch (e) {
        toast(errorMessage(e), 'err');
      }
    };
    button.oncontextmenu = async (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      try {
        const detail = await Api.getEntry(entry.id);
        const list = roleAttachments(detail, roleId);
        const latest = list[list.length - 1];
        if (!latest) {
          toast('当前条目还没有该材料', 'err');
          return;
        }
        await Api.openAttachment(latest.id);
      } catch (e) {
        toast(errorMessage(e), 'err');
      }
    };
    button.ondblclick = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
    };
  }
}

function jobs(focusId: string | null = null): Promise<unknown> {
  return openOnce('export-jobs', (pending) => jobsPage(focusId, pending), '导出记录', {
    wide: true,
  });
}

async function jobsPage(focusId: string | null = null, pending: ModalApi): Promise<void> {
  const records = await Api.listExportJobs();
  if (!pending.mask.isConnected) return;
  const body = el('div', 'settings-shell');
  let m: ModalApi;
  const mounted = mountVue(body, ExportJobsDialog, {
    records,
    focusId,
    hostEl: body,
    onCloseModal: () => m.close(),
    onReopenJobs: (id: string | null) => jobs(id),
  });
  m = modal({
    title: '导出记录',
    key: 'export-jobs',
    replace: pending.mask,
    wide: true,
    body,
    footer: [mkBtn('完成', 'primary', () => m.close())],
    onClose: () => mounted.unmount(),
  });
}

export const AdapterUI = {
  setup,
  maybePromptBitfsaeRecovery,
  initializeViewPreference,
  refresh,
  openSettings,
  importPackage,
  reviewerRequired,
  reviewerControl,
  settings,
  usesPayee,
  payeeModes,
  settingApplies,
  defaultSelected,
  exportOutputRows,
  outputDescription,
  exportRowState,
  runStep,
  afterCheck,
  splitDiagnostics,
  editFields,
  payees,
  decorateEntry,
  chooser,
  print,
  rebind,
  batchFields,
  batchFill,
  cardActions,
  bindCardActions,
  attachRole,
  roleAttachments,
  jobs,
  materialSplitOutputs,
  mergeMaterialMemory,
};
