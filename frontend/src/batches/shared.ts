import type { ApiError } from '../api';
import { HubUI } from '../hub-ui';
import type { HubBatchLink, TidocBatch } from '../hub/types';
import { esc, toast, uiIcon } from '../workspace/common';
import { selectionHasReimbursed } from '../workspace/entries';
import { batchState, selectionState } from '../workspace/state';
import type { Batch, BatchLike, BatchSelectionArg, BatchShareMeta } from './types';

export function asErrMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String((error as ApiError).message ?? error);
  }
  return String(error);
}

export function asHubBatch(batch: BatchLike): TidocBatch {
  return batch as unknown as TidocBatch;
}

export function asHubBatches(batches: Batch[]): TidocBatch[] {
  return batches as unknown as TidocBatch[];
}

export function isHubConnected(): boolean {
  return typeof HubUI !== 'undefined' && HubUI.isConnected();
}

export function isHubAdmin(): boolean {
  return typeof HubUI !== 'undefined' && HubUI.isAdmin();
}

export function hubBatchInfo(batch?: BatchLike | null): HubBatchLink | null {
  if (!batch || typeof HubUI === 'undefined' || typeof HubUI.batchInfo !== 'function') return null;
  return HubUI.batchInfo(asHubBatch(batch));
}

export function hubBatchIndicatorHtml(batch?: BatchLike | null): string {
  if (!batch || typeof HubUI === 'undefined' || typeof HubUI.batchIndicatorHtml !== 'function') {
    return '';
  }
  return HubUI.batchIndicatorHtml(asHubBatch(batch)) || '';
}

export function batchSharedInfo(batch?: BatchLike | null): BatchShareMeta | null {
  if (!batch) return null;
  const full = batch.shared_batch
    ? batch
    : ((batchState.batches || []).find((item) => item.id === batch.id) || batch);
  return hubBatchInfo(full) || full?.shared_batch || null;
}

export function batchSharedTitle(shared?: BatchShareMeta | null): string {
  if (!shared) return '';
  return `共享批次${shared.space_name ? ` · ${shared.space_name}` : ''}`;
}

export function batchSharedMarkHtml(batch?: BatchLike | null): string {
  const shared = batchSharedInfo(batch);
  if (!shared) return '';
  const html = hubBatchIndicatorHtml(batch);
  if (html) return html;
  const title = batchSharedTitle(shared);
  return `<span class="batch-shared-mark" title="${esc(title)}" aria-label="${esc(title)}">${uiIcon('cloud', 12)}</span>`;
}

export function resolveSelectionIds(idsArg?: BatchSelectionArg): { ids: string[]; fromSelection: boolean } {
  const fromSelection = !Array.isArray(idsArg);
  return {
    ids: fromSelection ? [...selectionState.selected] : idsArg,
    fromSelection,
  };
}

export function requireUnlockedSelection(
  idsArg: BatchSelectionArg,
  lockedMessage: string,
): { ids: string[]; fromSelection: boolean } | null {
  const resolved = resolveSelectionIds(idsArg);
  if (!resolved.ids.length) {
    toast('请先选择条目', 'err');
    return null;
  }
  if (selectionHasReimbursed(resolved.ids)) {
    toast(lockedMessage, 'err');
    return null;
  }
  return resolved;
}
