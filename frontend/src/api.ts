/* 与 Python 后端的通信封装。所有后端方法通过 window.pywebview.api 暴露，
   统一返回 {ok, data|error}。这里做等待桥就绪 + 解包 + 报错。 */

import type { PywebviewBridgeResponse } from './bridge';

export type ApiRecord = Record<string, any>;

export interface Diagnostic {
  code?: string;
  stage?: string;
  severity?: string;
  level?: string;
  target?: string;
  message?: string;
  group_id?: string;
  sources?: ApiRecord[];
  [key: string]: any;
}

export interface ApiError extends Error {
  diagnostics: Diagnostic[];
  code?: string;
  stage?: string;
  open_url?: string;
  detail?: any;
  payload?: any;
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
  inspection?: ApiRecord | null;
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
  [key: string]: any;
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
  extensions?: string[];
  min_count?: number;
  max_count?: number | null;
  reclassifiable?: boolean;
  required?: boolean;
  [key: string]: any;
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
  inspection: ApiRecord | null;
  batches: EntryBatchSummary[];
  adapter_sources: ApiRecord[];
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
  extension_values?: ApiRecord;
  historical_extension_values?: ApiRecord[];
  title_profile?: ApiRecord | null;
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
    definition: ApiRecord | null;
  };
  extension_history?: ApiRecord[];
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
  [key: string]: any;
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
  [key: string]: any;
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
  [key: string]: any;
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
  output_settings: ApiRecord;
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

async function call<T = any>(method: string, ...args: any[]): Promise<T> {
  await waitReady();
  const fn = window.pywebview?.api?.[method];
  if (!fn) throw new Error(`后端方法不存在：${method}`);
  const res = (await fn(...args)) as PywebviewBridgeResponse<T> | T;
  if (res && typeof res === 'object' && 'ok' in res && res.ok === false) {
    const error = new Error(res.error || '未知错误') as ApiError;
    error.diagnostics = (res.diagnostics as Diagnostic[] | undefined) || [];
    error.code = res.code;
    // 二维码取票的失败带有出错阶段和可交给浏览器的取票链接；其他调用没有这些字段，保持 undefined。
    if (res.stage !== undefined) error.stage = res.stage;
    if (res.open_url !== undefined) error.open_url = res.open_url;
    if (res.detail !== undefined) error.detail = res.detail;
    if (res.payload !== undefined) error.payload = res.payload;
    throw error;
  }
  return (res && typeof res === 'object' && 'data' in res ? res.data : res) as T;
}

