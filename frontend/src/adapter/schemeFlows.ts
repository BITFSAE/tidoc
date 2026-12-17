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
import { mountVue } from '../mount';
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
      schemes: getSchemes(),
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

export async function maybePromptBitfsaeRecovery(
  recovery: BitfsaeRecoveryState | null = null,
): Promise<void> {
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
      schemes: getSchemes(),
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
    initialSchemes: getSchemes(),
    initialHasSchemeFields: Boolean(fieldsDesc?.fields?.length),
    initialStopped: allSchemes.filter((s) => s.disabled),
    hostEl: body,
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
