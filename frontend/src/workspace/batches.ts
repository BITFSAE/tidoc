import { nextTick, shallowReactive } from 'vue';
import { Api, type Batch, type BatchListResponse } from '../api';
import { HubUI } from '../hub-ui';
import BatchFoldersBar from '../batches/BatchFoldersBar.vue';
import {
  mergeVisibleBatchOrder,
  startBatchDragController,
  syncFolderTrackScroll,
} from '../batches/folderBar';
import {
  runArchiveBatchFlow,
  runCreateBatchFlow,
  runDeleteBatchFlow,
  runRenameBatchFlow,
} from '../batches/lifecycle';
import {
  runAddSelectionToBatch,
  runChangeSelectionProfile,
} from '../batches/membership';
import { buildBatchMenuEntries, presentBatchMenu } from '../batches/menu';
import { runBatchReimbursementDialog } from '../batches/reimbursement';
import {
  asErrMessage,
  asHubBatches,
  batchSharedInfo,
  batchSharedMarkHtml,
  hubBatchIndicatorHtml,
} from '../batches/shared';
import {
  runManageTagsFlow,
  runRenameTagFlow,
  runTagSelectionFlow,
} from '../batches/tags';
import type {
  BatchEntrySummary,
  BatchFlowCallbacks,
  BatchFolderBarState,
  BatchLike,
  BatchMenuOptions,
  BatchModalHandle,
  BatchSelectionArg,
} from '../batches/types';
import { mountVue, type MountedVue } from '../mount';
import { $, VIEW_BATCH_FILTER_KEY, toast } from './common';
import { syncFilterControlStates } from './entries';
import {
  ARCHIVED_BATCH_ID,
  actualBatchId,
  inArchivedShelf,
  refreshEntries,
  UNBATCHED_BATCH_ID,
} from './filters';
import {
  applyTitleOptions,
  persistViewPreference,
  syncHorizontalScrollers,
} from './startup';
import { batchState, selectionState } from './state';

export type { BatchLike, BatchModalHandle };
export { batchSharedInfo, batchSharedMarkHtml };

const flowCallbacks: BatchFlowCallbacks = {
  loadBatches: () => loadBatches(),
  focusBatch: (batchId) => focusBatch(batchId),
  refreshEntries: () => refreshEntries(),
};

// ------------------------------------------------------------------ 批次（运营组）
// 启动时先取一次批次列表用于校验恢复的批次视图，首次拉条目时直接复用。
export async function loadBatches(): Promise<BatchListResponse | Batch[] | null> {
  try {
    const result = await Api.listBatches(true);
    applyBatchListing(result);
    return result;
  } catch (err) {
    toast(`批次统计刷新失败：${asErrMessage(err)}`, 'err');
    return null;
  }
}

// 上次查看的批次可能已被删除；只保留仍存在的批次和「未进批次」「已归档」两个范围。
export function validateRestoredBatchFilter(): boolean {
  const id = batchState.batchFilter;
  if (!id || id === UNBATCHED_BATCH_ID || id === ARCHIVED_BATCH_ID) return false;
  if (batchState.batches.some((batch) => batch.id === id)) return false;
  batchState.batchFilter = '';
  batchState.currentBatch = null;
  persistViewPreference(VIEW_BATCH_FILTER_KEY, '');
  renderBatchFolders();
  return true;
}

export function applyBatchListing(result: BatchListResponse | Batch[] | null | undefined): void {
  batchState.batches = Array.isArray(result) ? result : (result?.batches || []);
  batchState.unbatchedCount = Array.isArray(result) ? 0 : Number(result?.unbatched_count || 0);
  const current = batchState.batches.find((batch) => batch.id === batchState.currentBatch?.id);
  if (current) batchState.currentBatch = { ...batchState.currentBatch, ...current };
  if (typeof HubUI !== 'undefined' && typeof HubUI.syncFromBatches === 'function') {
    HubUI.syncFromBatches(asHubBatches(batchState.batches));
  }
  renderBatchFolders();
}

export let renderedBatchShelf: boolean | null = null;
export let renderedBatchFilter: string | null = null;

let mountedFolderBar: MountedVue | null = null;
let mountedFolderHost: HTMLElement | null = null;
let needsTrackReset = false;
const folderBarState: BatchFolderBarState = shallowReactive({
  trackEpoch: 0,
  syncSeq: 0,
});

