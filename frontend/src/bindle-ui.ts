import { createApp } from 'vue';
import { Api } from './api';
import {
  cleanupDroppedPaths,
  el,
  mkBtn,
  modal,
  taskProgress,
  toast,
} from './app';
import { batchState, profileState } from './workspace/state';
import BindleBatchDialog from './bindle/BindleBatchDialog.vue';
import BindleImportPreview from './bindle/BindleImportPreview.vue';
import {
  availableBindleSchemes,
  BindleBatch,
  bindleBatchOptionLabel,
  BindlePreview,
  fetchBindleLookups,
  refreshWorkspaceAfterBindleImport,
  sortBindleBatches,
} from './bindle/helpers';
import type {
  BindleBatchActions,
  BindleBatchDialogOptions,
  BindleBatchFooterState,
  BindleBatchRecord,
  BindleImportPreviewOptions,
  BindleImportResult,
  BindleInspection,
  BindlePreviewActions,
  BindlePreviewFooterState,
  MaterialRole,
  ModalHandle,
  SchemeDetails,
} from './bindle/types';

export {
  BindleBatch,
  bindleBatchOptionLabel,
  BindlePreview,
  sortBindleBatches,
};

export type {
  ActiveBindleBatchHandle,
  BindleAttachment,
  BindleBatchDialogOptions,
  BindleBatchRecord,
  BindleBatchReport,
  BindleBatchRow,
  BindleBatchRowState,
  BindleBatchSummary,
  BindleDecisionSummary,
  BindleEntry,
  BindleImportAction,
  BindleImportOptions,
  BindleImportPreviewOptions,
  BindleImportResult,
  BindleInspection,
  BindleMergeItem,
  BindleMergePreview,
  BindlePreviewDefaults,
  BindleProfile,
  BindleTargetResult,
  ModalHandle,
} from './bindle/types';

export async function openBindleImportPreview(
  path: string,
  insp: BindleInspection,
  options: BindleImportPreviewOptions = {},
): Promise<void> {
  const { batches, tags } = await fetchBindleLookups();
  const entries = insp.entries || [];
  const sourceScheme = insp.target_scheme_id || null;
  const targetScheme = (await Api.schemeDetails(sourceScheme)) as SchemeDetails;

  const entryMaterialRoles: Record<number, MaterialRole[]> = {};
  for (const [index, entry] of entries.entries()) {
    const mapping = entry.role_mapping_preview;
    if (mapping?.requires_explicit_mapping?.length) {
      let roles = targetScheme.definition.materials;
      if (entry.existing_entry_id) {
        const existing = (await Api.getEntry(entry.existing_entry_id)) as {
          material_roles?: MaterialRole[];
        };
        roles = existing.material_roles || roles;
      }
      entryMaterialRoles[index] = roles;
    }
  }

  const verb = options.confirmLabel || '导入';
  let reopening = false;
  let importing = false;
  let reviewing = false;
  let selectedCount = entries.length;
  let actions: BindlePreviewActions | null = null;
  let m: ModalHandle | null = null;

  const cancelButton = mkBtn('取消', 'ghost', () => {
    if (!importing) m?.close();
  });
  let importButton: HTMLButtonElement;

  const applyFooterState = (): void => {
    if (!importButton) return;
    importButton.textContent = !selectedCount
      ? '请选择条目'
      : reviewing
        ? `确认${verb} ${selectedCount} 条`
        : `${verb} ${selectedCount} 条`;
    importButton.disabled = !selectedCount;
  };

  importButton = mkBtn(verb, 'primary', async () => {
    if (importing || !actions) return;
    const collected = actions.collectImport();
    if (!collected) return;
    if (!reviewing) {
      actions.startReview();
      return;
    }
    const { tampered, options: importOptions } = collected;
    importing = true;
    const progress = taskProgress(
      options.progressText || '正在导入条目和材料…',
    );
    window.TidocUI?.setBusy(
      importButton,
      true,
      options.busyText || '正在导入…',
    );
    try {
      const r: BindleImportResult = options.applyImport
        ? await options.applyImport(Boolean(tampered), importOptions)
        : ((await Api.importBindle(
            path,
            profileState.currentProfileId || '',
            Boolean(tampered),
            importOptions,
          )) as BindleImportResult);
      options.onImported?.(r);
      progress.update('正在刷新条目列表…');
      m?.close();
      await refreshWorkspaceAfterBindleImport();
      toast(r.message, r.tampered && r.tampered.length ? 'err' : 'ok');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      importing = false;
      progress.close();
      // 窗口还开着（失败或只是停留）时恢复按钮；已关闭就不必再动它。
      if (m?.mask?.isConnected) {
        window.TidocUI?.setBusy(importButton, false);
        applyFooterState();
      }
    }
  });

  const body = el('div');
  const app = createApp(BindleImportPreview, {
    path,
    insp,
    options,
    batches,
    tags,
    entryMaterialRoles,
    schemes: availableBindleSchemes(),
    sourceScheme,
    onFooterUpdate: (state: BindlePreviewFooterState) => {
      selectedCount = state.selectedCount;
      reviewing = state.reviewing;
      applyFooterState();
    },
    onChangeScheme: async (nextScheme: string, resetSelect: () => void) => {
      if (importing) {
        resetSelect();
        return;
      }
      importing = true;
      try {
        const updated = options.reopenWithScheme
          ? await options.reopenWithScheme(nextScheme)
          : await Api.inspectBindle(path, nextScheme);
        await openBindleImportPreview(path, updated, {
          ...options,
          replace: m?.mask,
        });
        reopening = true;
        m?.close();
      } catch (e) {
        resetSelect();
        toast((e as Error).message, 'err');
      } finally {
        importing = false;
      }
    },
    onRegisterActions: (registered: BindlePreviewActions) => {
      actions = registered;
    },
  });
  app.mount(body);

  m = modal({
    title: options.title || '导入绑定包',
    replace: options.replace ?? undefined,
    guard: () => !importing,
    wide: true,
    body,
    onClose: () => {
      app.unmount();
      if (!reopening && options.onClose) options.onClose();
    },
    footer: [cancelButton, importButton],
  });
}

