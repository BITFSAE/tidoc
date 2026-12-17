export type ApiRecord = Record<string, unknown>;

export type ChangedCountResult = {
  changed: number;
};

export interface Diagnostic {
  code?: string;
  stage?: string;
  severity?: string;
  level?: string;
  target?: string;
  message?: string;
  field?: string;
  entry_id?: string;
  group_id?: string;
  sources?: Diagnostic[];
  [key: string]: unknown;
}

export interface ApiError extends Error {
  diagnostics: Diagnostic[];
  code?: string;
  stage?: string;
  open_url?: string;
  detail?: unknown;
  payload?: unknown;
  status?: number;
}

export interface ProfileHubInfo {
  user_id: string;
  user_name: string;
  disabled: boolean;
}

export interface ProfileOptionalFields {
  student_id?: string;
  contact?: string;
  bank_name?: string;
  bank_card?: string;
  season?: string;
}

export interface ProfileFieldsInput extends ProfileOptionalFields {
  name?: string;
  reviewer?: string;
}

export interface Profile extends ProfileOptionalFields {
  id: string;
  name: string;
  reviewer: string;
  is_default: boolean | number;
  created_at: string;
  hub?: ProfileHubInfo | null;
}

export type EntryStatus = 'draft' | 'partial' | 'complete';
export type CheckStatus = 'pass' | 'warning' | 'blocked';
export type InvoiceType = 'general' | 'railway';
export type ReimbursementStage = 'organizing' | 'reimbursed';
export type AttachmentType =
  | 'invoice_pdf'
  | 'invoice_xml'
  | 'payment_screenshot'
  | 'physical_image'
  | 'inspection_pdf'
  | 'other';

export interface EntryFieldValue {
  origin: string;
  current: string;
  modified: boolean;
  value_source: string;
}

export interface EntryFields {
  paid_amount?: EntryFieldValue;
  actual_item_name?: EntryFieldValue;
  notes?: EntryFieldValue;
  [field: string]: EntryFieldValue | undefined;
}

export interface EntryItem {
  id: number;
  entry_id: string;
  name: string;
  actual_name: string;
  unit: string;
  quantity: string;
  unit_price: string;
  total: string;
  spec: string;
  ordinal: number;
}

export interface EntryItemInput {
  name?: string;
  actual_name?: string;
  unit?: string;
  quantity?: string;
  unit_price?: string;
  total?: string;
  spec?: string;
  ordinal?: number;
}

export interface CheckLine {
  text: string;
  category: string;
  reviewed: boolean;
}

export interface InspectionInfo {
  files?: number;
  count?: number | null;
  count_scope?: string;
  checked_at?: string;
  invoice_no?: string;
  [key: string]: unknown;
}

export interface EntryAttachment {
  id: string;
  entry_id: string;
  type: AttachmentType | string;
  original_name: string;
  stored_path: string;
  abs_path?: string;
  sha256: string;
  note: string;
  recognition_version: string;
  recognition_status: string;
  recognized_value: string;
  recognition_message: string;
  role_id: string;
  role_definition_revision_id?: string | null;
  added_at: string;
  inspection?: InspectionInfo | null;
  payment_ai?: {
    paid_amount: string;
    applied: boolean;
    needs_review: boolean;
  };
  cleanup_warning?: string;
  paid_amount_reset?: {
    reset: boolean;
    value: string;
  };
  [key: string]: unknown;
}

export interface AttachmentUpdateFields {
  type?: AttachmentType | string;
  src_path?: string;
  note?: string;
  payment_ai_job_id?: string;
}

export interface AttachmentDeleteResult {
  deleted: string;
  paid_amount_reset: {
    reset: boolean;
    value: string;
  };
  cleanup_warning?: string;
  [key: string]: unknown;
}

export interface AddAttachmentOptions {
  role_id?: string;
  skip_payment_ai?: boolean;
  apply_payment_ai?: boolean;
  payment_ai_job_id?: string;
  inspection_action?: 'keep' | 'replace' | string;
  inspection_existing_ids?: string[];
  inspection_replace_id?: string;
  [key: string]: unknown;
}

export interface FieldHistoryItem {
  id: number;
  entry_id: string;
  field: string;
  old_value: string;
  new_value: string;
  profile_id: string;
  changed_at: string;
}

export interface EntryBatchSummary {
  id: string;
  name: string;
  archived: boolean;
  reimbursement_stage: ReimbursementStage | string;
  reimbursement_date: string;
}

export interface EntryBatchMembership extends EntryBatchSummary {
  note?: string;
  added_at?: string;
}

export interface RailwayMetadata {
  passenger_name?: string;
  departure_station?: string;
  arrival_station?: string;
  train_number?: string;
  travel_date?: string;
  departure_time?: string;
  seat_class?: string;
  carriage?: string;
  seat_number?: string;
  ticket_number?: string;
  business_type?: string;
  business_type_raw?: string;
  passenger_id?: string;
  [key: string]: string | undefined;
}

export interface MaterialRole {
  id: string;
  label?: string;
  order?: number;
  min_count?: number;
  max_count?: number | null;
  presentation?: string;
  quick_action?: boolean;
  reclassifiable?: boolean;
  extensions?: string[];
  required?: boolean;
  [key: string]: unknown;
}

export interface Completeness {
  ready: boolean;
  status: EntryStatus | string;
  missing: string[];
  diagnostics?: Diagnostic[];
}

export interface HubEntryLink {
  server_url: string;
  space_id: string;
  space_name: string;
  remote_entry_id: string;
  remote_revision: number;
  owner_user_id: string;
  owner_name: string;
  review_state: string;
  review_note: string;
  last_synced_at: string;
}
