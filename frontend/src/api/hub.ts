import type { HubEntryLink, ProfileHubInfo, ReimbursementStage } from './common';
import type { BindleInspection, BindleImportResult } from './bindle';

export type HubRole = 'admin' | 'member' | '';
export type HubReviewState =
  | 'submitted'
  | 'needs_fix'
  | 'updated'
  | 'locked'
  | 'withdrawn'
  | '';
export type HubSpaceStatus = 'active' | 'closed' | 'archived';
export type HubSyncState =
  | 'manual'
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'stopped'
  | 'conflict'
  | 'partial'
  | 'error'
  | 'paused'
  | 'offline';

export interface HubSettingsState {
  connected: boolean;
  default_url: string;
  server_url: string;
  user_id: string;
  name: string;
  reviewer: string;
  role: HubRole | string;
  last_space_id: string;
  auto_receive_batches?: boolean;
  token_masked?: string;
}

export interface HubReportCounts {
  pushed?: number;
  pulled?: number;
  status_updated?: number;
  unchanged?: number;
  conflict?: number;
  locked?: number;
  duplicate?: number;
  other_space?: number;
  remote_unavailable?: number;
  stopped?: number;
  pending?: number;
  error?: number;
  [key: string]: number | undefined;
}

export interface HubBatchLink {
  space_id: string;
  space_name?: string;
  server_url?: string;
  user_id?: string;
  state?: HubSyncState | string;
  auto_sync?: boolean;
  message?: string;
  last_sync?: string;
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
  reimbursement_needs_upgrade?: boolean;
  reimbursement_revision?: number;
  checking?: boolean;
  progress?: { done?: number };
}

export interface HubSyncReportItem {
  entry_id?: string;
  seller?: string;
  title?: string;
  invoice_no?: string;
  total?: number | string | null;
  status?: string;
  message?: string;
}

export interface HubSyncReport {
  error?: boolean;
  message?: string;
  counts?: HubReportCounts;
  items?: HubSyncReportItem[];
  unchanged_count?: number;
  total_entries?: number;
}

export interface HubBatchSyncReportResponse {
  batch_id: string;
  shared: HubBatchLink;
  report: HubSyncReport;
}

export interface HubSyncTickResponse {
  batches: Record<string, HubBatchLink>;
  generation: number;
  role?: HubRole | string;
  discovery_error?: string;
}

export interface HubSpace {
  id: string;
  name: string;
  description?: string;
  status: HubSpaceStatus | string;
  entry_count?: number;
  submitted_count?: number;
  needs_fix_count?: number;
  updated_count?: number;
  locked_count?: number;
  reimbursement_stage?: ReimbursementStage | string;
  reimbursement_date?: string;
  reimbursement_note?: string;
  reimbursement_revision?: number;
  [key: string]: unknown;
}

export interface HubSpaceEntry {
  id?: string;
  seller?: string;
  title?: string;
  invoice_no?: string;
  owner_name?: string;
  total?: number | string | null;
  review_state?: HubReviewState | string;
  review_note?: string;
}

export interface HubUser {
  id: string;
  name: string;
  reviewer?: string;
  role: 'admin' | 'member' | string;
  disabled?: boolean;
  device_name?: string;
  created_at?: string;
  has_login_code?: boolean;
  login_code_version?: number | string;
  local_login_code?: string;
  local_login_code_status?: string;
}

export interface HubInvite {
  code: string;
  role: 'admin' | 'member' | string;
  uses?: number;
  max_uses?: number;
  revoked?: boolean;
  note?: string;
}

export interface HubMemberCandidate {
  id: string;
  name: string;
  reviewer?: string;
  disabled?: boolean;
  created_at?: string;
  device_name?: string;
}

export interface HubMemberSetupRow {
  id: string;
  name: string;
  reviewer?: string;
  conflict_reason?: string;
  user_id?: string;
  binding_conflict?: boolean;
  bound_user_id?: string;
  candidates?: HubMemberCandidate[];
  entry_count?: number;
}

