/* 与 Python 后端的通信封装。所有后端方法通过 window.pywebview.api 暴露，
   统一返回 {ok, data|error}。这里做等待桥就绪 + 解包 + 报错。 */

import type { PywebviewBridgeMethods, PywebviewBridgeResponse } from './bridge';

export type ApiRecord = Record<string, unknown>;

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

export interface SchemaFieldOption {
  value: string;
  label: string;
}

export interface SchemaField {
  id: string;
  label: string;
  type: string;
  scope?: string;
  presentation?: string;
  visible?: boolean;
  visible_when?: unknown;
  editable?: boolean;
  required_at?: string[];
  options?: SchemaFieldOption[];
  help?: string;
  default?: unknown;
  max_length?: number;
}

export interface SchemaDescription {
  fields?: SchemaField[];
  values?: Record<string, unknown>;
  history_values?: Array<{ label?: string; field_id?: string; value: unknown }>;
  scheme_id?: string;
  revision_id?: string;
  version?: number;
  package_id?: string;
  scope?: string;
  owner_id?: string;
  definition?: {
    revision_id?: string;
    package_id?: string;
    fields?: SchemaField[];
  };
  history?: unknown[];
}

export type ExtensionScope = 'entry' | 'batch' | 'scheme' | 'payee' | 'export';

export interface TitleProfile {
  id?: string;
  name: string;
  short_name?: string;
  tax_id?: string;
  color?: string;
  [key: string]: unknown;
}

export interface OutputDefinition {
  id: string;
  label: string;
  type: string;
  payee_mode?: string;
  default_selected?: boolean;
  amount_basis?: string;
  sort_by?: string;
  rows?: string;
  columns?: unknown[];
  group_by?: unknown[];
  when?: unknown;
  required_fields?: unknown[];
  totals?: boolean;
  xlsx?: Record<string, unknown>;
  pdf?: {
    roles?: string[];
    include_roles?: string[];
    page_layout?: string;
    skip_blank_inspection_tails?: boolean;
    [key: string]: unknown;
  };
  attachments?: {
    group_by?: string[];
  };
}

export interface RuleDefinition {
  id?: string;
  message: string;
}

export interface SettingPolicy {
  fixed?: unknown;
  editable?: boolean;
  presentation?: string;
  default?: unknown;
}

export interface SettingCatalogSpec {
  type: string;
  label?: string;
  enum?: string[];
  default?: unknown;
  value?: unknown;
  scopes?: string[];
}

export interface SchemeManifest {
  name: string;
  package_id?: string;
  package_version?: string;
  author?: string;
  description?: string;
}

export interface SchemeDefinition {
  manifest: SchemeManifest;
  scheme: {
    titles: TitleProfile[];
    settings: Record<string, SettingPolicy>;
    default_outputs?: string[];
  };
  effective_settings: Record<string, unknown>;
  materials: MaterialRole[];
  declared_materials?: string[];
  outputs: OutputDefinition[];
  rules: RuleDefinition[];
  fields: SchemaField[];
}

export interface RevisionRecord {
  revision_id: string;
  created_at: string;
  [key: string]: unknown;
}

export interface SchemeRecord {
  id: string;
  name: string;
  package_id: string;
  package_version: string;
  revision_id: string;
  current_revision_id?: string;
  is_default?: boolean;
  disabled?: boolean;
  definition: SchemeDefinition;
  settings_descriptions?: Record<string, SettingCatalogSpec>;
  settings_catalog?: Record<string, SettingCatalogSpec>;
  settings_baseline?: Record<string, unknown>;
  titles_baseline?: TitleProfile[];
  requirements?: Record<string, boolean>;
  requirements_baseline?: Record<string, boolean>;
  default_payee_id?: string | null;
  profile_payee_mappings?: Record<string, string | null>;
  revision_history?: RevisionRecord[];
}

export interface SetupState {
  state?: string;
  ready?: boolean;
  needs_legacy_preferences?: boolean;
  legacy?: boolean;
  legacy_preference_keys?: string[];
  default_scheme_id?: string | null;
  revision_id?: string | null;
  needs_selection?: boolean;
}

export interface BitfsaeRecoveryState {
  should_prompt?: boolean;
  needed?: boolean;
  in_window?: boolean;
  opted_out?: boolean;
  seen_version?: string;
  current_version?: string;
  max_version?: string;
  current_scheme_id?: string;
  current_scheme_name?: string;
  current_package_id?: string;
  is_default_bitfsae?: boolean;
  is_legacy_default?: boolean;
  target_scheme_id?: string;
  target_scheme_name?: string;
  legacy_scheme_id?: string;
  active_entry_count?: number;
  active_batch_count?: number;
  [key: string]: unknown;
}

export interface RestoreBitfsaeSchemeResult {
  target_scheme_id: string;
  target_scheme_name: string;
  previous_scheme_id: string;
  previous_scheme_name: string;
  rebound_entries: number;
  updated_batches: number;
  migrated_payees: number;
  disabled_legacy: boolean;
}

export interface AdapterChangeItem {
  id?: string;
  kind?: string;
  change?: string;
  before?: { label?: string; name?: string };
  after?: { label?: string; name?: string };
}

export interface AdapterConflictItem {
  id: string;
  kind?: string;
  message: string;
}

export interface AdapterPreview {
  preview_id: string;
  content_hash?: string;
  manifest?: SchemeManifest;
  schemes?: SchemeRecord[];
  diagnostics?: Diagnostic[];
  changes?: Record<string, AdapterChangeItem[]>;
  conflicts?: Record<string, AdapterConflictItem[]>;
  materials?: MaterialRole[];
  outputs?: OutputDefinition[];
  ok?: boolean;
}

export interface AdapterInstallOptions {
  mode?: 'install' | 'update' | 'copy' | string;
  scheme_id?: string | null;
  name?: string;
  set_default?: boolean;
  resolutions?: Record<string, string>;
  [key: string]: unknown;
}

export interface OperationState {
  operation_id?: string;
  status?: string;
  stage?: string;
  message?: string;
  completed?: number;
  total?: number;
}

export interface SchemeUpdateChanges {
  settings?: Record<string, unknown>;
  clear?: string[];
  titles?: TitleProfile[];
  material_requirements?: Record<string, boolean>;
  [key: string]: unknown;
}

