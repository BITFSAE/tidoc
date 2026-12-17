import type { ReimbursementStage } from './common';
import type { HubSyncState, HubReportCounts } from './hub';

export interface BatchPersonStat {
  profile_id: string;
  name: string;
  reviewer: string;
  count: number;
  total: string;
  incomplete: number;
}

export interface BatchStats {
  count: number;
  total: string;
  incomplete: number;
  by_person: BatchPersonStat[];
  by_title: Record<string, number>;
}

export interface PayeeInfo {
  id: string;
  name: string;
  personnel_id: string;
  contact: string;
  account_type: string;
  bank_name: string;
  account_number: string;
  personnel_number?: string;
  phone?: string;
  [key: string]: unknown;
}

export interface SharedBatchLink {
  server_url?: string;
  user_id?: string;
  space_id?: string;
  space_name?: string;
  auto_sync?: boolean;
  space_archived?: boolean;
  reimbursement_revision?: number;
  reimbursement_needs_upgrade?: boolean;
  needs_upgrade?: boolean;
  last_state?: string;
  last_sync?: string;
  last_message?: string;
  state?: HubSyncState | string;
  message?: string;
  can_stop?: boolean;
  can_resume?: boolean;
  stopping?: boolean;
  conflict_count?: number;
  other_space_count?: number;
  other_space_names?: string[];
  issue_count?: number;
  needs_fix_count?: number;
  updated_count?: number;
  submitted_count?: number;
  locked_count?: number;
  report_counts?: HubReportCounts;
  checking?: boolean;
  progress?: { done?: number };
  [key: string]: unknown;
}

export interface Batch {
  id: string;
  name: string;
  note: string;
  archived: boolean;
  reimbursement_stage: ReimbursementStage | string;
  reimbursement_date: string;
  reimbursement_note: string;
  reimbursement_updated_at: string;
  reimbursement_updated_by: string;
  created_at: string;
  updated_at: string;
  default_scheme_id: string | null;
  default_revision_id: string | null;
  output_settings: Record<string, unknown>;
  count: number;
  stats: BatchStats;
  shared_batch?: SharedBatchLink | null;
  payee_mappings?: Record<string, PayeeInfo>;
  entry_ids?: string[];
  entry_notes?: Record<string, string>;
}

export interface BatchListResponse {
  batches: Batch[];
  unbatched_count: number;
}

export interface BatchUpdateFields {
  name?: string;
  note?: string;
}

export interface BatchReimbursementHistoryItem {
  id?: number;
  batch_id?: string;
  from_stage?: string;
  to_stage?: string;
  stage_date?: string;
  note?: string;
  actor_name?: string;
  actor_id?: string;
  source?: string;
  changed_at?: string;
}

export interface BatchReimbursementHistoryResponse {
  history: BatchReimbursementHistoryItem[];
  source?: string;
  needs_upgrade: boolean;
}

export interface BatchDeleteResult {
  deleted: string;
  deleted_entries: number;
  cleanup_warning: string;
}

export interface RailwayFilterOptions {
  has_railway: boolean;
  has_general: boolean;
  passenger_names: string[];
  departure_stations: string[];
  arrival_stations: string[];
}

export interface ScopeFilterOptions extends RailwayFilterOptions {
  business_types: string[];
  has_missing_passenger: boolean;
  titles: string[];
  profile_ids: string[];
  tags: string[];
}
