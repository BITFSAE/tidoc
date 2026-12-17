import type {
  Batch,
  BatchDeleteResult,
  BatchListResponse,
  BatchReimbursementHistoryItem,
  BatchReimbursementHistoryResponse,
  Entry,
  EntryBatchMembership,
  Profile,
  SharedBatchLink,
} from '../api';
import type { HubBatchLink } from '../hub/types';
import type { ModalApi } from '../workspace/modal';

export type {
  Batch,
  BatchDeleteResult,
  BatchListResponse,
  BatchReimbursementHistoryItem,
  BatchReimbursementHistoryResponse,
  Entry,
  EntryBatchMembership,
  Profile,
  SharedBatchLink,
};

export type BatchLike = Partial<Batch> & { id: string; name: string };
export type BatchShareMeta = SharedBatchLink | HubBatchLink;
export type BatchModalHandle = ModalApi;

export interface BatchMenuOptions {
  keyboard?: boolean;
}

export type BatchMenuEntry =
  | { kind: 'sep'; id: string }
  | {
      kind: 'item';
      id: string;
      label: string;
      icon?: string;
      danger?: boolean;
      disabled?: boolean;
      title?: string;
      action: () => unknown;
    };

export interface BatchFolderBarState {
  trackEpoch: number;
  syncSeq: number;
}

export interface BatchDestinationItem {
  id: string;
  name: string;
  meta: string;
  currentCount: number;
  total: number;
  batch: Batch | null;
  hubIndicatorHtml: string;
  sharedTitle: string;
  canSync: boolean;
  isShared: boolean;
}

export interface BatchReimbFormValues {
  date: string;
  note: string;
  alsoArchive: boolean;
}

export interface BatchReimbDialogState {
  batch: BatchLike;
  isReimbursed: boolean;
  isArchived: boolean;
  canManage: boolean;
  canMark: boolean;
  isEmptyBatch: boolean;
  curDate: string;
  curNote: string;
  defaultDate: string;
  statusReason: string;
  syncError: boolean;
  precheckWarnText: string;
  alsoArchiveLabel: string;
}

export interface TagChoiceItem {
  tag: string;
  count: number;
}

export interface BatchFormValues {
  name: string;
  note: string;
}

export interface BatchCreateValues extends BatchFormValues {
  shared: boolean;
}

export type BatchSelectionArg = string[] | Event | undefined;
export type BatchEntrySummary = Pick<Entry, 'id'> & Partial<Entry>;

export interface BatchFlowCallbacks {
  loadBatches: () => Promise<unknown>;
  focusBatch: (batchId?: string | null) => Promise<unknown>;
  refreshEntries: () => Promise<unknown>;
}