export interface AdapterExportOptions {
  package_id?: string;
  package_version?: string;
  name?: string;
  author?: string;
  description?: string;
  output_path?: string;
  overwrite?: boolean;
  [key: string]: unknown;
}

export interface RebindMappings {
  fields?: Record<string, string>;
  materials?: Record<string, string>;
  [key: string]: unknown;
}

export interface RebindPlanEntry {
  entry_id: string;
  old_status: string;
  status: string;
}

export interface RebindPlan {
  preview_id: string;
  ok: boolean;
  diagnostics?: Diagnostic[];
  entries?: RebindPlanEntry[];
}

export interface RebindResult {
  changed: number;
  entry_ids: string[];
  scheme_id: string;
  revision_id: string;
}

export interface ExportGroupInfo {
  group_id: string;
  output_id?: string;
  scheme_id?: string;
  revision_id?: string;
  scheme_name?: string;
  filename?: string;
  title?: { name?: string };
  payee?: { name?: string; account_tail?: string };
}

export interface ExportPlan {
  plan_id: string;
  ok: boolean;
  diagnostics?: Diagnostic[];
  groups?: ExportGroupInfo[];
}

export interface ExportRunResult {
  status: string;
  job_id?: string;
  id?: string;
  diagnostics?: Diagnostic[];
}

export interface ExportProgressState {
  job_id?: string;
  status?: string;
  phase?: string;
  message?: string;
  completed?: number;
  total?: number;
}

export interface ExportJobFile {
  path?: string;
  absolute_path?: string;
  filename?: string;
  name?: string;
  type?: string;
}

export interface ExportJobRecord {
  id?: string;
  job_id?: string;
  status: string;
  created_at: string;
  files?: Array<string | ExportJobFile>;
  diagnostics?: Diagnostic[];
  snapshot?: {
    entry_ids?: string[];
    groups?: ExportGroupInfo[];
    files?: Array<{ context?: { entries?: EntryAdapterSnapshot[] } }>;
  };
}

export interface EntryAdapterSource {
  definition?: {
    manifest?: SchemeManifest;
    fields?: SchemaField[];
  };
  extension_values?: Array<{ field_id: string; value: unknown }>;
}

export interface EntryExtensionHistoryItem {
  kind: string;
  changed_at: string;
}

export interface EntryAdapterSnapshot {
  id: string;
  invoice_no?: string;
  invoice_type?: string;
  scheme_id?: string | null;
  scheme_revision_id?: string | null;
  material_roles?: MaterialRole[];
  role_counts?: Record<string, number>;
  attachments?: EntryAttachment[];
  diagnostics?: Diagnostic[];
  batches?: Array<{ id: string; name: string }>;
  adapter?: {
    scheme_name?: string;
    revision_id?: string;
    definition?: SchemeDefinition | Record<string, unknown> | null;
  };
  adapter_sources?: EntryAdapterSource[];
  extension_history?: Array<EntryExtensionHistoryItem | Record<string, unknown>>;
}

export interface Entry {
  id: string;
  profile_id: string;
  title: string;
  invoice_no: string;
  invoice_date: string;
  seller: string;
  seller_tax_id: string;
  recognition_data?: string;
  total: string;
  buyer_name: string;
  buyer_tax_id: string;
  category: string;
  tags: string[];
  status: EntryStatus | string;
  check_status: CheckStatus | string;
  check_message: string;
  check_lines: CheckLine[];
  check_open: string[];
  source: string;
  recognition_version?: string;
  recognition_fingerprint?: string;
  scheme_id: string | null;
  scheme_revision_id: string | null;
  title_profile_id: string;
  status_engine_version?: string;
  created_at: string;
  updated_at: string;
  invoice_type: InvoiceType | string;
  railway: RailwayMetadata;
  fields: EntryFields;
  inspection: InspectionInfo | null;
  batches: EntryBatchSummary[];
  adapter_sources: EntryAdapterSource[];
  has_invoice: boolean;
  has_payment: boolean;
  has_physical: boolean;
  has_inspection: boolean;
  completeness: Completeness;
  diagnostics: Diagnostic[];
  paid_required: boolean;
  modified_fields: string[];
  hub: HubEntryLink | null;
  ocr_pending?: boolean;
  ocr_recognized?: boolean;
  attachment_count?: number;
  attachment_types?: Record<string, number>;
  role_counts?: Record<string, number>;
  invoice_recognition_state?: string;
  invoice_recognition_outdated?: boolean;
  extension_values?: Record<string, unknown>;
  historical_extension_values?: Array<Record<string, unknown>>;
  title_profile?: TitleProfile | null;
  material_roles?: MaterialRole[];
  verification_visible?: boolean;
  items?: EntryItem[];
  attachments?: EntryAttachment[];
  history?: FieldHistoryItem[];
  batch_id?: string | null;
  batch_name?: string;
  adapter?: {
    scheme_name: string;
    revision_id: string;
    definition: SchemeDefinition | Record<string, unknown> | null;
  };
  extension_history?: Array<EntryExtensionHistoryItem | Record<string, unknown>>;
}

export interface EntryDetail extends Entry {
  items: EntryItem[];
  attachments: EntryAttachment[];
  history: FieldHistoryItem[];
  batch_id: string | null;
  batch_name: string;
}

export interface EntryFilters {
  title?: string;
  scheme_id?: string;
  profile_id?: string;
  hub_review_state?: string;
  hub_server_url?: string;
  hub_space_id?: string;
  hub_owner_user_id?: string;
  status?: EntryStatus | string;
  check_status?: CheckStatus | string;
  category?: string;
  seller?: string;
  invoice_type?: InvoiceType | 'all' | string;
  passenger_name?: string;
  railway_business_type?: string;
  departure_station?: string;
  arrival_station?: string;
  travel_date_from?: string;
  travel_date_to?: string;
  train_number?: string;
  keyword?: string;
  date_from?: string;
  date_to?: string;
  modified_only?: boolean;
  has_notes?: boolean | 'yes' | 'no' | '';
  payment_count?: 'none' | 'multiple' | string;
  tags?: string | string[];
  batch_id?: string;
  not_in_batch_id?: string;
  exclude_batch_id?: string;
  unbatched?: boolean;
  unbatched_only?: boolean;
  active_only?: boolean;
  archived_only?: boolean;
  amount_min?: string | number;
  amount_max?: string | number;
  sort?: string;
  sort_dir?: 'asc' | 'desc' | string;
  ocr_pending?: boolean;
  ocr_recognized?: boolean;
  [key: string]: unknown;
}

