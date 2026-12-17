import type {
  BindleAttachment,
  BindleBatchRef,
  BindleEntry,
  BindleEntryBatchOverride,
  BindleImportAction,
  BindleImportOptions,
  BindleImportResult,
  BindleInspection,
  BindleLineDifference,
  BindleLineFieldChange,
  BindleMergeChoice,
  BindleMergeFile,
  BindleMergeItem,
  BindleMergePreview,
  BindleProfileMappingCandidate,
  BindleProfileMappingPreview,
  InvoiceRecognitionState,
  MaterialRole,
  SchemeRecord,
} from '../api';

export type {
  BindleAttachment,
  BindleBatchRef,
  BindleEntry,
  BindleEntryBatchOverride,
  BindleImportAction,
  BindleImportOptions,
  BindleImportResult,
  BindleInspection,
  BindleLineDifference,
  BindleLineFieldChange,
  BindleMergeChoice,
  BindleMergeFile,
  BindleMergeItem,
  BindleMergePreview,
  BindleProfileMappingCandidate,
  BindleProfileMappingPreview,
  InvoiceRecognitionState,
  MaterialRole,
  SchemeRecord,
};

export type EntryBatchOverride = BindleEntryBatchOverride;
export type BindleBatchDestMode = 'none' | 'existing' | 'new';
export type BindlePreviewFilterKey =
  | 'all'
  | 'new'
  | 'conflict'
  | 'merge'
  | 'unchanged';

export interface BindleProfile {
  id?: string;
  name?: string;
  reviewer?: string;
  sourceId: string;
}

export interface BindleBatchRecord {
  id: string;
  name: string;
  archived?: boolean;
  stats?: {
    count?: number;
  };
}

export interface SchemeDetails {
  definition: {
    materials: MaterialRole[];
  };
}

export interface BindlePreviewDefaults {
  batchMode?: BindleBatchDestMode;
  batchId?: string;
  batchName?: string;
  moveExisting?: boolean;
  tag?: string;
}

export interface BindleImportPreviewOptions {
  title?: string;
  replace?: HTMLElement | null;
  confirmLabel?: string;
  progressText?: string;
  busyText?: string;
  sourceLabel?: string;
  withdrawnLabels?: string[];
  suggestedBatchName?: string;
  comparisonLabel?: string;
  defaults?: BindlePreviewDefaults;
  entryReviewLabel?: (entry: BindleEntry) => string;
  reopenWithScheme?: (schemeId: string) => Promise<BindleInspection>;
  applyImport?: (
    allowTampered: boolean,
    options: BindleImportOptions,
  ) => Promise<BindleImportResult>;
  onImported?: (result: BindleImportResult) => void;
  onClose?: () => void;
}

export interface BindleTargetResult {
  mode: 'keep' | 'existing' | 'new' | 'none';
  id?: string;
  label?: string;
  archived?: boolean;
  unchanged?: boolean;
}

export interface BindleDecisionSummary {
  addCount: number;
  replaceCount: number;
  updateCount: number;
  keepCount: number;
  remainingConflicts: number;
}

export interface BindlePreviewProfileStats {
  total: number;
  selectedCount: number;
  allSelected: boolean;
  someSelected: boolean;
  hasSelectedNew: boolean;
  countLabel: string;
}

export interface BindleReviewSummary {
  actions: string;
  detailBits: string;
  locations: string;
  archivedModified: number;
  intoArchived: number;
}

export interface BindleBatchSummary {
  entryCount: number;
  newCount: number;
  mergeCount: number;
  conflictCount: number;
  unchangedCount: number;
  attachmentCount: number;
  totalAmount: number;
  hasAmount: boolean;
  profiles: string[];
  allUnchanged: boolean;
}

export type BindleBatchRowState =
  | 'checking'
  | 'ready'
  | 'unchanged'
  | 'duplicate'
  | 'review'
  | 'empty'
  | 'error'
  | 'importing'
  | 'done'
  | 'failed';

export interface BindleBatchRow {
  path: string;
  displayName?: string;
  displayDir?: string;
  state: BindleBatchRowState;
  checked: boolean;
  userToggled?: boolean;
  insp?: BindleInspection | null;
  summary?: BindleBatchSummary | null;
  reviewReasons?: string[];
  duplicateOf?: string;
  duplicateImported?: boolean;
  overlapCount?: number;
  progressText?: string;
  resultMessage?: string;
  errorMessage?: string;
}

export interface BindleBatchDialogOptions {
  onClose?: () => void;
  cleanupPaths?: string[];
}

export interface BindleBatchReport {
  stopped: boolean;
  importedPackages: number;
  entriesNew: number;
  entriesUpdated: number;
  intoArchived: boolean;
  remainingSelected: number;
}

export interface ModalHandle {
  mask: HTMLElement;
  body: HTMLElement;
  foot: HTMLElement;
  close: () => void;
  requestClose: () => Promise<void>;
}

export interface ActiveBindleBatchHandle {
  mask: HTMLElement;
  isBusy: () => boolean;
  addPaths: (paths: string[], stagedPaths?: string[]) => number;
}

export interface CollectedBindleImport {
  tampered: HTMLInputElement | null;
  options: BindleImportOptions;
}

export interface BindlePreviewActions {
  collectImport: () => CollectedBindleImport | null;
  startReview: () => void;
}

export interface BindlePreviewFooterState {
  selectedCount: number;
  reviewing: boolean;
}

export interface BindleBatchFooterState {
  footNoteText: string;
  closeHidden: boolean;
  closeDisabled: boolean;
  closeText: string;
  runDisabled: boolean;
  runBusy: boolean;
  runText: string;
}

export interface BindleBatchActions {
  isBusy: () => boolean;
  addPaths: (paths: string[], stagedPaths?: string[]) => number;
  handleCloseClick: () => void;
  handleRunClick: () => void;
  markClosed: () => void;
  startInitialInspect: () => void;
}
