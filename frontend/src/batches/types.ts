import type { Batch, Entry, Profile, SharedBatchLink } from '../api';
import type { HubBatchLink } from '../hub/types';

export type BatchShareMeta = SharedBatchLink | HubBatchLink;

export interface BatchMenuOptions {
  keyboard?: boolean;
}

export interface BatchFolderBarState {
  trackEpoch: number;
  syncSeq: number;
}

export interface BatchDeleteResult {
  deleted_entries?: number;
  cleanup_warning?: string;
}

export interface BatchDestinationItem {
  id: string;
  name: string;
  meta: string;
  currentCount: number;
  total: number;
  batch: Batch | null;
  sharedMarkHtml: string;
  canSync: boolean;
  isShared: boolean;
}

export interface BatchReimbHistoryRow {
  from_stage?: string;
  to_stage?: string;
  stage_date?: string;
  note?: string;
  actor_name?: string;
  changed_at?: string;
}

export interface BatchReimbHistoryResponse {
  history?: BatchReimbHistoryRow[];
  needs_upgrade?: boolean;
}

export interface BatchReimbFormValues {
  date: string;
  note: string;
  alsoArchive: boolean;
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
export type BatchProfileOption = Pick<Profile, 'id' | 'name' | 'reviewer'>;