export async function importBindleFlow(path: string): Promise<void> {
  if (!profileState.currentProfileId) {
    toast('请先创建报账人', 'err');
    return;
  }
  const progress = taskProgress('正在检查绑定包完整性…');
  try {
    const insp = (await Api.inspectBindle(
      path,
      profileState.scheme?.id,
    )) as BindleInspection;
    progress.close();
    await openBindleImportPreview(path, insp);
  } finally {
    progress.close();
  }
}

export function openBindleBatch(
  initialPaths: string[],
  onCloseOrOptions?: (() => void) | BindleBatchDialogOptions,
): ModalHandle | null {
  const opts: BindleBatchDialogOptions =
    typeof onCloseOrOptions === 'function'
      ? { onClose: onCloseOrOptions }
      : onCloseOrOptions || {};
  const cleanupSet = new Set<string>(opts.cleanupPaths || []);
  const releaseAllStaged = (): void => {
    const list = [...cleanupSet];
    cleanupSet.clear();
    if (list.length && typeof cleanupDroppedPaths === 'function') {
      void cleanupDroppedPaths(list);
    }
    opts.onClose?.();
  };
  if (!profileState.currentProfileId) {
    releaseAllStaged();
    toast('请先创建报账人', 'err');
    return null;
  }

  const initialBatches: BindleBatchRecord[] = [...(batchState.batches || [])];
  const initialTags: string[] = [...(batchState.allTags || [])];
  const initialScheme: string = profileState.scheme?.id || '';

  const actionsRef: { current: BindleBatchActions | null } = { current: null };
  let dialog: ModalHandle | null = null;

  const footNote = el('span', 'modal-foot-note');
  const closeBtn = mkBtn('关闭', 'ghost', () => {
    actionsRef.current?.handleCloseClick();
  });
  const runBtn = mkBtn('导入所选', 'primary', () => {
    actionsRef.current?.handleRunClick();
  });

  const applyFooter = (state: BindleBatchFooterState): void => {
    footNote.textContent = state.footNoteText;
    closeBtn.hidden = state.closeHidden;
    closeBtn.disabled = state.closeDisabled;
    closeBtn.textContent = state.closeText;
    runBtn.disabled = state.runDisabled;
    runBtn.classList.toggle('is-busy', state.runBusy);
    runBtn.textContent = state.runText;
  };

  const body = el('div');
  const app = createApp(BindleBatchDialog, {
    initialPaths,
    initialBatches,
    initialTags,
    initialScheme,
    schemes: availableBindleSchemes(),
    cleanupSet,
    onFooterUpdate: applyFooter,
    onOpenPreview: (
      path: string,
      insp: BindleInspection,
      previewOptions: BindleImportPreviewOptions,
    ) => openBindleImportPreview(path, insp, previewOptions),
    onRequestCloseDialog: () => {
      dialog?.close();
    },
    onRegisterActions: (registered: BindleBatchActions) => {
      actionsRef.current = registered;
    },
  });
  app.mount(body);

  dialog = modal({
    title: '批量导入绑定包',
    key: 'bindle-batch',
    wide: true,
    body,
    footer: [footNote, closeBtn, runBtn],
    guard: () => !(actionsRef.current?.isBusy() ?? false),
    onClose: () => {
      actionsRef.current?.markClosed();
      app.unmount();
      if (window.ActiveBindleBatch?.mask === dialog?.mask) {
        window.ActiveBindleBatch = null;
      }
      releaseAllStaged();
    },
  });

  if (!dialog.body.contains(body)) {
    actionsRef.current?.markClosed();
    app.unmount();
    return dialog;
  }

  window.ActiveBindleBatch = {
    mask: dialog.mask,
    isBusy: () => actionsRef.current?.isBusy() ?? false,
    addPaths: (paths: string[], stagedPaths?: string[]) =>
      actionsRef.current?.addPaths(paths, stagedPaths) ?? 0,
  };
  actionsRef.current?.startInitialInspect();
  return dialog;
}
