import { Api } from './api';
import {
  cleanupDroppedPaths,
  el,
  mkBtn,
  modal,
  taskProgress,
  toast,
  type ModalApi,
} from './app';
import { batchState, profileState } from './workspace/state';
import BindleBatchDialog from './bindle/BindleBatchDialog.vue';
import BindleImportPreview from './bindle/BindleImportPreview.vue';
import {
  availableBindleSchemes,
  BindleBatch,
  BindlePreview,
  fetchBindleLookups,
  refreshWorkspaceAfterBindleImport,
} from './bindle/helpers';
import type {
  BindleBatchDialogOptions,
  BindleBatchFooterState,
  BindleBatchRecord,
  BindleImportPreviewOptions,
  BindleImportResult,
  BindleInspection,
  BindlePreviewFooterState,
  MaterialRole,
  SchemeDetails,
} from './bindle/types';

export { BindleBatch, BindlePreview };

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
  let m!: ModalApi;

  const cancelButton = mkBtn('取消', 'ghost', () => {
    if (!importing) m.close();
  });
  const importButton = mkBtn(verb, 'primary', async () => {
    const preview = m.getBodyComponent<InstanceType<typeof BindleImportPreview>>();
    if (importing || !preview) return;
    const collected = preview.collectImport();
    if (!collected) return;
    if (!reviewing) {
      preview.startReview();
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
      m.close();
      await refreshWorkspaceAfterBindleImport();
      toast(r.message, r.tampered && r.tampered.length ? 'err' : 'ok');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      importing = false;
      progress.close();
      // 窗口还开着（失败或只是停留）时恢复按钮；已关闭就不必再动它。
      if (m.mask.isConnected) {
        window.TidocUI?.setBusy(importButton, false);
        applyFooterState();
      }
    }
  });

  const applyFooterState = (): void => {
    importButton.textContent = !selectedCount
      ? '请选择条目'
      : reviewing
        ? `确认${verb} ${selectedCount} 条`
        : `${verb} ${selectedCount} 条`;
    importButton.disabled = !selectedCount;
  };

  m = modal({
    title: options.title || '导入绑定包',
    replace: options.replace ?? undefined,
    guard: () => !importing,
    wide: true,
    bodyComponent: BindleImportPreview,
    bodyProps: {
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
            replace: m.mask,
          });
          reopening = true;
          m.close();
        } catch (e) {
          resetSelect();
          toast((e as Error).message, 'err');
        } finally {
          importing = false;
        }
      },
    },
    onClose: () => {
      if (!reopening) options.onClose?.();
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
): ModalApi | null {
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

  let dialog!: ModalApi;
  const getBody = () =>
    dialog.getBodyComponent<InstanceType<typeof BindleBatchDialog>>();

  const footNote = el('span', 'modal-foot-note');
  const closeBtn = mkBtn('关闭', 'ghost', () => {
    getBody()?.handleCloseClick();
  });
  const runBtn = mkBtn('导入所选', 'primary', () => {
    getBody()?.handleRunClick();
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

  dialog = modal({
    title: '批量导入绑定包',
    key: 'bindle-batch',
    wide: true,
    bodyComponent: BindleBatchDialog,
    bodyProps: {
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
        dialog.close();
      },
    },
    footer: [footNote, closeBtn, runBtn],
    guard: () => !(getBody()?.isBusy() ?? false),
    onClose: () => {
      if (window.ActiveBindleBatch?.mask === dialog.mask) {
        window.ActiveBindleBatch = null;
      }
      releaseAllStaged();
    },
  });

  if (window.ActiveBindleBatch?.mask === dialog.mask) {
    return dialog;
  }

  window.ActiveBindleBatch = {
    mask: dialog.mask,
    isBusy: () => getBody()?.isBusy() ?? false,
    addPaths: (paths: string[], stagedPaths?: string[]) =>
      getBody()?.addPaths(paths, stagedPaths) ?? 0,
  };
  return dialog;
}