export interface CreateEntryArgs {
  profileId: string;
  title?: string | null;
  xmlPath?: string | null;
  pdfPath?: string | null;
  paymentPaths?: string[] | null;
  inspectionPath?: string | null;
  status?: EntryStatus | string | null;
  physicalPaths?: string[] | null;
  schemeId?: string | null;
  batchId?: string | null;
  paymentAiJobId?: string | null;
}

export interface BatchPersonStat {
  profile_id: string;
  name: string;
  reviewer: string;
  count: number;
  total: string;
  incomplete: number;
}

export interface BatchStats {
  count: number;
  total: string;
  incomplete: number;
  by_person: BatchPersonStat[];
  by_title: Record<string, number>;
}

export interface PayeeInfo {
  id: string;
  name: string;
  personnel_id: string;
  contact: string;
  account_type: string;
  bank_name: string;
  account_number: string;
  personnel_number?: string;
  phone?: string;
  [key: string]: unknown;
}

export interface SharedBatchLink {
  server_url?: string;
  user_id?: string;
  space_id?: string;
  space_name?: string;
  auto_sync?: boolean;
  space_archived?: boolean;
  reimbursement_revision?: number;
  reimbursement_needs_upgrade?: boolean;
  needs_upgrade?: boolean;
  last_state?: string;
  last_sync?: string;
  last_message?: string;
  state?: HubSyncState | string;
  message?: string;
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
  checking?: boolean;
  progress?: { done?: number };
  [key: string]: unknown;
}

export interface Batch {
  id: string;
  name: string;
  note: string;
  archived: boolean;
  reimbursement_stage: ReimbursementStage | string;
  reimbursement_date: string;
  reimbursement_note: string;
  reimbursement_updated_at: string;
  reimbursement_updated_by: string;
  created_at: string;
  updated_at: string;
  default_scheme_id: string | null;
  default_revision_id: string | null;
  output_settings: Record<string, unknown>;
  count: number;
  stats: BatchStats;
  shared_batch?: SharedBatchLink | null;
  payee_mappings?: Record<string, PayeeInfo>;
  entry_ids?: string[];
  entry_notes?: Record<string, string>;
}

export interface BatchListResponse {
  batches: Batch[];
  unbatched_count: number;
}

export interface BatchUpdateFields {
  name?: string;
  note?: string;
}

export interface BatchReimbursementHistoryItem {
  id?: number;
  batch_id?: string;
  from_stage?: string;
  to_stage?: string;
  stage_date?: string;
  note?: string;
  actor_name?: string;
  actor_id?: string;
  source?: string;
  changed_at?: string;
}

export interface BatchReimbursementHistoryResponse {
  history: BatchReimbursementHistoryItem[];
  source?: string;
  needs_upgrade: boolean;
}

export interface BatchDeleteResult {
  deleted: string;
  deleted_entries: number;
  cleanup_warning: string;
}

export interface RailwayFilterOptions {
  has_railway: boolean;
  has_general: boolean;
  passenger_names: string[];
  departure_stations: string[];
  arrival_stations: string[];
}

export interface ScopeFilterOptions extends RailwayFilterOptions {
  business_types: string[];
  has_missing_passenger: boolean;
  titles: string[];
  profile_ids: string[];
  tags: string[];
}

export interface PaymentAiPricing {
  known?: boolean;
  input?: number | string;
  output?: number | string;
  updated?: string;
  period?: string;
  calendar_known?: boolean;
  url?: string;
}

export interface PaymentAiConfig {
  provider: string;
  base_url: string;
  model: string;
  concurrency: number;
  input_price: number;
  output_price: number;
  requirements: string;
  prompt: string;
  default_prompt: string;
  custom_base_url?: string;
  custom_model?: string;
  key_configured: boolean;
  key_masked?: string;
  balance_supported?: boolean;
  enabled: boolean;
  available?: boolean;
  pricing?: PaymentAiPricing;
  estimated_per_100?: number | null;
  total_calls?: number;
  total_estimated_cost?: number | null;
  estimate_basis?: string;
  estimate_count?: number;
  budget_tokens?: [number, number] | number[];
}

export interface PaymentAiSettingsValues {
  provider: string;
  base_url: string;
  model: string;
  concurrency: number;
  requirements: string;
  prompt: string;
  input_price: number;
  output_price: number;
  enabled?: boolean;
}

export interface PaymentAiBalanceRow {
  currency: string;
  total: string | number;
  topped_up: string | number;
  granted: string | number;
}

export interface PaymentAiBalanceResponse {
  available: boolean;
  balances: PaymentAiBalanceRow[];
}

export interface PaymentAiJobResultRow {
  path?: string;
  error?: string;
  cancelled?: boolean;
  message?: string;
  result?: {
    amount?: string;
    [key: string]: unknown;
  };
}

export interface PaymentAiSummaryEntry {
  entry_id: string;
  label: string;
  count: number;
  recognized_total?: number | string | null;
  applied?: number | string | null;
  notes?: string[];
}

export interface PaymentAiJobState {
  id: string;
  done: boolean;
  completed: number;
  total: number;
  active: number;
  queued: number;
  failed: number;
  cancelled_count: number;
  cached: number;
  retrying: number;
  elapsed: number;
  cost: number | null;
  unknown_cost?: boolean;
  error?: string;
  results: PaymentAiJobResultRow[];
  entries?: PaymentAiSummaryEntry[];
}

export interface PaymentAiResultItem {
  name: string;
  amount?: string;
  status: string;
  message?: string;
}

export interface PaymentAiResultView {
  items: PaymentAiResultItem[];
  compare_to: 'paid' | 'invoice' | string;
  recognized_total: string;
  paid: string;
  paid_source?: string;
  invoice_total: string;
  mismatch: boolean;
  settled: boolean;
  needs_review?: boolean;
  enabled: boolean;
  available: boolean;
}

export interface AppInfo {
  name: string;
  version: string;
  author?: string;
  repository: string;
  releases: string;
  [key: string]: unknown;
}

export interface DataPaths {
  root: string;
  attachments?: string;
  exports: string;
  db?: string;
  components?: string;
  updates?: string;
  is_default: boolean;
  [key: string]: unknown;
}

