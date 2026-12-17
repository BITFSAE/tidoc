import type { Diagnostic, MaterialRole } from './common';
import type { EntryAdapterSnapshot } from './entries';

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

export interface AdapterExportResult {
  scheme_id: string;
  changed: boolean;
  requires_new_id: boolean;
  ok: boolean;
  preview: boolean;
  path: string | null;
  message?: string;
  package_id?: string;
  [key: string]: unknown;
}

export interface TitleProfilesResponse {
  profiles: Array<{ name: string; tax_id: string }>;
  titles: TitleProfile[];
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
