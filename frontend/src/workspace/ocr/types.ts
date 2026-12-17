export interface OcrStatus {
  available: boolean;
  credentials_configured?: boolean;
  needs_repair?: boolean;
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
  entries?: OcrPreviewEntry[];
}

export interface InvoiceRecognitionPreview {
  total?: number;
  pending?: number;
  current?: number;
  older?: number;
  newer?: number;
  unknown?: number;
  changed?: number;
  pending_ids?: string[];
}

export interface PaymentRecognitionPreview {
  total?: number;
  pending?: number;
  current?: number;
  enabled?: boolean;
}

export interface RecognitionPreviewResponse {
  invoice?: InvoiceRecognitionPreview;
  payment?: PaymentRecognitionPreview;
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
}

export interface OcrLatestFailedRecord {
  error?: string;
}

export interface OcrResultView {
  plan?: OcrPlan | null;
  latest?: OcrLatestRecord | null;
  latest_failed?: OcrLatestFailedRecord | null;
  ocr_items?: OcrItemLike[];
  stale?: boolean;
  page_count?: number;
  page_coverage_stale?: boolean;
  call_count?: number;
  applied_changes?: OcrAppliedChanges | null;
}

export interface ApplyOcrFieldResponse {
  pending?: string[];
}

export interface ReparseFailure {
  entry_id: string;
  error?: string;
}

export interface RerecognizeInvoiceResult {
  processed: number;
  resolved: number;
  remaining: number;
  failed: ReparseFailure[];
  results: unknown[];
  skipped_current: number;
  skipped_newer: number;
}

export interface RerecognizeResponse {
  invoice?: Partial<RerecognizeInvoiceResult> | null;
}

export interface OcrSuggestBarState {
  count: number;
  ids: string[];
}

export interface CloudRecognitionSelection {
  runInvoice: boolean;
  runPayment: boolean;
  includeXml: boolean;
  skipExisting: boolean;
  targets: string[];
}

export interface ReparseSelection {
  recognizeInvoice: boolean;
  forceNewer: boolean;
}
