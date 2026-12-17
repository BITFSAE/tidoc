export interface BatchScanFile {
  path: string;
  name: string;
  type: string;
  type_label?: string;
  invoice_no?: string;
  warning?: string;
}

export interface BatchScanGroup {
  key: string;
  label: string;
  invoice_no?: string;
  selected?: boolean;
  warnings?: string[];
  files: BatchScanFile[];
}

export interface BatchScanResult {
  groups: BatchScanGroup[];
  ungrouped?: BatchScanFile[];
  ignored?: BatchScanFile[];
  total_files: number;
  invoice_pdf_count?: number;
  invoice_xml_only_count?: number;
  matched_xml_count?: number;
}

export interface ClassifiedMaterialFile {
  path: string;
  name: string;
  type: string;
  type_label: string;
  invoice_no: string;
  paid_amount: string;
  warning: string;
  [key: string]: unknown;
}

export interface MaterialBindingSuggestion {
  path: string;
  name?: string;
  type: string;
  suggested_entry_id?: string;
  binding_reason?: string;
  [key: string]: unknown;
}

export interface DroppedFileMetaInput {
  name?: string;
  size?: number;
}

export interface DroppedFileUploadInput {
  name?: string;
  data_url: string;
}

export interface BatchCreateGroupInput {
  key?: string;
  label?: string;
  files: Array<{ path: string; type: string }>;
}

export interface BatchCreateFailure {
  key?: string;
  group?: string;
  code?: string;
  error?: string;
  existing_entry_id?: string;
  existing_batch_id?: string | null;
  existing_batch_name?: string;
  existing_batch_archived?: boolean;
  existing_batch_reimbursed?: boolean;
  existing_batch_reimbursement_date?: string;
  invoice_no?: string;
}

export interface BatchCreateResponse {
  created: number;
  entry_ids: string[];
  created_entries: Array<{
    group?: string;
    label?: string;
    entry_id?: string;
    invoice_no?: string;
  }>;
  failed: BatchCreateFailure[];
}

export interface QrFetchOptions {
  preview_only?: boolean;
  request_id?: string;
  retry_url?: string;
  [key: string]: unknown;
}

export interface QrFetchResponse {
  preview_only?: boolean;
  invoice_no?: string;
  host?: string;
  paths?: string[];
  warnings?: string[];
  files?: Array<{
    kind?: string;
    name?: string;
    path?: string;
    size?: number;
    [key: string]: unknown;
  }>;
  [key: string]: unknown;
}
