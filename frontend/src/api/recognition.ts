import type { CheckStatus, EntryItemInput, InspectionInfo, EntryAttachment } from './common';
import type { EntryDetail } from './entries';

export interface ParsedInvoice {
  invoice_no?: string;
  invoice_date?: string;
  seller?: string;
  buyer_name?: string;
  total?: string | number;
  items: EntryItemInput[];
  [key: string]: unknown;
}

export interface InvoiceCheckResult {
  status: CheckStatus | string;
  message?: string;
  [key: string]: unknown;
}

export interface ParseFilesResult {
  parsed: ParsedInvoice;
  check: InvoiceCheckResult;
}

export interface ReparseEntryResult {
  entry_id: string;
  ok: boolean;
  error?: string;
  check_status?: CheckStatus | string;
  check_message?: string;
  item_count?: number;
}

export interface ReparseEntriesResult {
  processed: number;
  resolved: number;
  remaining: number;
  failed: ReparseEntryResult[];
  results: ReparseEntryResult[];
}

export interface InvoiceRecognitionNotice {
  version: string;
  dismissed: boolean;
}

export interface RecognitionPreviewResponse {
  invoice: {
    total: number;
    pending: number;
    current: number;
    older: number;
    newer: number;
    unknown: number;
    changed: number;
    pending_ids: string[];
  };
  payment: {
    total: number;
    pending: number;
    current: number;
    enabled: boolean;
  };
}

export interface RerecognizeInvoiceResult extends ReparseEntriesResult {
  skipped_current: number;
  skipped_newer: number;
}

export interface RerecognizeResponse {
  invoice: RerecognizeInvoiceResult | null;
  payment: null;
}

export interface ArchivedSearchMatches {
  matched_with_filters: number;
  matched_keyword_only: number;
}

export interface VerificationExistingAttachment {
  id: string;
  name: string;
  added_at?: string;
  count?: number | null;
  count_scope?: string;
  checked_at?: string;
  [key: string]: unknown;
}

export interface VerificationInfoResponse {
  invoice_no?: string;
  invoice_date?: string;
  verification_value?: string;
  verification_value_label?: string;
  complete?: boolean;
  auto_save?: boolean;
  auto_available?: boolean;
  existing_inspections?: VerificationExistingAttachment[];
  [key: string]: unknown;
}

export interface VerificationSaveOption {
  mode?: 'replace' | 'keep' | 'ask' | string;
  replace_id?: string;
}

export interface VerificationStatusOptions {
  inspection_action?: 'keep' | 'replace' | string;
  inspection_existing_ids?: string[];
  inspection_replace_id?: string;
}

export interface VerificationSessionStart {
  session_id: string;
  watch_directories: string[];
  info: VerificationInfoResponse;
  auto_save: boolean;
  auto: boolean;
}

export interface VerificationStatusResponse {
  state: 'attached' | 'processing' | 'window_closed' | 'waiting' | string;
  attachment?: EntryAttachment;
  message?: string;
  cleanup_warning?: string;
  source_trashed?: boolean;
  replaced?: boolean;
  inspection?: InspectionInfo | null;
  window_closed?: boolean;
  auto?: boolean;
  auto_state?: string;
  auto_attempt?: number;
  auto_message?: string;
  auto_cost?: number;
  auto_save_rejected?: boolean;
}

export interface VerificationBatchItem {
  entry_id: string;
  state: string;
  auto_state?: string;
  attempts?: number;
  message?: string;
  cost?: number;
  replace?: boolean;
}

export interface VerificationBatchJob {
  id: string;
  total: number;
  completed?: number;
  succeeded?: number;
  failed?: number;
  skipped?: number;
  cancelled?: boolean;
  done?: boolean;
  cost?: number;
  elapsed?: number;
  items?: VerificationBatchItem[];
}

export interface OcrPreviewEntry {
  entry_id: string;
  invoice_no?: string;
  seller?: string;
  is_railway: boolean;
  has_invoice_pdf: boolean;
  page_count?: number;
  has_invoice_xml: boolean;
  existing_result?: boolean;
  existing_current_result?: boolean;
  pending_count?: number;
}

export interface OcrPreviewResponse {
  entries: OcrPreviewEntry[];
}

export interface OcrRecognitionOptions {
  include_xml?: boolean;
  skip_existing?: boolean;
  [key: string]: unknown;
}

export interface OcrSummaryRow {
  entry_id: string;
  ok: boolean;
  error?: string;
  applied_fields?: string[];
  items_replaced?: boolean;
  local_preferred_fields?: string[];
  pending_count?: number;
}

export interface OcrSkippedRow {
  entry_id: string;
  reason?: string;
}

export interface OcrRecognitionResponse {
  called?: number;
  total_calls?: number;
  results?: OcrSummaryRow[];
  skipped?: OcrSkippedRow[];
}

export interface OcrItemLike {
  name?: string | null;
  actual_name?: string | null;
  spec?: string | null;
  unit?: string | null;
  quantity?: string | number | null;
  total?: string | number | null;
}

export interface OcrAppliedFieldChange {
  field: string;
  label?: string;
  before: string | number | null | undefined;
  after: string | number | null | undefined;
  action?: string;
}

export interface OcrAppliedItemsChange {
  before: OcrItemLike[];
  after: OcrItemLike[];
}

export interface OcrAppliedChanges {
  fields?: OcrAppliedFieldChange[];
  items?: OcrAppliedItemsChange | null;
  inferred_from_legacy?: boolean;
}

export interface OcrPlanFieldRow {
  field: string;
  label: string;
  local: string;
  ocr: string;
  action: string;
}

export interface OcrPlan {
  closure_pass?: boolean;
  field_rows?: OcrPlanFieldRow[];
  items_differ?: boolean;
  items_action?: string;
  pending?: string[];
}

export interface OcrLatestRecord {
  created_at: string;
  file_name?: string;
  api_calls?: number;
  [key: string]: unknown;
}

export interface OcrLatestFailedRecord {
  error?: string;
  [key: string]: unknown;
}

export interface OcrResultView {
  latest: OcrLatestRecord | null;
  latest_failed: OcrLatestFailedRecord | null;
  history_count: number;
  call_count: number;
  stale?: boolean;
  page_coverage_stale?: boolean;
  page_count?: number;
  ocr_items?: OcrItemLike[];
  plan?: OcrPlan | null;
  applied_changes?: OcrAppliedChanges | null;
  [key: string]: unknown;
}

export interface ApplyOcrFieldResponse {
  entry?: EntryDetail;
  applied_field?: string;
  pending?: string[];
  [key: string]: unknown;
}

export interface ApplyOcrItemsResponse {
  entry?: EntryDetail;
  replaced?: boolean;
  pending?: string[];
  [key: string]: unknown;
}
