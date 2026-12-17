export type HubRole = 'admin' | 'member' | '';

export type HubReviewState = 'submitted' | 'needs_fix' | 'updated' | 'locked' | 'withdrawn' | '';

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

export interface TidocCheckLine {
  reviewed?: boolean;
  text?: string;
}

export interface TidocBatch {
  id: string;
  name: string;
  archived?: boolean;
  shared_batch?: HubBatchLink | null;
  reimbursement_stage?: string;
  reimbursement_date?: string;
  reimbursement_note?: string;
  entry_notes?: Record<string, string>;
  stats?: { count?: number };
}

export interface TidocProfile {
  id: string;
  name: string;
  reviewer?: string;
  is_default?: boolean;
  hub?: Record<string, unknown> | null;
}

export interface TidocEntry {
  id: string;
  seller?: string;
  title?: string;
  invoice_no?: string;
  total?: number | string | null;
  profile_id?: string;
  profile_name?: string;
  batches?: TidocBatch[];
  batch_id?: string | null;
  check_lines?: TidocCheckLine[];
  hub?: HubEntryMeta | null;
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

export interface HubRosterSyncRow {
  user?: HubUser;
  bound_profile?: TidocProfile | null;
  local_candidates?: TidocProfile[];
  action?: string;
  conflict_reason?: string;
  choice?: string;
}

export interface HubRosterStaleProfile {
  id: string;
  name: string;
}

export interface HubWithdrawnLocalItem {
  owner_name?: string;
  invoice_no?: string;
  seller?: string;
}

export interface ModalHandle {
  mask?: HTMLElement;
  body?: HTMLElement;
  foot?: HTMLElement;
  closed?: boolean;
  close: () => void;
  requestClose?: () => Promise<void>;
}

export interface ApiError extends Error {
  code?: string;
  status?: number;
}

export type OnDoneCallback = (res?: unknown) => void | Promise<void>;
export type BeforeActionCallback = () => boolean | void | Promise<boolean | void>;

export interface ActionOptions {
  button?: HTMLButtonElement | null;
  onDone?: OnDoneCallback;
  beforeSubmit?: BeforeActionCallback;
  isUpdate?: boolean;
}

export interface DetailBannerOptions {
  beforeAction?: BeforeActionCallback;
}

export type BatchReviewAction = 'locked' | 'needs_fix' | 'submitted';

export interface BatchReviewOutcome {
  status: 'ok' | 'unconfirmed' | 'conflict' | 'failed';
  error?: string;
}

export interface BatchBarSnapshot {
  visible: boolean;
  batch: TidocBatch | null;
  shared: HubBatchLink | null;
  status: string;
  label: string;
  toneClass: string;
  msgText: string;
  metaParts: string[];
  metaTitle: string;
  needsFixCount: number;
  updatedCount: number;
  submittedCount: number;
  lockedCount: number;
  activeFilter: string;
  issueCount: number;
  showDetailBtn: boolean;
  isExpanded: boolean;
  cachedReport: HubSyncReport | null;
  isLoadingReport: boolean;
  canOpenEntry: boolean;
}

export interface HubAdminUiPrefs {
  openSections: Set<string>;
  memberSearch: string;
  memberRole: string;
  memberStatus: string;
}

export const REVIEW_LABELS: Record<string, string> = {
  submitted: '待审核',
  needs_fix: '待修改',
  updated: '待复核',
  locked: '已审核',
  withdrawn: '已撤回',
};

export const SPACE_STATUS_LABELS: Record<string, string> = {
  active: '开放中',
  closed: '已截止',
  archived: '已归档',
};

export const SYNC_LABELS: Record<string, string> = {
  manual: '手动同步',
  idle: '待同步',
  syncing: '同步中',
  synced: '已同步',
  stopped: '已停止',
  conflict: '待核对',
  partial: '部分未上传',
  error: '同步失败',
  paused: '已暂停',
  offline: '等待连接',
};

export const REPORT_STATUS_META: Record<string, { label: string; tone: string }> = {
  remote_unavailable: { label: '无法同步', tone: 'warn' },
  error: { label: '失败', tone: 'error' },
  pull_conflict: { label: '待拉取核对', tone: 'warn' },
  conflict: { label: '版本冲突', tone: 'warn' },
  locked: { label: '已审核锁定', tone: 'warn' },
  duplicate: { label: '重复发票', tone: 'error' },
  other_space: { label: '关联其他批次', tone: 'warn' },
  space_closed: { label: '批次已截止', tone: 'muted' },
  stopped: { label: '已停止', tone: 'warn' },
  pending: { label: '未处理', tone: 'muted' },
  uploading: { label: '上传中', tone: 'ok' },
  pushed: { label: '已上传', tone: 'ok' },
  pulled_new: { label: '已新增', tone: 'ok' },
  pulled_merged: { label: '已合并', tone: 'ok' },
  status_updated: { label: '审核更新', tone: 'ok' },
  withdrawn: { label: '已撤回', tone: 'muted' },
};

export const BATCH_REVIEW_ACTION_META: Record<
  BatchReviewAction,
  {
    label: string;
    verb: string;
    doneLabel: string;
    hint: string;
    eligible: (st: string) => boolean;
    skipLabel: (st: string) => string;
  }
> = {
  locked: {
    label: '审核通过并锁定',
    verb: '通过',
    doneLabel: '已审核通过并锁定',
    hint: '通过后将锁定材料（队员不可再改，管理员可恢复待审核），并清除旧退回意见。',
    eligible: (st) => ['submitted', 'needs_fix', 'updated'].includes(st),
    skipLabel: (st) => (st === 'locked' ? '已审核' : st === 'withdrawn' ? '已撤回' : '不适用'),
  },
  needs_fix: {
    label: '退回修改',
    verb: '退回',
    doneLabel: '已退回修改',
    hint: '退回后队员同步可见审核意见，修改重传后进入待复核；已审核条目需先恢复待审核。',
    eligible: (st) => ['submitted', 'needs_fix', 'updated'].includes(st),
    skipLabel: (st) => (st === 'locked' ? '已审核' : st === 'withdrawn' ? '已撤回' : '不适用'),
  },
  submitted: {
    label: '恢复待审核',
    verb: '恢复',
    doneLabel: '已恢复待审核',
    hint: '解除锁定并恢复为待审核，允许队员继续修改或重新审查。',
    eligible: (st) => st === 'locked',
    skipLabel: (st) => (st === 'withdrawn' ? '已撤回' : '未锁定'),
  },
};
