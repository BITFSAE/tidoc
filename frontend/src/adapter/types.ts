export type { ModalApi } from '../workspace/modal';
export interface ModalOptions {
  title: string;
  subhead?: string;
  titleChip?: { cls: string; text: string };
  headerActions?: HTMLElement[];
  body: HTMLElement | string;
  footer?: HTMLElement[];
  wide?: boolean;
  compact?: boolean;
  onClose?: () => void;
  key?: string;
  guard?: () => boolean | Promise<boolean>;
  transient?: boolean;
  replace?: HTMLElement;
}

export interface ConfirmDialogOptions {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

export interface TaskProgressHandle {
  update(next: string): void;
  fraction(done: number, total: number): void;
  cancelable(onCancel: (() => void) | null): void;
  close(): void;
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

export interface SchemaDiagnostic {
  code?: string;
  severity?: string;
  message?: string;
  target?: string;
  field?: string;
  entry_id?: string;
  group_id?: string;
  sources?: SchemaDiagnostic[];
}

export interface SchemaDescription {
  fields?: SchemaField[];
  values?: Record<string, unknown>;
  history_values?: Array<{ label?: string; field_id?: string; value: unknown }>;
  scheme_id?: string;
  revision_id?: string;
  version?: number;
  package_id?: string;
}

export interface SchemaErrorLike {
  message?: string;
  diagnostics?: SchemaDiagnostic[];
}

export interface SchemaFormInstance {
  root: HTMLDivElement;
  description: SchemaDescription;
  values(): Record<string, unknown>;
  refreshVisibility(next: SchemaDescription): void;
  errors(error: SchemaErrorLike | unknown): void;
}

export interface TitleProfile {
  id?: string;
  name: string;
  short_name?: string;
  tax_id?: string;
  color?: string;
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
}

export interface SetupState {
  needs_legacy_preferences?: boolean;
  legacy_preference_keys?: string[];
  default_scheme_id?: string | null;
  needs_selection?: boolean;
}

export interface BitfsaeRecoveryState {
  should_prompt?: boolean;
  is_default_bitfsae?: boolean;
  is_legacy_default?: boolean;
  current_scheme_name?: string;
  target_scheme_name?: string;
  active_entry_count?: number;
  active_batch_count?: number;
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
  manifest?: SchemeManifest;
  diagnostics?: SchemaDiagnostic[];
  changes?: Record<string, AdapterChangeItem[]>;
  conflicts?: Record<string, AdapterConflictItem[]>;
}

export interface OperationState {
  message?: string;
  completed?: number;
  total?: number;
}

export interface PayeeRecord {
  id: string;
  name?: string;
  personnel_id?: string;
  contact?: string;
  account_type?: string;
  bank_name?: string;
  account_number?: string;
}

export interface ProfileRecord {
  id: string;
  name: string;
  reviewer?: string;
}

export interface RevisionRecord {
  revision_id: string;
  created_at: string;
}

export interface AttachmentRecord {
  id: string;
  type: string;
  role_id?: string;
  role_definition_revision_id?: string | null;
  original_name?: string;
  stored_path?: string;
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

export interface EntryRecord {
  id: string;
  invoice_no?: string;
  invoice_type?: string;
  scheme_id?: string | null;
  scheme_revision_id?: string | null;
  material_roles?: MaterialRole[];
  role_counts?: Record<string, number>;
  attachments?: AttachmentRecord[];
  diagnostics?: SchemaDiagnostic[];
  batches?: Array<{ id: string; name: string }>;
  adapter?: {
    scheme_name?: string;
    revision_id?: string;
    definition?: SchemeDefinition | Record<string, unknown> | null;
  };
  adapter_sources?: EntryAdapterSource[];
  extension_history?: Array<EntryExtensionHistoryItem | Record<string, unknown>>;
}

export interface BatchRecord {
  id: string;
  name: string;
  entry_ids?: string[];
  default_scheme_id?: string;
  default_revision_id?: string;
  payee_mappings?: Record<string, { id?: string }>;
  output_settings?: Record<string, unknown>;
  updated_at?: string;
}

export interface RebindPlanEntry {
  entry_id: string;
  old_status: string;
  status: string;
}

export interface RebindPlan {
  preview_id: string;
  ok: boolean;
  diagnostics?: SchemaDiagnostic[];
  entries?: RebindPlanEntry[];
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
  diagnostics?: SchemaDiagnostic[];
  groups?: ExportGroupInfo[];
}

export interface ExportRunResult {
  status: string;
  job_id?: string;
  id?: string;
  diagnostics?: SchemaDiagnostic[];
}

export interface PrintComponentStatus {
  available?: boolean;
  ipc_versions?: number[];
  renderers?: string[];
  pdf_features?: string[];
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
  diagnostics?: SchemaDiagnostic[];
  snapshot?: {
    entry_ids?: string[];
    groups?: ExportGroupInfo[];
    files?: Array<{ context?: { entries?: EntryRecord[] } }>;
  };
}

export interface GroupedDiagnosticItem extends SchemaDiagnostic {
  level: 'blocked' | 'warning' | 'info';
  sources: SchemaDiagnostic[];
}

export interface OutputItemSpec {
  output: OutputDefinition;
  binding: string;
  definition: SchemeDefinition | null;
  checked?: boolean;
  name?: string;
  label?: string;
  alternatives?: OutputItemSpec[];
}

export interface RememberedOutputs {
  ids: string[];
  base?: string;
}
