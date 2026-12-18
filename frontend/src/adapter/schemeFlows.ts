import { Api } from '../api';
import {
  $,
  confirmDialog,
  el,
  loadBatches,
  mkBtn,
  modal,
  MULTI_CLAIMANT_KEY,
  openOnce,
  refreshEntries,
  refreshTitleOptions,
  toast,
} from '../app';
import BitfsaeRecoveryDialog from './BitfsaeRecoveryDialog.vue';
import CopySchemeDialog from './CopySchemeDialog.vue';
import ExportSchemeDialog from './ExportSchemeDialog.vue';
import ImportPackageDialog from './ImportPackageDialog.vue';
import RevisionHistoryDialog from './RevisionHistoryDialog.vue';
import SchemeSettingsPage from './SchemeSettingsPage.vue';
import SetupChoiceDialog from './SetupChoiceDialog.vue';
import { editFields, payees } from './entryFlows';
import { errorMessage } from './logic';
import {
  getCurrentScheme,
  getSchemes,
  operation,
  refresh,
  settings,
} from './schemeState';
import type {
  AdapterPreview,
  BitfsaeRecoveryState,
  ModalApi,
  SchemeRecord,
} from './types';

export async function setup(): Promise<void> {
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
    m = modal({
      title: '选择报账方案',
      bodyComponent: SetupChoiceDialog,
      bodyProps: {
        schemes: getSchemes(),
        onChoose: choose,
        onImport: async () => {
          const installed = await importPackage();
          if (installed) {
            const targetId = installed.id || installed.scheme_id;
            if (targetId) await choose(targetId);
          }
        },
      },
      footer: [],
      onClose: () => {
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

export async function maybePromptBitfsaeRecovery(
  recovery: BitfsaeRecoveryState | null = null,
): Promise<void> {
  if (!recovery?.should_prompt) return;
  if ($('#modalRoot')?.lastChild) return;
  type BitfsaeRecoveryExposed = { isOptOut: () => boolean; setError: (e: unknown) => void };
  let handled = false;
  let m: ModalApi;
  const dismiss = async () => {
    if (handled) return;
    handled = true;
    try {
      await Api.dismissBitfsaeSchemeRecovery(
        Boolean(m.getBodyComponent<BitfsaeRecoveryExposed>()?.isOptOut()),
      );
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
      m.getBodyComponent<BitfsaeRecoveryExposed>()?.setError(e);
      confirmBtn.disabled = false;
      skipBtn.disabled = false;
      confirmBtn.textContent = '回到 BITFSAE 方案';
    }
  });
  m = modal({
    title: '回到默认 BITFSAE 报账方案？',
    compact: true,
    bodyComponent: BitfsaeRecoveryDialog,
    bodyProps: { recovery },
    footer: [skipBtn, confirmBtn],
    onClose: () => {
      if (!handled) dismiss();
    },
  });
}

export async function initializeViewPreference(): Promise<void> {
  const preference = await Api.appPreference(MULTI_CLAIMANT_KEY, '');
  if (preference === '') {
    const value = settings()['profile.default_view'] === 'delegate' ? '1' : '0';
    await Api.setAppPreference(MULTI_CLAIMANT_KEY, value);
    localStorage.setItem(MULTI_CLAIMANT_KEY, value);
  }
}

export async function importPackage(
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
    type ImportPackageExposed = {
      getOptions: () => { mode: string; scheme_id: string | null; resolutions: Record<string, string> };
      isUnresolved: () => boolean;
      setError: (e: unknown) => void;
    };
    let installed: { id?: string; scheme_id?: string } | null = null;
    let m: ModalApi;
    let submit!: HTMLButtonElement;
    const syncSubmitState = (unresolved: boolean) => {
      submit.disabled = unresolved;
      submit.title = unresolved ? '请先为每项冲突选择处理方式' : '';
    };
    submit = mkBtn('安装方案', 'primary', async () => {
      const body = m.getBodyComponent<ImportPackageExposed>();
      if (!body) return;
      submit.disabled = true;
      submit.textContent = '安装中…';
      try {
        installed = await operation('安装报账方案', (id) =>
          Api.installAdapter(resolvedPreview.preview_id, body.getOptions(), id),
        );
        await refresh();
        m.close();
        toast('报账方案已安装', 'ok');
      } catch (error) {
        body.setError(error);
        submit.textContent = '安装方案';
        syncSubmitState(body.isUnresolved());
      }
    });
    m = modal({
      title: '导入报账方案',
      key: 'scheme-import',
      bodyComponent: ImportPackageDialog,
      bodyProps: {
        preview: resolvedPreview,
        schemes: getSchemes(),
        onSyncSubmit: syncSubmitState,
      },
      footer: [mkBtn('取消', 'ghost', () => m.close()), submit],
      onClose: () => {
        resolve(installed);
      },
    });
  });
}

export function openSettings(): Promise<unknown> {
  return openOnce('scheme-page', openSchemePage, '报账方案', { wide: true });
}

async function openSchemePage(pending: ModalApi): Promise<void> {
  await refresh();
  const current = getCurrentScheme();
  if (!current) return;
  const [initialScheme, fieldsDesc, allSchemes] = await Promise.all([
    Api.schemeDetails(current.id),
    Api.getFormDescription('scheme', current.id, current.id).catch((): null => null),
    Api.listSchemes(true),
  ]);
  if (!pending.mask.isConnected) return;

  type SchemeSettingsPageExposed = {
    dirtyCount: () => number;
    confirmLeave: () => Promise<boolean>;
    resetAll: () => void;
    save: () => Promise<void>;
  };
  const note = el('span', 'modal-foot-note');
  let dialog: ModalApi | null = null;

  const save = mkBtn('保存更改', 'primary', () =>
    dialog?.getBodyComponent<SchemeSettingsPageExposed>()?.save(),
  );
  const resetAll = mkBtn('全部恢复默认', 'ghost', async () => {
    const ok = await confirmDialog({
      title: '恢复默认设置',
      message: '将当前方案的所有自定义设置恢复为默认值？',
      confirmText: '恢复默认',
      danger: true,
    });
    if (ok) dialog?.getBodyComponent<SchemeSettingsPageExposed>()?.resetAll();
  });

  const syncFooter = (count: number) => {
    note.textContent = count ? `有 ${count} 项未保存的更改` : '';
    note.classList.toggle('is-dirty', count > 0);
    save.disabled = count === 0;
    save.textContent = count ? `保存 ${count} 项更改` : '保存更改';
  };

  dialog = modal({
    title: '报账方案',
    wide: true,
    key: 'scheme-page',
    bodyComponent: SchemeSettingsPage,
    bodyProps: {
      initialScheme,
      initialSchemes: getSchemes(),
      initialHasSchemeFields: Boolean(fieldsDesc?.fields?.length),
      initialStopped: allSchemes.filter((s) => s.disabled),
      onRefreshState: async () => {
        await refresh();
        return getSchemes();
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
    },
    guard: () => dialog?.getBodyComponent<SchemeSettingsPageExposed>()?.confirmLeave() ?? true,
    replace: pending.mask,
    footer: [resetAll, note, mkBtn('关闭', 'ghost', () => dialog?.requestClose()), save],
  });
  syncFooter(dialog.getBodyComponent<SchemeSettingsPageExposed>()?.dirtyCount() ?? 0);
}

async function copy(
  scheme: SchemeRecord,
  onCopied: ((copied?: SchemeRecord | null) => Promise<void>) | null = null,
): Promise<void> {
  type CopySchemeExposed = { getName: () => string; setError: (e: unknown) => void };
  let m: ModalApi;
  let submitBtn: HTMLButtonElement;
  const submit = async () => {
    const body = m.getBodyComponent<CopySchemeExposed>();
    if (!body) return;
    window.TidocUI?.setBusy(submitBtn, true);
    try {
      const copied = await Api.copyScheme(scheme.id, body.getName());
      await refresh();
      m.close();
      if (onCopied) await onCopied(copied);
      toast('已复制方案', 'ok');
    } catch (e) {
      body.setError(e);
    } finally {
      window.TidocUI?.setBusy(submitBtn, false);
    }
  };
  submitBtn = mkBtn('复制', 'primary', submit);
  m = modal({
    title: '复制报账方案',
    key: 'scheme-copy',
    compact: true,
    bodyComponent: CopySchemeDialog,
    bodyProps: { initialName: `${scheme.name} 副本` },
    footer: [mkBtn('取消', 'ghost', () => m.close()), submitBtn],
  });
}

async function exportScheme(scheme: SchemeRecord): Promise<void> {
  type ExportSchemeExposed = {
    getValues: () => Record<string, string>;
    setError: (e: unknown) => void;
  };
  let m: ModalApi;
  const exportBtn = mkBtn('导出', 'primary', async () => {
    const body = m.getBodyComponent<ExportSchemeExposed>();
    if (!body) return;
    window.TidocUI?.setBusy(exportBtn, true);
    try {
      const r = await Api.exportAdapter(scheme.id, body.getValues());
      if (!r.path) {
        body.setError(new Error(r.message || '请填写修改后的方案标识'));
        return;
      }
      m.close();
      await Api.openPath(r.path);
      toast('方案已导出', 'ok');
    } catch (e) {
      body.setError(e);
    } finally {
      window.TidocUI?.setBusy(exportBtn, false);
    }
  });
  m = modal({
    title: '导出报账方案',
    key: 'scheme-export',
    bodyComponent: ExportSchemeDialog,
    bodyProps: { scheme },
    footer: [mkBtn('取消', 'ghost', () => m.close()), exportBtn],
  });
}

async function revisionHistory(
  scheme: SchemeRecord,
  beforeChange: (() => boolean | Promise<boolean>) | undefined,
  onChanged: (() => Promise<void>) | undefined,
): Promise<void> {
  const records = await Api.schemeRevisionHistory(scheme.id);
  let m: ModalApi;
  m = modal({
    title: '历史版本',
    key: 'scheme-history',
    bodyComponent: RevisionHistoryDialog,
    bodyProps: {
      scheme,
      records,
      beforeChange,
      onChanged,
      onCloseModal: () => m.close(),
    },
    footer: [mkBtn('完成', 'primary', () => m.close())],
  });
}
