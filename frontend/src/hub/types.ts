import type {
  Batch,
  CheckLine,
  Entry,
  HubBatchLink,
  HubEntryMeta,
  HubLocalProfile,
  HubSyncReport,
} from '../api';

export type {
  ApiError,
  HubBatchLink,
  HubEntryMeta,
  HubInvite,
  HubLocalProfile,
  HubMemberCandidate,
  HubMemberSetupRow,
  HubReportCounts,
  HubReviewState,
  HubRole,
  HubRosterStaleProfile,
  HubRosterSyncRow,
  HubSettingsState,
  HubSpace,
  HubSpaceEntry,
  HubSpaceStatus,
  HubSyncReport,
  HubSyncReportItem,
  HubSyncState,
  HubUser,
  HubWithdrawnLocalItem,
} from '../api';

export type TidocCheckLine = Partial<CheckLine>;

export type TidocBatch = Pick<Batch, 'id' | 'name'> &
  Partial<Omit<Batch, 'id' | 'name' | 'shared_batch'>> & {
    shared_batch?: HubBatchLink | null;
    stats?: { count?: number };
  };

export type TidocProfile = HubLocalProfile;

export type TidocEntry = Pick<Entry, 'id'> &
  Partial<Omit<Entry, 'id' | 'total' | 'batches' | 'check_lines' | 'hub'>> & {
    total?: number | string | null;
    profile_name?: string;
    batches?: TidocBatch[];
    check_lines?: TidocCheckLine[];
    hub?: HubEntryMeta | null;
  };

export interface ModalHandle {
  mask?: HTMLElement;
  body?: HTMLElement;
  foot?: HTMLElement;
  closed?: boolean;
  close: () => void;
  requestClose?: () => Promise<void>;
}

export interface ModalOptions {
  title: string;
  footer: HTMLElement[];
  wide?: boolean;
  compact?: boolean;
  key?: string;
  guard?: () => boolean | Promise<boolean>;
  onClose?: () => void;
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

export interface BatchReviewPlan {
  targets: TidocEntry[];
  skipParts: string[];
}

export interface BatchReviewIssueRow {
  id: string;
  label: string;
  tag: string;
  detail: string;
}

export interface BatchReviewResultView {
  stopped: boolean;
  summary: string;
  issues: BatchReviewIssueRow[];
}

export interface BatchReviewDialogState {
  started: boolean;
  modeLocked: boolean;
  statusText: string;
  resultView: BatchReviewResultView | null;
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
