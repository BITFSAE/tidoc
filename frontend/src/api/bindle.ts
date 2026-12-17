export interface SummaryEntry {
  invoice_no: string;
  invoice_date?: string;
  seller: string;
  total: string | number | null;
  item_count?: string | number | null;
  title?: string;
  buyer_tax_id?: string;
  title_profile_id?: string;
  status: string;
  check_status?: string;
  paid_amount?: string;
  actual_item_name?: string;
  notes?: string;
  modified_fields?: string[];
}

export interface SummaryResponse {
  summary_version?: number;
  count: number;
  total: string | number | null;
  known_total?: string | number | null;
  missing_total_count?: number;
  by_title: Record<string, number>;
  entries: SummaryEntry[];
}

export interface BindleTransferField {
  key?: string;
  field_key?: string;
  label?: string;
  record_count?: number;
  count?: number;
}

export interface BindleTransferPreview {
  ask_fields: BindleTransferField[];
  entry_count?: number;
  requires_explicit_choice?: boolean;
}

export interface BindleExportOptions {
  include_notes?: boolean;
  include_tags?: boolean;
  include_ask_fields?: string[];
  [key: string]: unknown;
}

export interface ExportFileResult {
  path: string;
  count: number;
}

export type BindleImportAction = 'new' | 'merge' | 'conflict' | 'unchanged';
export type InvoiceRecognitionState =
  | 'older'
  | 'newer'
  | 'changed'
  | 'current'
  | 'unknown'
  | string;

export interface BindleBatchRef {
  id: string;
  name: string;
  archived?: boolean;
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
  role_mapping_preview?: {
    requires_explicit_mapping?: string[];
  };
  adapter_compatibility?: {
    missing_capabilities?: string[];
  };
  extension_merge_preview?: {
    skipped?: boolean;
  };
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

export interface BindleEntryBatchOverride {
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
  entry_batch_overrides: Record<string, BindleEntryBatchOverride>;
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