export interface PrintComponentStatus {
  available: boolean;
  ipc_versions?: number[];
  renderers?: string[];
  pdf_features?: string[];
  version?: string;
  [key: string]: unknown;
}

export interface OcrComponentStatus {
  available: boolean;
  credentials_configured?: boolean;
  access_key_id_masked?: string;
  total_calls?: number;
  version?: string;
  needs_repair?: boolean;
  [key: string]: unknown;
}

export interface VerificationPreferences {
  watch_directory?: string;
  trash_source_after_archive?: boolean;
  auto_captcha_supported?: boolean;
  auto_captcha?: boolean;
  captcha_calls?: number;
  captcha_cost?: number;
  [key: string]: unknown;
}

export interface SettingsData {
  paths: DataPaths;
  app_info: AppInfo;
  verification: VerificationPreferences;
  payment_ai: PaymentAiConfig;
  preferences: Record<string, string>;
  channel?: string;
  [key: string]: unknown;
}

export interface StorageMaintenanceStatus {
  files: number;
  size: number;
  exports_size: number;
  backups?: number;
  old_backups: number;
  old_backups_size: number;
  [key: string]: unknown;
}

export type UpdateChannel = 'stable' | 'beta';

export interface UpdateAssetInfo {
  size?: number;
  notes?: string | string[];
  auto_update?: { size?: number; [key: string]: unknown };
  [key: string]: unknown;
}

export interface UpdateItem {
  component: string;
  name?: string;
  available?: boolean;
  current_version?: string;
  latest_version?: string;
  manifest_missing?: boolean;
  needs_repair?: boolean;
  downloaded?: boolean;
  asset?: UpdateAssetInfo;
  [key: string]: unknown;
}

export interface UpdateStatus {
  updates?: UpdateItem[];
  checked_at?: number | string;
  platform?: string;
  current_core_version?: string;
  [key: string]: unknown;
}

export interface AutoUpdateStatus extends UpdateStatus {
  reason?: string;
  next_check_at?: number | string;
  error?: string;
  checked?: boolean;
}

export interface UpdateRuntime {
  state?: 'idle' | 'downloading' | 'ready' | 'failed' | 'installing' | string;
  stage?: string;
  version?: string;
  downloaded_bytes?: number;
  total_bytes?: number;
  progress?: number;
  speed_bps?: number;
  download_mode?: string;
  install_supported?: boolean;
  error?: string;
}

export interface StartupUpdateState {
  upgraded: boolean;
  first_launch: boolean;
  previous_version: string;
  current_version: string;
  latest_version?: string;
  notes: string[];
  seen_key?: string;
  scheme_recovery: BitfsaeRecoveryState;
}

export interface DownloadCoreUpdateResult {
  file_path: string;
  version?: string;
  launched: boolean;
  [key: string]: unknown;
}

export interface ComponentInstallResult {
  component: string;
  version: string;
  template_validation?: unknown;
  [key: string]: unknown;
}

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

let ready: Promise<void> | null = null;

function waitReady(): Promise<void> {
  if (ready) return ready;
  // 桥就绪判定：api 对象存在且已挂上方法。pywebview 会先注入空的 api={}，
  // 待 _createApi 执行后才填充函数，故不能只判断 api 存在（空对象也为真）。
  const bridgeReady = (): boolean =>
    Boolean(
      window.pywebview &&
        window.pywebview.api &&
        typeof window.pywebview.api.list_profiles === 'function',
    );
  ready = new Promise<void>((resolve) => {
    if (bridgeReady()) {
      resolve();
      return;
    }
    window.addEventListener(
      'pywebviewready',
      () => {
        // ready 事件后方法即已注入，但保险起见再轮询确认
        if (bridgeReady()) {
          resolve();
          return;
        }
        const t0 = window.setInterval(() => {
          if (bridgeReady()) {
            window.clearInterval(t0);
            resolve();
          }
        }, 30);
      },
      { once: true },
    );
    // 兜底轮询（某些平台事件时机不稳）
    const t = window.setInterval(() => {
      if (bridgeReady()) {
        window.clearInterval(t);
        resolve();
      }
    }, 50);
  });
  return ready;
}

type BridgeMethodName = keyof PywebviewBridgeMethods;

type BridgeArgs<K extends BridgeMethodName> =
  NonNullable<PywebviewBridgeMethods[K]> extends (...args: infer A) => Promise<unknown>
    ? A
    : never;

type BridgeResult<K extends BridgeMethodName> =
  NonNullable<PywebviewBridgeMethods[K]> extends (
    ...args: never[]
  ) => Promise<PywebviewBridgeResponse<infer D>>
    ? D
    : never;

async function call<K extends BridgeMethodName>(
  method: K,
  ...args: BridgeArgs<K>
): Promise<BridgeResult<K>> {
  await waitReady();
  const fn = window.pywebview?.api?.[method] as
    | ((
        ...callArgs: BridgeArgs<K>
      ) => Promise<PywebviewBridgeResponse<BridgeResult<K>> | BridgeResult<K>>)
    | undefined;
  if (!fn) throw new Error(`后端方法不存在：${String(method)}`);
  const res = await fn(...args);
  if (res && typeof res === 'object' && 'ok' in res && res.ok === false) {
    const bridgeErr = res as PywebviewBridgeResponse<BridgeResult<K>>;
    const error = new Error(bridgeErr.error || '未知错误') as ApiError;
    error.diagnostics = (bridgeErr.diagnostics as Diagnostic[] | undefined) || [];
    error.code = bridgeErr.code;
    // 二维码取票的失败带有出错阶段和可交给浏览器的取票链接；其他调用没有这些字段，保持 undefined。
    if (bridgeErr.stage !== undefined) error.stage = bridgeErr.stage;
    if (bridgeErr.open_url !== undefined) error.open_url = bridgeErr.open_url;
    if (bridgeErr.detail !== undefined) error.detail = bridgeErr.detail;
    if (bridgeErr.payload !== undefined) error.payload = bridgeErr.payload;
    throw error;
  }
  return (
    res && typeof res === 'object' && 'data' in res ? res.data : res
  ) as BridgeResult<K>;
}