export interface HubInitializeMembersResponse {
  profiles: HubMemberSetupRow[];
  assigned_count?: number;
  [key: string]: unknown;
}

export interface HubLocalProfile {
  id: string;
  name: string;
  reviewer?: string;
  is_default?: boolean;
  hub?: Record<string, unknown> | null;
}

export interface HubRosterSyncRow {
  user?: HubUser;
  bound_profile?: HubLocalProfile | null;
  local_candidates?: HubLocalProfile[];
  action?: string;
  conflict_reason?: string;
  choice?: string;
}

export interface HubRosterStaleProfile {
  id: string;
  name: string;
}

export interface HubRosterSyncPreview {
  preview_id: string;
  rows: HubRosterSyncRow[];
  local_profiles: HubLocalProfile[];
  supports_bindings: boolean;
  stale_profiles: HubRosterStaleProfile[];
}

export interface HubRosterSyncResult {
  created: number;
  updated: number;
  bound: number;
  unbound: number;
}

export interface HubMemberLinksResponse {
  links: Record<
    string,
    ProfileHubInfo & {
      profile_id?: string;
      role?: string;
      reviewer?: string;
      [key: string]: unknown;
    }
  >;
}

export interface HubWithdrawnLocalItem {
  owner_name?: string;
  invoice_no?: string;
  seller?: string;
  local_entry_id?: string;
  revision?: number;
}

export interface HubEntryMeta {
  remote_entry_id?: string;
  server_url?: string;
  space_id?: string;
  space_name?: string;
  review_state?: HubReviewState | string;
  review_note?: string;
  owner_user_id?: string;
  owner_name?: string;
}

export interface HubPushIssue {
  entry_id?: string;
  error?: string;
  message?: string;
  [key: string]: unknown;
}

export interface HubPushResult {
  pushed: Array<{
    entry_id: string;
    remote_entry_id: string;
    revision: number;
  }>;
  unchanged: string[];
  conflicts: HubPushIssue[];
  duplicates: HubPushIssue[];
  locked: HubPushIssue[];
  failed: HubPushIssue[];
  message: string;
}

export interface HubPullPreview extends BindleInspection {
  withdrawn_local?: HubWithdrawnLocalItem[];
  tampered_files?: string[];
  preview_version?: string;
  options?: {
    include_notes?: boolean;
    include_tags?: boolean;
  };
}

export interface HubPullResult extends BindleImportResult {
  entry_ids?: string[];
  updated_entry_ids?: string[];
  status_updated_ids?: string[];
  withdrawn_updated?: number;
}

export interface HubBatchLinkResult {
  batch_id: string;
  shared: HubBatchLink;
}

export interface HubConnectionResult {
  hub: HubSettingsState;
  message: string;
}

export interface HubLoginResult extends HubConnectionResult {
  name_updated: boolean;
  old_name: string;
  new_name: string;
}

export interface HubRefreshMeResult {
  hub: HubSettingsState;
  name_changed: boolean;
  old_name: string;
  new_name: string;
  role_changed: boolean;
}

export interface HubResetMemberCodeResult {
  user: HubUser;
  login_code: string;
  [key: string]: unknown;
}

export interface HubExportMemberAccountsResult {
  path: string;
  count: number;
  missing_codes: number;
}

export interface HubUsersListResult {
  users: HubUser[];
  supports_user_delete: boolean;
  supports_shared_login_codes: boolean;
}

export interface HubUpdateUserResult {
  user: HubUser;
  credentials_revoked: boolean;
  hub?: HubSettingsState;
}

export interface HubReviewEntryResult {
  entry: HubEntryMeta | Record<string, unknown>;
  link: HubEntryLink;
  message: string;
}

export interface HubWithdrawEntryResult {
  entry: Record<string, unknown>;
  link: HubEntryLink;
  message: string;
}