export const Api = {
  ready: waitReady,
  railwayFilterOptions: (filters: ApiRecord = {}) => call<any>('railway_filter_options', filters),
  scopeFilterOptions: (filters: ApiRecord = {}) => call<any>('scope_filter_options', filters),
  listSchemes: (includeDisabled = false) => call<any[]>('list_schemes', includeDisabled),
  schemeDetails: (id: string | null = null) => call<any>('scheme_details', id),
  schemeRevisionHistory: (id: string) => call<any[]>('scheme_revision_history', id),
  adapterSetupState: () => call<any>('adapter_setup_state'),
  completeAdapterSetup: (id: string | null = null, preferences: ApiRecord | null = null) =>
    call<any>('complete_adapter_setup', id, preferences),
  inspectAdapter: (path: string, operation: string | null = null) =>
    call<any>('inspect_adapter', path, operation),
  chooseAdapterFile: (operation: string | null = null) =>
    call<any>('choose_adapter_file', operation),
  installAdapter: (id: string, options?: ApiRecord | null, operation: string | null = null) =>
    call<any>('install_adapter', id, options || {}, operation),
  adapterOperationStatus: (id: string) => call<any>('adapter_operation_status', id),
  cancelAdapterOperation: (id: string) => call<any>('cancel_adapter_operation', id),
  setDefaultScheme: (id: string) => call<any>('set_default_scheme', id),
  bitfsaeSchemeRecoveryStatus: () => call<any>('bitfsae_scheme_recovery_status'),
  restoreDefaultBitfsaeScheme: () => call<any>('restore_default_bitfsae_scheme'),
  dismissBitfsaeSchemeRecovery: (permanent = false) =>
    call<any>('dismiss_bitfsae_scheme_recovery', !!permanent),
  copyScheme: (id: string, name: string) => call<any>('copy_scheme', id, name),
  disableScheme: (id: string) => call<any>('disable_scheme', id),
  enableScheme: (id: string) => call<any>('enable_scheme', id),
  updateScheme: (id: string, revision: string, changes?: ApiRecord | null) =>
    call<any>('update_scheme', id, revision, changes || {}),
  rollbackScheme: (id: string, revision: string, expected: string | null = null) =>
    call<any>('rollback_scheme', id, revision, expected),
  exportAdapter: (id: string, options?: ApiRecord | null) =>
    call<any>('export_adapter', id, options || {}),
  getFormDescription: (
    scope: string,
    id: string,
    scheme: string | null = null,
    revision: string | null = null,
  ) => call<any>('get_form_description', scope, id, scheme, revision),
  previewFormDescription: (
    scope: string,
    id: string,
    values: ApiRecord,
    scheme: string | null = null,
    revision: string | null = null,
  ) => call<any>('preview_form_description', scope, id, values, scheme, revision),
  updateBatchOutputSettings: (id: string, values: ApiRecord, updatedAt: string | null = null) =>
    call<Batch>('update_batch_output_settings', id, values, updatedAt),
  saveExtensionValues: (
    scope: string,
    id: string,
    values: ApiRecord,
    scheme: string | null = null,
    version: number | string | null = null,
    revision: string | null = null,
  ) => call<any>('save_extension_values', scope, id, values, scheme, version, revision),
  batchSaveExtensionValues: (ids: string[], field: string, value: any) =>
    call<any>('batch_save_extension_values', ids, field, value),
  listPayees: () => call<PayeeInfo[]>('list_payees'),
  savePayee: (id: string | null, values?: ApiRecord | null) =>
    call<any>('save_payee', id, values),
  deletePayee: (id: string) => call<any>('delete_payee', id),
  setPayeeMapping: (scheme: string, profile: string, payee: string | null) =>
    call<any>('set_payee_mapping', scheme, profile, payee),
  setSchemePayee: (scheme: string, payee: string | null) =>
    call<any>('set_scheme_payee', scheme, payee),
  setBatchPayee: (batch: string, scheme: string, payee: string | null) =>
    call<any>('set_batch_payee', batch, scheme, payee),
  previewRebind: (
    ids: string[],
    scheme: string,
    revision: string | null = null,
    mappings: ApiRecord | null = null,
  ) => call<any>('preview_rebind', ids, scheme, revision, mappings),
  applyRebind: (id: string, operation: string | null = null) =>
    call<any>('apply_rebind', id, operation),
  previewExport: (ids: string[], outputs?: string[] | null, options?: ApiRecord | null) =>
    call<any>('preview_export', ids, outputs, options || {}),
  runExport: (id: string, dir: string | null = null) => call<any>('run_export', id, dir),
  cancelExport: (id: string) => call<any>('cancel_export', id),
  listExportJobs: () => call<any[]>('list_export_jobs'),
  getExportJob: (id: string) => call<any>('get_export_job', id),
  getExportProgress: (id: string) => call<any>('get_export_progress', id),
  regenerateExport: (id: string) => call<any>('regenerate_export', id),
  reclassifyAttachment: (id: string, role: string, paymentAiJobId: string | null = null) =>
    call<EntryAttachment>('reclassify_attachment', id, role, '', paymentAiJobId),

  paymentAiSettings: () => call<any>('payment_ai_settings'),
  paymentAiBalance: () => call<any>('payment_ai_balance'),
  savePaymentAiSettings: (values: ApiRecord, key: string | null = null, clear = false) =>
    call<any>('save_payment_ai_settings', values, key, clear),
  startPaymentAi: (paths: string[] | null = null, ids: string[] | null = null) =>
    call<any>('start_payment_ai', paths, ids),
  paymentAiProgress: (id: string) => call<any>('payment_ai_progress', id),
  cancelPaymentAi: (id: string) => call<any>('cancel_payment_ai', id),
  paymentAiResult: (id: string) => call<any>('payment_ai_result', id),
  applyPaymentAiTotal: (id: string) => call<any>('apply_payment_ai_total', id),
  listProfiles: () => call<Profile[]>('list_profiles'),
  createProfile: (
    name: string,
    reviewer: string,
    isDefault?: boolean,
    opt?: ProfileOptionalFields | null,
  ) => call<Profile>('create_profile', name, reviewer, isDefault, opt || {}),
  updateProfile: (id: string, fields?: ProfileFieldsInput | null) =>
    call<Profile>('update_profile', id, fields || {}),
  setDefaultProfile: (id: string) => call<any>('set_default_profile', id),
  deleteProfile: (id: string) => call<any>('delete_profile', id),
  appPreference: (key: string, defaultValue?: string | null) =>
    call<string>('app_preference', key, defaultValue || ''),
  setAppPreference: (key: string, value?: string | null) =>
    call<any>('set_app_preference', key, value || ''),
  materialRequirements: () => call<Record<string, boolean>>('material_requirements'),
  titleProfiles: () => call<any>('title_profiles'),
  takeLaunchFile: () => call<any>('take_launch_file'),
  invoiceVerificationPreferences: () => call<any>('invoice_verification_preferences'),
  setInvoiceVerificationPreferences: (options?: ApiRecord | null) =>
    call<any>('set_invoice_verification_preferences', options || {}),
  appInfo: () => call<any>('app_info'),
  settingsData: () => call<any>('settings_data'),
  startupUpdateState: () => call<any>('startup_update_state'),
  markFrontendReady: () => call<any>('mark_frontend_ready'),

  parseFiles: (xml?: string | null, pdf?: string | null, scheme: string | null = null) =>
    call<any>('parse_files', xml, pdf, scheme),
  reparseEntries: (ids?: string[] | null) => call<any>('reparse_entries', ids || []),
  invoiceRecognitionNotice: () => call<any>('invoice_recognition_notice'),
  dismissInvoiceRecognitionNotice: (version: string) =>
    call<any>('dismiss_invoice_recognition_notice', version),
  recognitionPreview: (ids?: string[] | null) => call<any>('recognition_preview', ids || []),
  rerecognizeMaterials: (ids?: string[] | null, kinds?: string[] | null, forceNewer?: boolean) =>
    call<any>('rerecognize_materials', ids || [], kinds || [], !!forceNewer),
  createEntry: (args: CreateEntryArgs) =>
    call<EntryDetail>(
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

  listEntries: (filters?: EntryFilters | null) => call<Entry[]>('list_entries', filters || {}),
  countArchivedMatches: (filters?: EntryFilters | null) =>
    call<any>('count_archived_matches', filters || {}),
  listTitles: () => call<string[]>('list_titles'),
  getEntry: (id: string) => call<EntryDetail>('get_entry', id),
  updateField: (id: string, field: string, value: string, pid?: string | null) =>
    call<EntryFields>('update_field', id, field, value, pid || ''),
  setRecognizedPaidAmount: (id: string, value: string) =>
    call<EntryFields>('set_recognized_paid_amount', id, value),
  correctLocked: (id: string, field: string, value: string, pid?: string | null) =>
    call<EntryDetail>('correct_locked_field', id, field, value, pid || ''),
  reviewCheckLines: (
    id: string,
    texts?: string[] | null,
    reviewed?: boolean,
    operatorProfileId?: string | null,
  ) => call<EntryDetail>('review_check_lines', id, texts || [], reviewed !== false, operatorProfileId || ''),
  reviewAllCheckLines: (ids?: string[] | null, operatorProfileId?: string | null) =>
    call<any>('review_all_check_lines', ids || [], operatorProfileId || ''),
  updateEntryProfile: (id: string, profileId: string, operatorProfileId?: string | null) =>
    call<EntryDetail>('update_entry_profile', id, profileId, operatorProfileId || ''),
  updateEntryProfiles: (
    ids: string[] | null | undefined,
    profileId: string,
    operatorProfileId?: string | null,
  ) => call<any>('update_entry_profiles', ids || [], profileId, operatorProfileId || ''),
  setMeta: (
    id: string,
    category?: string | { category?: string | null; tags?: string[] | null } | null,
    tags?: string[] | null,
  ) => call<EntryDetail>('set_meta', id, category, tags),
  deleteEntry: (id: string) => call<any>('delete_entry', id),
  deleteEntries: (ids: string[]) => call<any>('delete_entries', ids),

  addTag: (ids: string[], tag: string) => call<any>('add_tag', ids, tag),
  removeTag: (ids: string[], tag: string) => call<any>('remove_tag', ids, tag),
  listTags: () => call<string[]>('list_tags'),
  renameTag: (oldTag: string, newTag: string) => call<any>('rename_tag', oldTag, newTag),
  deleteTag: (tag: string) => call<any>('delete_tag', tag),

  listBatches: (includeArchived?: boolean) => call<BatchListResponse>('list_batches', !!includeArchived),
  getBatch: (id: string) => call<Batch>('get_batch', id),
  reorderBatches: (ids?: string[] | null) => call<BatchListResponse>('reorder_batches', ids || []),
  createBatch: (name: string, note?: string | null, entryIds?: string[] | null) =>
    call<Batch>('create_batch', name, note || '', entryIds || []),
  updateBatch: (id: string, fields?: BatchUpdateFields | null) =>
    call<Batch>('update_batch', id, fields || {}),
  archiveBatch: (id: string, archived?: boolean) => call<Batch>('archive_batch', id, archived !== false),
  updateBatchReimbursement: (
    id: string,
    stage: string,
    stageDate: string | null = '',
    note: string | null = '',
    alsoArchive = false,
    unarchiveIfNeeded = false,
  ) =>
    call<Batch>(
      'update_batch_reimbursement',
      id,
      stage,
      stageDate || '',
      note || '',
      !!alsoArchive,
      !!unarchiveIfNeeded,
    ),
  batchReimbursementHistory: (id: string) => call<any>('batch_reimbursement_history', id),
  deleteBatch: (id: string, deleteEntries?: boolean) =>
    call<any>('delete_batch', id, !!deleteEntries),
  addEntriesToBatch: (id: string, entryIds?: string[] | null) =>
    call<any>('add_entries_to_batch', id, entryIds || []),
  removeEntriesFromBatch: (id: string, entryIds?: string[] | null) =>
    call<any>('remove_entries_from_batch', id, entryIds || []),
  moveEntriesBetweenBatches: (sourceId: string, targetId: string, entryIds?: string[] | null) =>
    call<any>('move_entries_between_batches', sourceId, targetId, entryIds || []),
  setEntryBatch: (entryId: string, batchId?: string | null) =>
    call<any>('set_entry_batch', entryId, batchId || ''),
  setEntriesBatch: (entryIds?: string[] | null, batchId?: string | null) =>
    call<any>('set_entries_batch', entryIds || [], batchId || ''),
  setBatchEntryNote: (id: string, entryId: string, note?: string | null) =>
    call<any>('set_batch_entry_note', id, entryId, note || ''),
  batchesOfEntry: (entryId: string) => call<EntryBatchMembership[]>('batches_of_entry', entryId),

  addItem: (entryId: string, fields?: EntryItemInput | null) =>
    call<EntryItem>('add_item', entryId, fields || {}),
  updateItem: (itemId: number | string, fields?: EntryItemInput | null) =>
    call<EntryItem>('update_item', itemId, fields || {}),
  deleteItem: (itemId: number | string) => call<any>('delete_item', itemId),

  addAttachment: (
    id: string,
    path: string,
    type: AttachmentType | string,
    note?: string | null,
    options?: ApiRecord | null,
  ) => call<EntryAttachment>('add_attachment', id, path, type, note || '', options || null),
  deleteAttachment: (id: string) => call<any>('delete_attachment', id),
  setAttachmentNote: (id: string, note: string) => call<EntryAttachment>('set_attachment_note', id, note),
  updateAttachment: (id: string, fields?: ApiRecord | null) =>
    call<EntryAttachment>('update_attachment', id, fields || {}),
  openAttachment: (id: string) => call<any>('open_attachment', id),
  revealAttachment: (id: string) => call<any>('reveal_attachment', id),
  invoiceVerificationInfo: (id: string) => call<any>('invoice_verification_info', id),
  startInvoiceVerification: (
    id: string,
    fields?: ApiRecord | null,
    auto = false,
    save: boolean | string | ApiRecord | null = null,
  ) => call<any>('start_invoice_verification', id, fields || {}, auto, save),
  invoiceVerificationStatus: (sessionId: string, options: ApiRecord | null = null) =>
    call<any>('invoice_verification_status', sessionId, options),
  closeInvoiceVerification: (sessionId: string) =>
    call<any>('close_invoice_verification', sessionId),
  startInvoiceVerificationBatch: (ids: string[], concurrency = 2, replaceExisting = false) =>
    call<any>('start_invoice_verification_batch', ids, concurrency, replaceExisting),
  invoiceVerificationBatchStatus: (id: string) =>
    call<any>('invoice_verification_batch_status', id),
  cancelInvoiceVerificationBatch: (id: string) =>
    call<any>('cancel_invoice_verification_batch', id),

  printComponentStatus: () => call<any>('print_component_status'),
  ocrComponentStatus: () => call<any>('ocr_component_status'),
  saveOcrCredentials: (keyId: string, keySecret: string) =>
    call<any>('save_ocr_credentials', keyId, keySecret),
  clearOcrCredentials: () => call<any>('clear_ocr_credentials'),
  ocrPreview: (ids?: string[] | null) => call<any>('ocr_preview', ids || []),
  runOcrRecognition: (ids?: string[] | null, options?: ApiRecord | null) =>
    call<any>('run_ocr_recognition', ids || [], options || null),
  getOcrResult: (id: string) => call<any>('get_ocr_result', id),
  applyOcrField: (id: string, field: string) => call<any>('apply_ocr_field', id, field),
  applyOcrItems: (id: string) => call<any>('apply_ocr_items', id),
  updateChannel: () => call<any>('update_channel'),
  setUpdateChannel: (channel: string) => call<any>('set_update_channel', channel),
  checkUpdates: () => call<any>('check_updates'),
  cachedUpdateStatus: () => call<any>('cached_update_status'),
  autoCheckUpdates: () => call<any>('auto_check_updates'),
  coreUpdateStatus: () => call<any>('core_update_status'),
  startCoreUpdateDownload: () => call<any>('start_core_update_download'),
  installCoreUpdate: () => call<any>('install_core_update'),
  downloadCoreUpdate: () => call<any>('download_core_update'),
  openDownloadedCoreUpdate: () => call<any>('open_downloaded_core_update'),
  installPrintComponent: () => call<any>('install_print_component'),
  installOcrComponent: () => call<any>('install_ocr_component'),

  buildSummary: (ids: string[]) => call<any>('build_summary', ids),
  previewBindleTransfer: (ids: string[]) => call<any>('preview_bindle_transfer', ids),
  exportBindle: (ids: string[], name?: string | null, options: ApiRecord | null = null) =>
    call<any>('export_bindle', ids, name, options),
  exportOverviewExcel: (ids: string[], name?: string | null) =>
    call<any>('export_overview_excel', ids, name),
  exportAttachmentArchive: (ids: string[], name?: string | null) =>
    call<any>('export_attachment_archive', ids, name),
  inspectBindle: (path: string, scheme: string | null = null) =>
    call<any>('inspect_bindle', path, scheme),
  importBindle: (
    path: string,
    pid: string,
    allowTampered?: boolean,
    options?: ApiRecord | null,
  ) => call<any>('import_bindle', path, pid, !!allowTampered, options || null),

  pickFiles: (multiple?: boolean, fileTypes?: string[] | null) =>
    call<{ paths: string[] }>('pick_files', multiple !== false, fileTypes || null),
  pickFolder: () => call<{ path: string }>('pick_folder'),
  scanFolder: (folder: string) => call<any>('scan_folder', folder),
  scanFiles: (paths?: string[] | null) => call<any>('scan_files', paths || []),
  classifyMaterialFiles: (paths?: string[] | null) =>
    call<Array<ApiRecord & { path: string; type: string }>>('classify_material_files', paths || []),
  suggestMaterialBindings: (infos?: ApiRecord[] | null, candidateEntryIds?: string[] | null) =>
    call<any[]>('suggest_material_bindings', infos || [], candidateEntryIds || []),
  takeDroppedPaths: (files?: ApiRecord[] | null) =>
    call<{ paths: string[] | null }>('take_dropped_paths', files || []),
  saveDroppedFiles: (files?: ApiRecord[] | null) =>
    call<{ paths: string[] }>('save_dropped_files', files || []),
  cleanupDroppedFiles: (paths?: string[] | null) =>
    call<{ deleted: number }>('cleanup_dropped_files', paths || []),
  batchCreateEntries: (
    profileId: string,
    groups: ApiRecord[],
    title?: string | null,
    scheme: string | null = null,
    batch: string | null = null,
  ) => call<any>('batch_create_entries', profileId, groups, title || '', scheme, batch),
  dataRoot: () => call<any>('data_root_path'),
  chooseAndMigrateDataRoot: () => call<any>('choose_and_migrate_data_root'),
  resetDataRootToDefault: () => call<any>('reset_data_root_to_default'),
  storageMaintenanceStatus: () => call<any>('storage_maintenance_status'),
  cleanupAppCache: () => call<any>('cleanup_app_cache'),
  cleanupOldBackups: () => call<any>('cleanup_old_backups'),
  openPath: (path: string) => call<any>('open_path', path),
  openExternalUrl: (url: string) => call<any>('open_external_url', url),
  // 二维码取票：识别图片里的税务平台取票二维码并联网取回发票文件；preview_only 只识别、不联网。
  cancelInvoiceQr: (requestId: string) => call<any>('cancel_invoice_qr', requestId),
  fetchInvoiceByQr: (imagePath: string, options?: ApiRecord | null) =>
    call<any>('fetch_invoice_by_qr', imagePath, options || null),

  // 团队协同共享区（全部由用户显式触发，无后台自动联网）
  hubSettings: () => call<any>('hub_settings'),
  hubBatchLinks: () => call<any>('hub_batch_links'),
  hubLinkBatch: (batchId?: string | null, spaceId?: string | null, autoSync?: boolean) =>
    call<any>('hub_link_batch', batchId || '', spaceId || '', !!autoSync),
  hubUnlinkBatch: (batchId: string) => call<any>('hub_unlink_batch', batchId),
  hubSetBatchAutoSync: (batchId: string, enabled?: boolean) =>
    call<any>('hub_set_batch_auto_sync', batchId, !!enabled),
  hubSyncBatch: (batchId: string) => call<any>('hub_sync_batch', batchId),
  hubStopBatchSync: (batchId: string) => call<any>('hub_stop_batch_sync', batchId),
  hubBatchSyncReport: (batchId: string) => call<any>('hub_batch_sync_report', batchId),
  hubDetachOtherSpaceEntries: (batchId: string) =>
    call<any>('hub_detach_other_space_entries', batchId),
  hubSyncTick: () => call<any>('hub_sync_tick'),
  hubJoin: (
    serverUrl: string,
    inviteCode: string,
    name?: string | null,
    reviewer?: string | null,
  ) => call<any>('hub_join', serverUrl, inviteCode, name || '', reviewer || ''),
  hubLogin: (serverUrl: string, name: string, code: string, autoReceive?: boolean) =>
    call<any>('hub_login', serverUrl, name, code, !!autoReceive),
  hubSetAutoReceiveBatches: (enabled?: boolean) =>
    call<any>('hub_set_auto_receive_batches', !!enabled),
  hubInitializeMembers: (apply?: boolean, choices?: ApiRecord | null) =>
    call<any>('hub_initialize_members', !!apply, choices || {}),
  hubPreviewRosterSync: () => call<any>('hub_preview_roster_sync'),
  hubApplyRosterSync: (choices?: ApiRecord | null, previewId?: string | null) =>
    call<any>('hub_apply_roster_sync', choices || {}, previewId || ''),
  hubMemberLinks: () => call<any>('hub_member_links'),
  hubResetMemberCode: (userId: string) => call<any>('hub_reset_member_code', userId),
  hubExportMemberAccounts: () => call<any>('hub_export_member_accounts'),
  hubUpdateBatchReimbursement: (
    batchId: string,
    stage: string,
    stageDate: string | null = '',
    note: string | null = '',
    expectedRevision: number | null = null,
    alsoArchive = false,
    unarchiveIfNeeded = false,
  ) =>
    call<any>(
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
    call<any>('hub_batch_reimbursement_history', batchId),
  hubConnectToken: (serverUrl: string, token: string) =>
    call<any>('hub_connect_token', serverUrl, token),
  hubRefreshMe: () => call<any>('hub_refresh_me'),
  hubDisconnect: () => call<any>('hub_disconnect'),
  hubListSpaces: (includeArchived?: boolean) => call<any>('hub_list_spaces', !!includeArchived),
  hubListSpaceEntries: (spaceId: string) => call<any>('hub_list_space_entries', spaceId),
  hubCreateSpace: (name: string, description?: string | null) =>
    call<any>('hub_create_space', name, description || ''),
  hubUpdateSpace: (spaceId: string, fields?: ApiRecord | null) =>
    call<any>('hub_update_space', spaceId, fields || {}),
  hubListInvites: () => call<any>('hub_list_invites'),
  hubCreateInvite: (
    role?: string | null,
    maxUses?: number | null,
    expiresDays?: number | null,
    note?: string | null,
  ) => call<any>('hub_create_invite', role || 'member', maxUses || 20, expiresDays || 30, note || ''),
  hubRevokeInvite: (code: string) => call<any>('hub_revoke_invite', code),
  hubListUsers: () => call<any>('hub_list_users'),
  hubUpdateUser: (userId: string, fields?: ApiRecord | null) =>
    call<any>('hub_update_user', userId, fields || {}),
  hubDeleteUser: (userId: string) => call<any>('hub_delete_user', userId),
  hubPreparePush: (spaceId: string, entryIds?: string[] | null) =>
    call<any>('hub_prepare_push', spaceId, entryIds || []),
  hubPushEntries: (
    spaceId: string,
    entryIds?: string[] | null,
    spaceName?: string | null,
    planId?: string | null,
  ) => call<any>('hub_push_entries', spaceId, entryIds || [], spaceName || '', planId || ''),
  hubPreviewPull: (spaceId: string, schemeId?: string | null) =>
    call<any>('hub_preview_pull', spaceId, schemeId || null),
  hubApplyPull: (spaceId: string, profileId?: string | null, options?: ApiRecord | null) =>
    call<any>('hub_apply_pull', spaceId, profileId || '', options || null),
  hubReviewEntry: (
    entryId: string,
    reviewState: string,
    reviewNote?: string | null,
    pushLocal?: boolean,
    submissionId?: string | null,
  ) =>
    call<any>(
      'hub_review_entry',
      entryId,
      reviewState,
      reviewNote || '',
      pushLocal !== false,
      submissionId || '',
    ),
  hubWithdrawEntry: (entryId: string) => call<any>('hub_withdraw_entry', entryId),
};