export const Api = {
  ready: waitReady,
  railwayFilterOptions: (filters: EntryFilters = {}) =>
    call('railway_filter_options', filters),
  scopeFilterOptions: (filters: EntryFilters = {}) =>
    call('scope_filter_options', filters),
  listSchemes: (includeDisabled = false) =>
    call('list_schemes', includeDisabled),
  schemeDetails: (id: string | null = null) => call('scheme_details', id),
  schemeRevisionHistory: (id: string) => call('scheme_revision_history', id),
  adapterSetupState: () => call('adapter_setup_state'),
  completeAdapterSetup: (
    id: string | null = null,
    preferences: Record<string, unknown> | null = null,
  ) => call('complete_adapter_setup', id, preferences),
  inspectAdapter: (path: string, operation: string | null = null) =>
    call('inspect_adapter', path, operation),
  chooseAdapterFile: (operation: string | null = null) =>
    call('choose_adapter_file', operation),
  installAdapter: (
    id: string,
    options?: AdapterInstallOptions | ApiRecord | null,
    operation: string | null = null,
  ) => call('install_adapter', id, options || {}, operation),
  adapterOperationStatus: (id: string) => call('adapter_operation_status', id),
  cancelAdapterOperation: (id: string) => call('cancel_adapter_operation', id),
  setDefaultScheme: (id: string) => call('set_default_scheme', id),
  bitfsaeSchemeRecoveryStatus: () => call('bitfsae_scheme_recovery_status'),
  restoreDefaultBitfsaeScheme: () => call('restore_default_bitfsae_scheme'),
  dismissBitfsaeSchemeRecovery: (permanent = false) =>
    call('dismiss_bitfsae_scheme_recovery', !!permanent),
  copyScheme: (id: string, name: string) => call('copy_scheme', id, name),
  disableScheme: (id: string) => call('disable_scheme', id),
  enableScheme: (id: string) => call('enable_scheme', id),
  updateScheme: (
    id: string,
    revision: string,
    changes?: SchemeUpdateChanges | ApiRecord | null,
  ) => call('update_scheme', id, revision, changes || {}),
  rollbackScheme: (
    id: string,
    revision: string,
    expected: string | null = null,
  ) => call('rollback_scheme', id, revision, expected),
  exportAdapter: (
    id: string,
    options?: AdapterExportOptions | ApiRecord | null,
  ) => call('export_adapter', id, options || {}),
  getFormDescription: (
    scope: ExtensionScope | string,
    id: string,
    scheme: string | null = null,
    revision: string | null = null,
  ) => call('get_form_description', scope, id, scheme, revision),
  previewFormDescription: (
    scope: ExtensionScope | string,
    id: string,
    values: ApiRecord,
    scheme: string | null = null,
    revision: string | null = null,
  ) => call('preview_form_description', scope, id, values, scheme, revision),
  updateBatchOutputSettings: (
    id: string,
    values: ApiRecord,
    updatedAt: string | null = null,
  ) => call('update_batch_output_settings', id, values, updatedAt),
  saveExtensionValues: (
    scope: ExtensionScope | string,
    id: string,
    values: ApiRecord,
    scheme: string | null = null,
    version: number | string | null = null,
    revision: string | null = null,
  ) =>
    call(
      'save_extension_values',
      scope,
      id,
      values,
      scheme,
      version,
      revision,
    ),
  batchSaveExtensionValues: (ids: string[], field: string, value: unknown) =>
    call('batch_save_extension_values', ids, field, value),
  listPayees: () => call('list_payees'),
  savePayee: (
    id: string | null,
    values?: Partial<PayeeInfo> | ApiRecord | null,
  ) => call('save_payee', id, values),
  deletePayee: (id: string) => call('delete_payee', id),
  setPayeeMapping: (scheme: string, profile: string, payee: string | null) =>
    call('set_payee_mapping', scheme, profile, payee),
  setSchemePayee: (scheme: string, payee: string | null) =>
    call('set_scheme_payee', scheme, payee),
  setBatchPayee: (batch: string, scheme: string, payee: string | null) =>
    call('set_batch_payee', batch, scheme, payee),
  previewRebind: (
    ids: string[],
    scheme: string,
    revision: string | null = null,
    mappings: RebindMappings | ApiRecord | null = null,
  ) => call('preview_rebind', ids, scheme, revision, mappings),
  applyRebind: (id: string, operation: string | null = null) =>
    call('apply_rebind', id, operation),
  previewExport: (
    ids: string[],
    outputs?: string[] | null,
    options?: ApiRecord | null,
  ) => call('preview_export', ids, outputs, options || {}),
  runExport: (id: string, dir: string | null = null) =>
    call('run_export', id, dir),
  cancelExport: (id: string) => call('cancel_export', id),
  listExportJobs: () => call('list_export_jobs'),
  getExportJob: (id: string) => call('get_export_job', id),
  getExportProgress: (id: string) => call('get_export_progress', id),
  regenerateExport: (id: string) => call('regenerate_export', id),
  reclassifyAttachment: (
    id: string,
    role: string,
    paymentAiJobId: string | null = null,
  ) => call('reclassify_attachment', id, role, '', paymentAiJobId),

  paymentAiSettings: () => call('payment_ai_settings'),
  paymentAiBalance: () => call('payment_ai_balance'),
  savePaymentAiSettings: (
    values: Partial<PaymentAiSettingsValues> | ApiRecord,
    key: string | null = null,
    clear = false,
  ) => call('save_payment_ai_settings', values, key, clear),
  startPaymentAi: (
    paths: string[] | null = null,
    ids: string[] | null = null,
  ) => call('start_payment_ai', paths, ids),
  paymentAiProgress: (id: string) => call('payment_ai_progress', id),
  cancelPaymentAi: (id: string) => call('cancel_payment_ai', id),
  paymentAiResult: (id: string) => call('payment_ai_result', id),
  applyPaymentAiTotal: (id: string) => call('apply_payment_ai_total', id),
  listProfiles: () => call('list_profiles'),
  createProfile: (
    name: string,
    reviewer: string,
    isDefault?: boolean,
    opt?: ProfileOptionalFields | null,
  ) => call('create_profile', name, reviewer, isDefault, opt || {}),
  updateProfile: (id: string, fields?: ProfileFieldsInput | null) =>
    call('update_profile', id, fields || {}),
  setDefaultProfile: (id: string) => call('set_default_profile', id),
  deleteProfile: (id: string) => call('delete_profile', id),
  appPreference: (key: string, defaultValue?: string | null) =>
    call('app_preference', key, defaultValue || ''),
  setAppPreference: (key: string, value?: string | null) =>
    call('set_app_preference', key, value || ''),
  materialRequirements: () => call('material_requirements'),
  titleProfiles: () => call('title_profiles'),
  takeLaunchFile: () => call('take_launch_file'),
  invoiceVerificationPreferences: () =>
    call('invoice_verification_preferences'),
  setInvoiceVerificationPreferences: (
    options?: Partial<VerificationPreferences> | ApiRecord | null,
  ) => call('set_invoice_verification_preferences', options || {}),
  appInfo: () => call('app_info'),
  settingsData: () => call('settings_data'),
  startupUpdateState: () => call('startup_update_state'),
  markFrontendReady: () => call('mark_frontend_ready'),

  parseFiles: (
    xml?: string | null,
    pdf?: string | null,
    scheme: string | null = null,
  ) => call('parse_files', xml, pdf, scheme),
  reparseEntries: (ids?: string[] | null) => call('reparse_entries', ids || []),
  invoiceRecognitionNotice: () => call('invoice_recognition_notice'),
  dismissInvoiceRecognitionNotice: (version: string) =>
    call('dismiss_invoice_recognition_notice', version),
  recognitionPreview: (ids?: string[] | null) =>
    call('recognition_preview', ids || []),
  rerecognizeMaterials: (
    ids?: string[] | null,
    kinds?: string[] | null,
    forceNewer?: boolean,
  ) => call('rerecognize_materials', ids || [], kinds || [], !!forceNewer),
  createEntry: (args: CreateEntryArgs) =>
    call(
      'create_entry',
      args.profileId,
      args.title || '',
      args.xmlPath || null,
      args.pdfPath || null,
      args.paymentPaths || [],
      args.inspectionPath || null,
      args.status || 'draft',
      args.physicalPaths || [],
      args.schemeId || null,
      args.batchId || null,
      args.paymentAiJobId || null,
    ),

  listEntries: (filters?: EntryFilters | null) =>
    call('list_entries', filters || {}),
  countArchivedMatches: (filters?: EntryFilters | null) =>
    call('count_archived_matches', filters || {}),
  listTitles: () => call('list_titles'),
  getEntry: (id: string) => call('get_entry', id),
  updateField: (
    id: string,
    field: string,
    value: string,
    pid?: string | null,
  ) => call('update_field', id, field, value, pid || ''),
  setRecognizedPaidAmount: (id: string, value: string) =>
    call('set_recognized_paid_amount', id, value),
  correctLocked: (
    id: string,
    field: string,
    value: string,
    pid?: string | null,
  ) => call('correct_locked_field', id, field, value, pid || ''),
  reviewCheckLines: (
    id: string,
    texts?: string[] | null,
    reviewed?: boolean,
    operatorProfileId?: string | null,
  ) =>
    call(
      'review_check_lines',
      id,
      texts || [],
      reviewed !== false,
      operatorProfileId || '',
    ),
  reviewAllCheckLines: (
    ids?: string[] | null,
    operatorProfileId?: string | null,
  ) => call('review_all_check_lines', ids || [], operatorProfileId || ''),
  updateEntryProfile: (
    id: string,
    profileId: string,
    operatorProfileId?: string | null,
  ) => call('update_entry_profile', id, profileId, operatorProfileId || ''),
  updateEntryProfiles: (
    ids: string[] | null | undefined,
    profileId: string,
    operatorProfileId?: string | null,
  ) => call('update_entry_profiles', ids || [], profileId, operatorProfileId || ''),
  setMeta: (
    id: string,
    category?:
      | string
      | { category?: string | null; tags?: string[] | null }
      | null,
    tags?: string[] | null,
  ) => call('set_meta', id, category, tags),
  deleteEntry: (id: string) => call('delete_entry', id),
  deleteEntries: (ids: string[]) => call('delete_entries', ids),

  addTag: (ids: string[], tag: string) => call('add_tag', ids, tag),
  removeTag: (ids: string[], tag: string) => call('remove_tag', ids, tag),
  listTags: () => call('list_tags'),
  renameTag: (oldTag: string, newTag: string) =>
    call('rename_tag', oldTag, newTag),
  deleteTag: (tag: string) => call('delete_tag', tag),

  listBatches: (includeArchived?: boolean) =>
    call('list_batches', !!includeArchived),
  getBatch: (id: string) => call('get_batch', id),
  reorderBatches: (ids?: string[] | null) => call('reorder_batches', ids || []),
  createBatch: (name: string, note?: string | null, entryIds?: string[] | null) =>
    call('create_batch', name, note || '', entryIds || []),
  updateBatch: (id: string, fields?: BatchUpdateFields | null) =>
    call('update_batch', id, fields || {}),
  archiveBatch: (id: string, archived?: boolean) =>
    call('archive_batch', id, archived !== false),
  updateBatchReimbursement: (
    id: string,
    stage: ReimbursementStage | string,
    stageDate: string | null = '',
    note: string | null = '',
    alsoArchive = false,
    unarchiveIfNeeded = false,
  ) =>
    call(
      'update_batch_reimbursement',
      id,
      stage,
      stageDate || '',
      note || '',
      !!alsoArchive,
      !!unarchiveIfNeeded,
    ),
  batchReimbursementHistory: (id: string) =>
    call('batch_reimbursement_history', id),
  deleteBatch: (id: string, deleteEntries?: boolean) =>
    call('delete_batch', id, !!deleteEntries),
  addEntriesToBatch: (id: string, entryIds?: string[] | null) =>
    call('add_entries_to_batch', id, entryIds || []),
  removeEntriesFromBatch: (id: string, entryIds?: string[] | null) =>
    call('remove_entries_from_batch', id, entryIds || []),
  moveEntriesBetweenBatches: (
    sourceId: string,
    targetId: string,
    entryIds?: string[] | null,
  ) => call('move_entries_between_batches', sourceId, targetId, entryIds || []),
  setEntryBatch: (entryId: string, batchId?: string | null) =>
    call('set_entry_batch', entryId, batchId || ''),
  setEntriesBatch: (entryIds?: string[] | null, batchId?: string | null) =>
    call('set_entries_batch', entryIds || [], batchId || ''),
  setBatchEntryNote: (id: string, entryId: string, note?: string | null) =>
    call('set_batch_entry_note', id, entryId, note || ''),
  batchesOfEntry: (entryId: string) => call('batches_of_entry', entryId),

  addItem: (entryId: string, fields?: EntryItemInput | null) =>
    call('add_item', entryId, fields || {}),
  updateItem: (itemId: number | string, fields?: EntryItemInput | null) =>
    call('update_item', itemId, fields || {}),
  deleteItem: (itemId: number | string) => call('delete_item', itemId),

  addAttachment: (
    id: string,
    path: string,
    type: AttachmentType | string,
    note?: string | null,
    options?: AddAttachmentOptions | ApiRecord | null,
  ) => call('add_attachment', id, path, type, note || '', options || null),
  deleteAttachment: (id: string) => call('delete_attachment', id),
  setAttachmentNote: (id: string, note: string) =>
    call('set_attachment_note', id, note),
  updateAttachment: (
    id: string,
    fields?: AttachmentUpdateFields | ApiRecord | null,
  ) => call('update_attachment', id, fields || {}),
  openAttachment: (id: string) => call('open_attachment', id),
  revealAttachment: (id: string) => call('reveal_attachment', id),
  invoiceVerificationInfo: (id: string) =>
    call('invoice_verification_info', id),
  startInvoiceVerification: (
    id: string,
    fields?: ApiRecord | null,
    auto = false,
    save:
      | boolean
      | string
      | VerificationSaveOption
      | ApiRecord
      | null = null,
  ) => call('start_invoice_verification', id, fields || {}, auto, save),
  invoiceVerificationStatus: (
    sessionId: string,
    options: VerificationStatusOptions | ApiRecord | null = null,
  ) => call('invoice_verification_status', sessionId, options),
  closeInvoiceVerification: (sessionId: string) =>
    call('close_invoice_verification', sessionId),
  startInvoiceVerificationBatch: (
    ids: string[],
    concurrency = 2,
    replaceExisting = false,
  ) =>
    call(
      'start_invoice_verification_batch',
      ids,
      concurrency,
      replaceExisting,
    ),
  invoiceVerificationBatchStatus: (id: string) =>
    call('invoice_verification_batch_status', id),
  cancelInvoiceVerificationBatch: (id: string) =>
    call('cancel_invoice_verification_batch', id),

  printComponentStatus: () => call('print_component_status'),
  ocrComponentStatus: () => call('ocr_component_status'),
  saveOcrCredentials: (keyId: string, keySecret: string) =>
    call('save_ocr_credentials', keyId, keySecret),
  clearOcrCredentials: () => call('clear_ocr_credentials'),
  ocrPreview: (ids?: string[] | null) => call('ocr_preview', ids || []),
  runOcrRecognition: (
    ids?: string[] | null,
    options?: OcrRecognitionOptions | ApiRecord | null,
  ) => call('run_ocr_recognition', ids || [], options || null),
  getOcrResult: (id: string) => call('get_ocr_result', id),
  applyOcrField: (id: string, field: string) =>
    call('apply_ocr_field', id, field),
  applyOcrItems: (id: string) => call('apply_ocr_items', id),
  updateChannel: () => call('update_channel'),
  setUpdateChannel: (channel: UpdateChannel | string) =>
    call('set_update_channel', channel),
  checkUpdates: () => call('check_updates'),
  cachedUpdateStatus: () => call('cached_update_status'),
  autoCheckUpdates: () => call('auto_check_updates'),
  coreUpdateStatus: () => call('core_update_status'),
  startCoreUpdateDownload: () => call('start_core_update_download'),
  installCoreUpdate: () => call('install_core_update'),
  downloadCoreUpdate: () => call('download_core_update'),
  openDownloadedCoreUpdate: () => call('open_downloaded_core_update'),
  installPrintComponent: () => call('install_print_component'),
  installOcrComponent: () => call('install_ocr_component'),

  buildSummary: (ids: string[]) => call('build_summary', ids),
  previewBindleTransfer: (ids: string[]) =>
    call('preview_bindle_transfer', ids),
  exportBindle: (
    ids: string[],
    name?: string | null,
    options: BindleExportOptions | ApiRecord | null = null,
  ) => call('export_bindle', ids, name, options),
  exportOverviewExcel: (ids: string[], name?: string | null) =>
    call('export_overview_excel', ids, name),
  exportAttachmentArchive: (ids: string[], name?: string | null) =>
    call('export_attachment_archive', ids, name),
  inspectBindle: (path: string, scheme: string | null = null) =>
    call('inspect_bindle', path, scheme),
  importBindle: (
    path: string,
    pid: string,
    allowTampered?: boolean,
    options?: Partial<BindleImportOptions> | ApiRecord | null,
  ) => call('import_bindle', path, pid, !!allowTampered, options || null),

  pickFiles: (multiple?: boolean, fileTypes?: string[] | null) =>
    call('pick_files', multiple !== false, fileTypes || null),
  pickFolder: () => call('pick_folder'),
  scanFolder: (folder: string) => call('scan_folder', folder),
  scanFiles: (paths?: string[] | null) => call('scan_files', paths || []),
  classifyMaterialFiles: (paths?: string[] | null) =>
    call('classify_material_files', paths || []),
  suggestMaterialBindings: (
    infos?: ApiRecord[] | null,
    candidateEntryIds?: string[] | null,
  ) => call('suggest_material_bindings', infos || [], candidateEntryIds || []),
  takeDroppedPaths: (
    files?: Array<DroppedFileMetaInput | ApiRecord> | null,
  ) => call('take_dropped_paths', files || []),
  saveDroppedFiles: (
    files?: Array<DroppedFileUploadInput | ApiRecord> | null,
  ) => call('save_dropped_files', files || []),
  cleanupDroppedFiles: (paths?: string[] | null) =>
    call('cleanup_dropped_files', paths || []),
  batchCreateEntries: (
    profileId: string,
    groups: Array<BatchCreateGroupInput | ApiRecord>,
    title?: string | null,
    scheme: string | null = null,
    batch: string | null = null,
  ) => call('batch_create_entries', profileId, groups, title || '', scheme, batch),
  dataRoot: () => call('data_root_path'),
  chooseAndMigrateDataRoot: () => call('choose_and_migrate_data_root'),
  resetDataRootToDefault: () => call('reset_data_root_to_default'),
  storageMaintenanceStatus: () => call('storage_maintenance_status'),
  cleanupAppCache: () => call('cleanup_app_cache'),
  cleanupOldBackups: () => call('cleanup_old_backups'),
  openPath: (path: string) => call('open_path', path),
  openExternalUrl: (url: string) => call('open_external_url', url),
  // 二维码取票：识别图片里的税务平台取票二维码并联网取回发票文件；preview_only 只识别、不联网。
  cancelInvoiceQr: (requestId: string) => call('cancel_invoice_qr', requestId),
  fetchInvoiceByQr: (
    imagePath: string,
    options?: QrFetchOptions | ApiRecord | null,
  ) => call('fetch_invoice_by_qr', imagePath, options || null),

  // 团队协同共享区（全部由用户显式触发，无后台自动联网）
  hubSettings: () => call('hub_settings'),
  hubBatchLinks: () => call('hub_batch_links'),
  hubLinkBatch: (
    batchId?: string | null,
    spaceId?: string | null,
    autoSync?: boolean,
  ) => call('hub_link_batch', batchId || '', spaceId || '', !!autoSync),
  hubUnlinkBatch: (batchId: string) => call('hub_unlink_batch', batchId),
  hubSetBatchAutoSync: (batchId: string, enabled?: boolean) =>
    call('hub_set_batch_auto_sync', batchId, !!enabled),
  hubSyncBatch: (batchId: string) => call('hub_sync_batch', batchId),
  hubStopBatchSync: (batchId: string) => call('hub_stop_batch_sync', batchId),
  hubBatchSyncReport: (batchId: string) =>
    call('hub_batch_sync_report', batchId),
  hubDetachOtherSpaceEntries: (batchId: string) =>
    call('hub_detach_other_space_entries', batchId),
  hubSyncTick: () => call('hub_sync_tick'),
  hubJoin: (
    serverUrl: string,
    inviteCode: string,
    name?: string | null,
    reviewer?: string | null,
  ) => call('hub_join', serverUrl, inviteCode, name || '', reviewer || ''),
  hubLogin: (
    serverUrl: string,
    name: string,
    code: string,
    autoReceive?: boolean,
  ) => call('hub_login', serverUrl, name, code, !!autoReceive),
  hubSetAutoReceiveBatches: (enabled?: boolean) =>
    call('hub_set_auto_receive_batches', !!enabled),
  hubInitializeMembers: (
    apply?: boolean,
    choices?: Record<string, string> | ApiRecord | null,
  ) => call('hub_initialize_members', !!apply, choices || {}),
  hubPreviewRosterSync: () => call('hub_preview_roster_sync'),
  hubApplyRosterSync: (
    choices?: Record<string, string> | ApiRecord | null,
    previewId?: string | null,
  ) => call('hub_apply_roster_sync', choices || {}, previewId || ''),
  hubMemberLinks: () => call('hub_member_links'),
  hubResetMemberCode: (userId: string) =>
    call('hub_reset_member_code', userId),
  hubExportMemberAccounts: () => call('hub_export_member_accounts'),
  hubUpdateBatchReimbursement: (
    batchId: string,
    stage: ReimbursementStage | string,
    stageDate: string | null = '',
    note: string | null = '',
    expectedRevision: number | null = null,
    alsoArchive = false,
    unarchiveIfNeeded = false,
  ) =>
    call(
      'hub_update_batch_reimbursement',
      batchId,
      stage,
      stageDate || '',
      note || '',
      expectedRevision ?? null,
      !!alsoArchive,
      !!unarchiveIfNeeded,
    ),
  hubBatchReimbursementHistory: (batchId: string) =>
    call('hub_batch_reimbursement_history', batchId),
  hubConnectToken: (serverUrl: string, token: string) =>
    call('hub_connect_token', serverUrl, token),
  hubRefreshMe: () => call('hub_refresh_me'),
  hubDisconnect: () => call('hub_disconnect'),
  hubListSpaces: (includeArchived?: boolean) =>
    call('hub_list_spaces', !!includeArchived),
  hubListSpaceEntries: (spaceId: string) =>
    call('hub_list_space_entries', spaceId),
  hubCreateSpace: (name: string, description?: string | null) =>
    call('hub_create_space', name, description || ''),
  hubUpdateSpace: (
    spaceId: string,
    fields?: Partial<HubSpace> | ApiRecord | null,
  ) => call('hub_update_space', spaceId, fields || {}),
  hubListInvites: () => call('hub_list_invites'),
  hubCreateInvite: (
    role?: string | null,
    maxUses?: number | null,
    expiresDays?: number | null,
    note?: string | null,
  ) =>
    call(
      'hub_create_invite',
      role || 'member',
      maxUses || 20,
      expiresDays || 30,
      note || '',
    ),
  hubRevokeInvite: (code: string) => call('hub_revoke_invite', code),
  hubListUsers: () => call('hub_list_users'),
  hubUpdateUser: (
    userId: string,
    fields?: Partial<HubUser> | ApiRecord | null,
  ) => call('hub_update_user', userId, fields || {}),
  hubDeleteUser: (userId: string) => call('hub_delete_user', userId),
  hubPreparePush: (spaceId: string, entryIds?: string[] | null) =>
    call('hub_prepare_push', spaceId, entryIds || []),
  hubPushEntries: (
    spaceId: string,
    entryIds?: string[] | null,
    spaceName?: string | null,
    planId?: string | null,
  ) =>
    call(
      'hub_push_entries',
      spaceId,
      entryIds || [],
      spaceName || '',
      planId || '',
    ),
  hubPreviewPull: (spaceId: string, schemeId?: string | null) =>
    call('hub_preview_pull', spaceId, schemeId || null),
  hubApplyPull: (
    spaceId: string,
    profileId?: string | null,
    options?: Partial<BindleImportOptions> | ApiRecord | null,
  ) => call('hub_apply_pull', spaceId, profileId || '', options || null),
  hubReviewEntry: (
    entryId: string,
    reviewState: HubReviewState | string,
    reviewNote?: string | null,
    pushLocal?: boolean,
    submissionId?: string | null,
  ) =>
    call(
      'hub_review_entry',
      entryId,
      reviewState,
      reviewNote || '',
      pushLocal !== false,
      submissionId || '',
    ),
  hubWithdrawEntry: (entryId: string) => call('hub_withdraw_entry', entryId),
};
