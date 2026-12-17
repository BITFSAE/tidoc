export interface BindleProfile {
  id?: string;
  name?: string;
  reviewer?: string;
  sourceId: string;
}

export interface BindleBatchRef {
  id: string;
  name: string;
  archived?: boolean;
}

export interface BindleBatchRecord {
  id: string;
  name: string;
  archived?: boolean;
  stats?: {
    count?: number;
  };
}

export interface BindleAttachment {
  type?: string;
  sha256?: string;
  name?: string;
  meta?: string;
}

export interface BindleMergeFile {
  name?: string;
  meta?: string;
}

export interface BindleLineFieldChange {
  field: string;
  label: string;
  local?: string | number | null;
  incoming?: string | number | null;
}

export interface BindleLineDifference {
  local_row?: number | null;
  incoming_row?: number | null;
  name?: string;
  fields: BindleLineFieldChange[];
}

export interface BindleMergeChoice {
  value: string;
  label: string;
}

export interface BindleMergeItem {
  key: string;
  label: string;
  kind?: string;
  status?: 'conflict' | 'auto_update' | 'add' | string;
  default_choice: string;
  change_summary?: string;
  local_hint?: string;
  incoming_hint?: string;
  local_value?: string;
  incoming_value?: string;
  local_files?: BindleMergeFile[];
  incoming_files?: BindleMergeFile[];
  line_differences?: BindleLineDifference[];
  choices?: BindleMergeChoice[];
}

export interface BindleMergePreview {
  mode?: string;
  archived?: boolean;
  archived_batches?: string[];
  has_conflicts?: boolean;
  has_changes?: boolean;
  has_replacements?: boolean;
  conflict_count?: number;
  labels?: string[];
  items?: BindleMergeItem[];
}

export interface BindleProfileMappingCandidate {
  id: string;
  name: string;
  reviewer?: string;
}

export interface BindleProfileMappingPreview {
  status?: string;
  candidates: BindleProfileMappingCandidate[];
}

export interface BindleRoleMappingPreview {
  requires_explicit_mapping?: string[];
}

export interface BindleAdapterCompatibility {
  missing_capabilities?: string[];
}

export interface BindleExtensionMergePreview {
  skipped?: boolean;
}

export type BindleImportAction = 'new' | 'merge' | 'conflict' | 'unchanged';

export type InvoiceRecognitionState = 'older' | 'newer' | 'changed' | 'current' | 'unknown' | string;

export interface BindleEntry {
  profile_id?: string;
  profile_name?: string;
  reviewer?: string;
  existing_profile?: {
    id?: string;
    name?: string;
    reviewer?: string;
  };
  existing_entry_id?: string;
  existing_batches?: BindleBatchRef[];
  import_action?: BindleImportAction;
  invoice_recognition_state?: InvoiceRecognitionState;
  invoice_no?: string;
  seller?: string;
  title?: string;
  total?: string | number | null;
  attachments?: BindleAttachment[];
  merge_preview?: BindleMergePreview;
  role_mapping_preview?: BindleRoleMappingPreview;
  adapter_compatibility?: BindleAdapterCompatibility;
  extension_merge_preview?: BindleExtensionMergePreview;
  hub_review_changed?: boolean;
  hub_meta?: {
    review_state?: string;
  };
}

export interface BindleInspection {
  verified?: boolean;
  tampered?: string[];
  target_scheme_id?: string | null;
  archive_digest?: string;
  profiles?: Array<{
    id?: string;
    name?: string;
    reviewer?: string;
  }>;
  profile_mapping_preview?: Record<string, BindleProfileMappingPreview>;
  entries?: BindleEntry[];
}

export interface MaterialRole {
  id: string;
  label: string;
}

export interface SchemeDetails {
  definition: {
    materials: MaterialRole[];
  };
}

export interface EntryBatchOverride {
  mode: 'none' | 'keep' | 'existing' | 'new';
  batch_id?: string;
  batch_name?: string;
}

export interface BindleImportOptions {
  profile_overrides: Record<string, { name: string; reviewer: string }>;
  tags: string[];
  batch_id: string;
  batch_name: string;
  move_existing_entries: boolean;
  selected_profile_ids: string[];
  selected_entry_indexes: number[];
  entry_batch_overrides: Record<string, EntryBatchOverride>;
  entry_merge_decisions: Record<string, Record<string, string>>;
  scheme_id?: string | null;
  profile_mappings: Record<string, string>;
  role_mappings: Record<string, Record<string, string>>;
}

export interface BindleImportResult {
  message: string;
  tampered?: string[];
  imported?: number;
  updated?: number;
  batch_id?: string;
  skipped?: unknown[];
}

export interface BindlePreviewDefaults {
  batchMode?: 'none' | 'existing' | 'new';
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
  sourceBanner?: string;
  suggestedBatchName?: string;
  comparisonLabel?: string;
  defaults?: BindlePreviewDefaults;
  entryReviewLabel?: (entry: BindleEntry) => string;
  reopenWithScheme?: (schemeId: string) => Promise<BindleInspection>;
  applyImport?: (allowTampered: boolean, options: BindleImportOptions) => Promise<BindleImportResult>;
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

export interface BindleWindowGlobals {
  TidocIcons?: {
    icon: (name: string, size?: number, cls?: string) => string;
  };
  TidocUI?: {
    setBusy: (button: HTMLElement | null | undefined, busy: boolean, busyLabel?: string) => void;
  };
  ActiveBindleBatch?: ActiveBindleBatchHandle | null;
}