export function renderBatchFolders(): void {
  const wrap = $('#batchFolders') as HTMLElement | null;
  if (!wrap) return;
  const folders = batchState.batches.filter((b) => !b.archived);
  const archived = batchState.batches.filter((b) => b.archived);
  const shelf = inArchivedShelf();
  if (!folders.length && !archived.length && !batchState.batchFilter && !batchState.unbatchedCount) {
    if (mountedFolderBar) {
      mountedFolderBar.unmount();
      mountedFolderBar = null;
      mountedFolderHost = null;
    }
    wrap.innerHTML = '';
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');

  // 重绘会换掉整条批次栏：同一范围内保留横向滚动位置，切换到别的批次时再把它滚进视野。
  const previousTrack = wrap.querySelector('.batch-folder-track') as HTMLElement | null;
  const keepScroll = previousTrack && renderedBatchShelf === shelf ? previousTrack.scrollLeft : 0;
  const revealActive = renderedBatchFilter !== batchState.batchFilter;
  renderedBatchShelf = shelf;
  renderedBatchFilter = batchState.batchFilter;

  if (needsTrackReset) {
    folderBarState.trackEpoch += 1;
    needsTrackReset = false;
  }
  folderBarState.syncSeq += 1;
  const seq = folderBarState.syncSeq;

  const applyAfterPatch = () => {
    if (seq !== folderBarState.syncSeq || !wrap.isConnected) return;
    syncFolderTrackScroll(wrap, keepScroll, revealActive);
  };

  if (!mountedFolderBar || mountedFolderHost !== wrap) {
    if (mountedFolderBar) mountedFolderBar.unmount();
    mountedFolderHost = wrap;
    mountedFolderBar = mountVue(wrap, BatchFoldersBar, {
      barState: folderBarState,
      onFocusBatch: (id: string) => { void focusBatch(id); },
      onOpenMenu: (x: number, y: number, b: Batch, options?: BatchMenuOptions) => {
        openBatchMenu(x, y, b, options);
      },
      onNewBatch: () => { void newBatchFlow(); },
      onStartDrag: (ev: PointerEvent, track: HTMLElement, chip: HTMLElement) => {
        startBatchDrag(ev, track, chip);
      },
      getHubIndicatorHtml: (batch: Batch) => hubBatchIndicatorHtml(batch),
      onAfterUpdate: () => syncHorizontalScrollers(),
    });
    applyAfterPatch();
  } else {
    void nextTick(applyAfterPatch);
  }
}

export function startBatchDrag(downEvent: PointerEvent, track: HTMLElement, chip: HTMLElement): void {
  startBatchDragController(downEvent, track, chip, (after) => {
    needsTrackReset = true;
    void saveBatchOrder(after);
  });
}

export async function saveBatchOrder(visibleIds: string[]): Promise<void> {
  const { order, reordered } = mergeVisibleBatchOrder(batchState.batches, visibleIds);
  batchState.batches = reordered;
  try {
    const result = await Api.reorderBatches(order);
    batchState.batches = result.batches || batchState.batches;
    batchState.unbatchedCount = Number(result.unbatched_count || 0);
  } catch (err) {
    toast(asErrMessage(err), 'err');
    await loadBatches();
    return;
  }
  renderBatchFolders();
}

export function focusBatch(batchId?: string | null): Promise<unknown> {
  const requested = batchId || '';
  if (requested && requested === batchState.batchFilter) {
    batchState.batchFilter = inArchivedShelf() ? ARCHIVED_BATCH_ID : '';
  } else {
    batchState.batchFilter = requested;
  }
  persistViewPreference(VIEW_BATCH_FILTER_KEY, batchState.batchFilter);
  batchState.currentBatch = null;
  batchState.hubScopeBatchId = '';
  batchState.hubScopeEntries = null;
  applyTitleOptions(batchState.batches.find((batch) => batch.id === actualBatchId()));
  syncFilterControlStates();
  selectionState.selected.clear();
  selectionState.lastSelectedId = null;
  renderBatchFolders();
  return refreshEntries();
}

export function hasArchivedBatches(): boolean {
  return batchState.batches.some((batch) => batch.archived);
}

export function openBatchMenu(
  x: number,
  y: number,
  b: BatchLike,
  options?: BatchMenuOptions,
): void {
  const entries = buildBatchMenuEntries(b, {
    focusBatch: (id) => focusBatch(id),
    renameBatch: (batch) => renameBatchFlow(batch),
    openReimbursement: (batch) => openBatchReimbursementDialog(batch),
    archiveBatch: (batch) => archiveBatchFlow(batch),
    deleteBatch: (batch) => deleteBatchFlow(batch),
  });
  presentBatchMenu(x, y, entries, options);
}

export function deleteBatchFlow(batchSummary: BatchLike): Promise<void> {
  return runDeleteBatchFlow(batchSummary, flowCallbacks);
}

export function archiveBatchFlow(batch: BatchLike): Promise<void> {
  return runArchiveBatchFlow(batch, flowCallbacks);
}

export function renameBatchFlow(b: BatchLike): Promise<void> {
  return runRenameBatchFlow(b, flowCallbacks);
}

export let batchReimbursementOpening = false;
export let batchReimbursementDialog: BatchModalHandle | null = null;

export function openBatchReimbursementDialog(batchSummary: BatchLike): Promise<void> {
  return runBatchReimbursementDialog(batchSummary, {
    ...flowCallbacks,
    isOpenOrOpening: () => batchReimbursementOpening || Boolean(batchReimbursementDialog?.mask?.isConnected),
    setOpening: (opening) => { batchReimbursementOpening = opening; },
    getDialog: () => batchReimbursementDialog,
    setDialog: (dialog) => { batchReimbursementDialog = dialog; },
  });
}

export function newBatchFlow(presetIds?: string[]): Promise<void> {
  return runCreateBatchFlow(presetIds, flowCallbacks);
}

export function addSelectionToBatch(idsArg?: BatchSelectionArg): Promise<void> {
  return runAddSelectionToBatch(idsArg, {
    ...flowCallbacks,
    createBatch: (ids) => newBatchFlow(ids),
  });
}

export function openEntryBatchFlow(entry: BatchEntrySummary): Promise<void> {
  return addSelectionToBatch([entry.id]);
}

export function tagSelectionFlow(idsArg?: BatchSelectionArg): Promise<void> {
  return runTagSelectionFlow(idsArg, flowCallbacks);
}

export function changeSelectionProfile(
  idsArg?: BatchSelectionArg,
  selectedProfileId = '',
): Promise<void> {
  return runChangeSelectionProfile(idsArg, selectedProfileId, flowCallbacks);
}

export function manageTagsFlow(): Promise<void> {
  return runManageTagsFlow(flowCallbacks);
}

export function renameTagFlow(oldTag: string): void {
  runRenameTagFlow(oldTag, flowCallbacks);
}
