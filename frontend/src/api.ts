/* 与 Python 后端的通信封装。所有后端方法通过 window.pywebview.api 暴露，
   统一返回 {ok, data|error}。这里做等待桥就绪 + 解包 + 报错，并从单一桥接签名表推导类型。 */

import type { PywebviewBridgeContracts, PywebviewBridgeResponse } from './bridge';
import type { ApiError, Diagnostic } from './api/common';
import type { CreateEntryArgs } from './api/entries';

export type * from './api/common';
export type * from './api/adapters';
export type * from './api/entries';
export type * from './api/batches';
export type * from './api/payment';
export type * from './api/settings';
export type * from './api/recognition';
export type * from './api/bindle';
export type * from './api/imports';
export type * from './api/hub';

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

type BridgeMethodName = keyof PywebviewBridgeContracts;
type BridgeArgs<K extends BridgeMethodName> = Parameters<
  PywebviewBridgeContracts[K]
>;
type BridgeArg<K extends BridgeMethodName, I extends number> = BridgeArgs<K>[I];
type RequiredBridgeArg<
  K extends BridgeMethodName,
  I extends number,
> = Exclude<BridgeArgs<K>[I], undefined>;
type BridgeResult<K extends BridgeMethodName> = ReturnType<
  PywebviewBridgeContracts[K]
>;
type BridgeCaller<K extends BridgeMethodName> = (
  ...args: BridgeArgs<K>
) => Promise<BridgeResult<K>>;
type NullableOptionalArgs<T extends readonly unknown[]> = {
  [I in keyof T]: undefined extends T[I] ? T[I] | null : T[I];
};
type NullableBridgeCaller<K extends BridgeMethodName> = (
  ...args: NullableOptionalArgs<BridgeArgs<K>>
) => Promise<BridgeResult<K>>;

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

function bridge<K extends BridgeMethodName>(method: K): BridgeCaller<K> {
  return (...args) => call(method, ...args);
}

function bridgeWith<K extends BridgeMethodName>(
  method: K,
  factory: (invoke: BridgeCaller<K>) => BridgeCaller<NoInfer<K>>,
): BridgeCaller<K> {
  return factory((...args) => call(method, ...args));
}

function bridgeNullable<K extends BridgeMethodName>(
  method: K,
  factory: (invoke: BridgeCaller<K>) => NullableBridgeCaller<NoInfer<K>>,
): NullableBridgeCaller<K> {
  return factory((...args) => call(method, ...args));
}

function bridgeAdapt<
  K extends BridgeMethodName,
  TArgs extends readonly unknown[],
>(
  method: K,
  factory: (
    invoke: BridgeCaller<K>,
  ) => (...args: TArgs) => Promise<BridgeResult<K>>,
): (...args: TArgs) => Promise<BridgeResult<K>> {
  return factory((...args) => call(method, ...args));
}

export const Api = {
  ready: waitReady,
  railwayFilterOptions: bridgeWith(
    'railway_filter_options',
    (invoke) => (filters = {}) => invoke(filters),
  ),
  scopeFilterOptions: bridgeWith(
    'scope_filter_options',
    (invoke) => (filters = {}) => invoke(filters),
  ),
  listSchemes: bridgeWith(
    'list_schemes',
    (invoke) => (includeDisabled = false) => invoke(includeDisabled),
  ),
  schemeDetails: bridgeWith(
    'scheme_details',
    (invoke) => (id = null) => invoke(id),
  ),
  schemeRevisionHistory: bridge('scheme_revision_history'),
  adapterSetupState: bridge('adapter_setup_state'),
  completeAdapterSetup: bridgeWith(
    'complete_adapter_setup',
    (invoke) => (id = null, preferences = null) => invoke(id, preferences),
  ),
  inspectAdapter: bridgeWith(
    'inspect_adapter',
    (invoke) => (path, operation = null) => invoke(path, operation),
  ),
  chooseAdapterFile: bridgeWith(
    'choose_adapter_file',
    (invoke) => (operation = null) => invoke(operation),
  ),
  installAdapter: bridgeWith(
    'install_adapter',
    (invoke) => (id, options, operation = null) =>
      invoke(id, options || {}, operation),
  ),
  adapterOperationStatus: bridge('adapter_operation_status'),
  cancelAdapterOperation: bridge('cancel_adapter_operation'),
  setDefaultScheme: bridge('set_default_scheme'),
  bitfsaeSchemeRecoveryStatus: bridge('bitfsae_scheme_recovery_status'),
  restoreDefaultBitfsaeScheme: bridge('restore_default_bitfsae_scheme'),
  dismissBitfsaeSchemeRecovery: bridgeWith(
    'dismiss_bitfsae_scheme_recovery',
    (invoke) => (permanent = false) => invoke(!!permanent),
  ),
  copyScheme: bridge('copy_scheme'),
  disableScheme: bridge('disable_scheme'),
  enableScheme: bridge('enable_scheme'),
  updateScheme: bridgeWith(
    'update_scheme',
    (invoke) => (id, revision, changes) => invoke(id, revision, changes || {}),
  ),
  rollbackScheme: bridgeWith(
    'rollback_scheme',
    (invoke) => (id, revision, expected = null) =>
      invoke(id, revision, expected),
  ),
  exportAdapter: bridgeWith(
    'export_adapter',
    (invoke) => (id, options) => invoke(id, options || {}),
  ),
  getFormDescription: bridgeWith(
    'get_form_description',
    (invoke) => (scope, id, scheme = null, revision = null) =>
      invoke(scope, id, scheme, revision),
  ),
  previewFormDescription: bridgeWith(
    'preview_form_description',
    (invoke) => (scope, id, values, scheme = null, revision = null) =>
      invoke(scope, id, values, scheme, revision),
  ),
  updateBatchOutputSettings: bridgeWith(
    'update_batch_output_settings',
    (invoke) => (id, values, updatedAt = null) =>
      invoke(id, values, updatedAt),
  ),
  saveExtensionValues: bridgeWith(
    'save_extension_values',
    (invoke) =>
      (scope, id, values, scheme = null, version = null, revision = null) =>
        invoke(scope, id, values, scheme, version, revision),
  ),
  batchSaveExtensionValues: bridge('batch_save_extension_values'),
  listPayees: bridge('list_payees'),
  savePayee: bridgeAdapt(
    'save_payee',
    (invoke) =>
      (
        id: RequiredBridgeArg<'save_payee', 0>,
        values?: BridgeArg<'save_payee', 1>,
      ) => invoke(id, values),
  ),
  deletePayee: bridge('delete_payee'),
  setPayeeMapping: bridge('set_payee_mapping'),
  setSchemePayee: bridge('set_scheme_payee'),
  setBatchPayee: bridge('set_batch_payee'),
  previewRebind: bridgeWith(
    'preview_rebind',
    (invoke) => (ids, scheme, revision = null, mappings = null) =>
      invoke(ids, scheme, revision, mappings),
  ),
  applyRebind: bridgeWith(
    'apply_rebind',
    (invoke) => (id, operation = null) => invoke(id, operation),
  ),
  previewExport: bridgeWith(
    'preview_export',
    (invoke) => (ids, outputs, options) => invoke(ids, outputs, options || {}),
  ),
  runExport: bridgeWith(
    'run_export',
    (invoke) => (id, dir = null) => invoke(id, dir),
  ),
  cancelExport: bridge('cancel_export'),
  listExportJobs: bridge('list_export_jobs'),
  getExportJob: bridge('get_export_job'),
  getExportProgress: bridge('get_export_progress'),
  regenerateExport: bridge('regenerate_export'),
  reclassifyAttachment: bridgeAdapt(
    'reclassify_attachment',
    (invoke) =>
      (
        id: BridgeArg<'reclassify_attachment', 0>,
        role: BridgeArg<'reclassify_attachment', 1>,
        paymentAiJobId: BridgeArg<'reclassify_attachment', 3> = null,
      ) => invoke(id, role, '', paymentAiJobId),
  ),

  paymentAiSettings: bridge('payment_ai_settings'),
  paymentAiBalance: bridge('payment_ai_balance'),
  savePaymentAiSettings: bridgeAdapt(
    'save_payment_ai_settings',
    (invoke) =>
      (
        values: NonNullable<BridgeArg<'save_payment_ai_settings', 0>>,
        key: BridgeArg<'save_payment_ai_settings', 1> = null,
        clear: NonNullable<BridgeArg<'save_payment_ai_settings', 2>> = false,
      ) => invoke(values, key, clear),
  ),
  startPaymentAi: bridgeWith(
    'start_payment_ai',
    (invoke) => (paths = null, ids = null) => invoke(paths, ids),
  ),
  paymentAiProgress: bridge('payment_ai_progress'),
  cancelPaymentAi: bridge('cancel_payment_ai'),
  paymentAiResult: bridge('payment_ai_result'),
  applyPaymentAiTotal: bridge('apply_payment_ai_total'),
  listProfiles: bridge('list_profiles'),
  createProfile: bridgeWith(
    'create_profile',
    (invoke) => (name, reviewer, isDefault, opt) =>
      invoke(name, reviewer, isDefault, opt || {}),
  ),
  updateProfile: bridgeWith(
    'update_profile',
    (invoke) => (id, fields) => invoke(id, fields || {}),
  ),
  setDefaultProfile: bridge('set_default_profile'),
  deleteProfile: bridge('delete_profile'),
  appPreference: bridgeNullable(
    'app_preference',
    (invoke) => (key, defaultValue) => invoke(key, defaultValue || ''),
  ),
  setAppPreference: bridgeAdapt(
    'set_app_preference',
    (invoke) =>
      (
        key: BridgeArg<'set_app_preference', 0>,
        value?: BridgeArg<'set_app_preference', 1> | null,
      ) => invoke(key, value || ''),
  ),
  materialRequirements: bridge('material_requirements'),
  titleProfiles: bridge('title_profiles'),
  takeLaunchFile: bridge('take_launch_file'),
  invoiceVerificationPreferences: bridge('invoice_verification_preferences'),
  setInvoiceVerificationPreferences: bridgeWith(
    'set_invoice_verification_preferences',
    (invoke) => (options) => invoke(options || {}),
  ),
  appInfo: bridge('app_info'),
  settingsData: bridge('settings_data'),
  startupUpdateState: bridge('startup_update_state'),
  markFrontendReady: bridge('mark_frontend_ready'),

  parseFiles: bridgeWith(
    'parse_files',
    (invoke) => (xml, pdf, scheme = null) => invoke(xml, pdf, scheme),
  ),
  reparseEntries: bridgeAdapt(
    'reparse_entries',
    (invoke) => (ids?: BridgeArg<'reparse_entries', 0> | null) =>
      invoke(ids || []),
  ),
  invoiceRecognitionNotice: bridge('invoice_recognition_notice'),
  dismissInvoiceRecognitionNotice: bridge('dismiss_invoice_recognition_notice'),
  recognitionPreview: bridgeAdapt(
    'recognition_preview',
    (invoke) => (ids?: BridgeArg<'recognition_preview', 0> | null) =>
      invoke(ids || []),
  ),
  rerecognizeMaterials: bridgeAdapt(
    'rerecognize_materials',
    (invoke) =>
      (
        ids?: BridgeArg<'rerecognize_materials', 0> | null,
        kinds?: BridgeArg<'rerecognize_materials', 1>,
        forceNewer?: BridgeArg<'rerecognize_materials', 2>,
      ) => invoke(ids || [], kinds || [], !!forceNewer),
  ),
  createEntry: bridgeAdapt(
    'create_entry',
    (invoke) => (args: CreateEntryArgs) =>
      invoke(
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
  ),

  listEntries: bridgeWith(
    'list_entries',
    (invoke) => (filters) => invoke(filters || {}),
  ),
  countArchivedMatches: bridgeWith(
    'count_archived_matches',
    (invoke) => (filters) => invoke(filters || {}),
  ),
  listTitles: bridge('list_titles'),
  getEntry: bridge('get_entry'),
  updateField: bridgeNullable(
    'update_field',
    (invoke) => (id, field, value, pid) => invoke(id, field, value, pid || ''),
  ),
  setRecognizedPaidAmount: bridge('set_recognized_paid_amount'),
  correctLocked: bridgeNullable(
    'correct_locked_field',
    (invoke) => (id, field, value, pid) => invoke(id, field, value, pid || ''),
  ),
  reviewCheckLines: bridgeAdapt(
    'review_check_lines',
    (invoke) =>
      (
        id: BridgeArg<'review_check_lines', 0>,
        texts?: BridgeArg<'review_check_lines', 1> | null,
        reviewed?: BridgeArg<'review_check_lines', 2>,
        operatorProfileId?: BridgeArg<'review_check_lines', 3> | null,
      ) => invoke(id, texts || [], reviewed !== false, operatorProfileId || ''),
  ),
  reviewAllCheckLines: bridgeAdapt(
    'review_all_check_lines',
    (invoke) =>
      (
        ids?: BridgeArg<'review_all_check_lines', 0> | null,
        operatorProfileId?: BridgeArg<'review_all_check_lines', 1> | null,
      ) => invoke(ids || [], operatorProfileId || ''),
  ),
  updateEntryProfile: bridgeNullable(
    'update_entry_profile',
    (invoke) => (id, profileId, operatorProfileId) =>
      invoke(id, profileId, operatorProfileId || ''),
  ),
  updateEntryProfiles: bridgeAdapt(
    'update_entry_profiles',
    (invoke) =>
      (
        ids: BridgeArg<'update_entry_profiles', 0> | null | undefined,
        profileId: BridgeArg<'update_entry_profiles', 1>,
        operatorProfileId?: BridgeArg<'update_entry_profiles', 2> | null,
      ) => invoke(ids || [], profileId, operatorProfileId || ''),
  ),
  setMeta: bridge('set_meta'),
  deleteEntry: bridge('delete_entry'),
  deleteEntries: bridge('delete_entries'),

  addTag: bridge('add_tag'),
  removeTag: bridge('remove_tag'),
  listTags: bridge('list_tags'),
  renameTag: bridge('rename_tag'),
  deleteTag: bridge('delete_tag'),

  listBatches: bridgeWith(
    'list_batches',
    (invoke) => (includeArchived) => invoke(!!includeArchived),
  ),
  getBatch: bridge('get_batch'),
  reorderBatches: bridgeWith(
    'reorder_batches',
    (invoke) => (ids) => invoke(ids || []),
  ),
  createBatch: bridgeNullable(
    'create_batch',
    (invoke) => (name, note, entryIds) =>
      invoke(name, note || '', entryIds || []),
  ),
  updateBatch: bridgeWith(
    'update_batch',
    (invoke) => (id, fields) => invoke(id, fields || {}),
  ),
  archiveBatch: bridgeWith(
    'archive_batch',
    (invoke) => (id, archived) => invoke(id, archived !== false),
  ),
  updateBatchReimbursement: bridgeNullable(
    'update_batch_reimbursement',
    (invoke) =>
      (
        id,
        stage,
        stageDate = '',
        note = '',
        alsoArchive = false,
        unarchiveIfNeeded = false,
      ) =>
        invoke(
          id,
          stage,
          stageDate || '',
          note || '',
          !!alsoArchive,
          !!unarchiveIfNeeded,
        ),
  ),
  batchReimbursementHistory: bridge('batch_reimbursement_history'),
  deleteBatch: bridgeWith(
    'delete_batch',
    (invoke) => (id, deleteEntries) => invoke(id, !!deleteEntries),
  ),
  addEntriesToBatch: bridgeAdapt(
    'add_entries_to_batch',
    (invoke) =>
      (
        id: BridgeArg<'add_entries_to_batch', 0>,
        entryIds?: BridgeArg<'add_entries_to_batch', 1> | null,
      ) => invoke(id, entryIds || []),
  ),
  removeEntriesFromBatch: bridgeAdapt(
    'remove_entries_from_batch',
    (invoke) =>
      (
        id: BridgeArg<'remove_entries_from_batch', 0>,
        entryIds?: BridgeArg<'remove_entries_from_batch', 1> | null,
      ) => invoke(id, entryIds || []),
  ),
  moveEntriesBetweenBatches: bridgeAdapt(
    'move_entries_between_batches',
    (invoke) =>
      (
        sourceId: BridgeArg<'move_entries_between_batches', 0>,
        targetId: BridgeArg<'move_entries_between_batches', 1>,
        entryIds?: BridgeArg<'move_entries_between_batches', 2> | null,
      ) => invoke(sourceId, targetId, entryIds || []),
  ),
  setEntryBatch: bridgeNullable(
    'set_entry_batch',
    (invoke) => (entryId, batchId) => invoke(entryId, batchId || ''),
  ),
  setEntriesBatch: bridgeAdapt(
    'set_entries_batch',
    (invoke) =>
      (
        entryIds?: BridgeArg<'set_entries_batch', 0> | null,
        batchId?: BridgeArg<'set_entries_batch', 1> | null,
      ) => invoke(entryIds || [], batchId || ''),
  ),
  setBatchEntryNote: bridgeAdapt(
    'set_batch_entry_note',
    (invoke) =>
      (
        id: BridgeArg<'set_batch_entry_note', 0>,
        entryId: BridgeArg<'set_batch_entry_note', 1>,
        note?: BridgeArg<'set_batch_entry_note', 2> | null,
      ) => invoke(id, entryId, note || ''),
  ),
  batchesOfEntry: bridge('batches_of_entry'),

  addItem: bridgeWith(
    'add_item',
    (invoke) => (entryId, fields) => invoke(entryId, fields || {}),
  ),
  updateItem: bridgeWith(
    'update_item',
    (invoke) => (itemId, fields) => invoke(itemId, fields || {}),
  ),
  deleteItem: bridge('delete_item'),

  addAttachment: bridgeAdapt(
    'add_attachment',
    (invoke) =>
      (
        id: BridgeArg<'add_attachment', 0>,
        path: BridgeArg<'add_attachment', 1>,
        type: BridgeArg<'add_attachment', 2>,
        note?: BridgeArg<'add_attachment', 3> | null,
        options?: BridgeArg<'add_attachment', 4>,
      ) => invoke(id, path, type, note || '', options || null),
  ),
  deleteAttachment: bridge('delete_attachment'),
  setAttachmentNote: bridge('set_attachment_note'),
  updateAttachment: bridgeWith(
    'update_attachment',
    (invoke) => (id, fields) => invoke(id, fields || {}),
  ),
  openAttachment: bridge('open_attachment'),
  revealAttachment: bridge('reveal_attachment'),
  invoiceVerificationInfo: bridge('invoice_verification_info'),
  startInvoiceVerification: bridgeWith(
    'start_invoice_verification',
    (invoke) => (id, fields, auto = false, save = null) =>
      invoke(id, fields || {}, auto, save),
  ),
  invoiceVerificationStatus: bridgeWith(
    'invoice_verification_status',
    (invoke) => (sessionId, options = null) => invoke(sessionId, options),
  ),
  closeInvoiceVerification: bridge('close_invoice_verification'),
  startInvoiceVerificationBatch: bridgeAdapt(
    'start_invoice_verification_batch',
    (invoke) =>
      (
        ids: NonNullable<BridgeArg<'start_invoice_verification_batch', 0>>,
        concurrency: NonNullable<
          BridgeArg<'start_invoice_verification_batch', 1>
        > = 2,
        replaceExisting: NonNullable<
          BridgeArg<'start_invoice_verification_batch', 2>
        > = false,
      ) => invoke(ids, concurrency, replaceExisting),
  ),
  invoiceVerificationBatchStatus: bridge('invoice_verification_batch_status'),
  cancelInvoiceVerificationBatch: bridge('cancel_invoice_verification_batch'),

  printComponentStatus: bridge('print_component_status'),
  ocrComponentStatus: bridge('ocr_component_status'),
  saveOcrCredentials: bridge('save_ocr_credentials'),
  clearOcrCredentials: bridge('clear_ocr_credentials'),
  ocrPreview: bridgeAdapt(
    'ocr_preview',
    (invoke) => (ids?: BridgeArg<'ocr_preview', 0> | null) =>
      invoke(ids || []),
  ),
  runOcrRecognition: bridgeAdapt(
    'run_ocr_recognition',
    (invoke) =>
      (
        ids?: BridgeArg<'run_ocr_recognition', 0> | null,
        options?: BridgeArg<'run_ocr_recognition', 1>,
      ) => invoke(ids || [], options || null),
  ),
  getOcrResult: bridge('get_ocr_result'),
  applyOcrField: bridge('apply_ocr_field'),
  applyOcrItems: bridge('apply_ocr_items'),
  updateChannel: bridge('update_channel'),
  setUpdateChannel: bridge('set_update_channel'),
  checkUpdates: bridge('check_updates'),
  cachedUpdateStatus: bridge('cached_update_status'),
  autoCheckUpdates: bridge('auto_check_updates'),
  coreUpdateStatus: bridge('core_update_status'),
  startCoreUpdateDownload: bridge('start_core_update_download'),
  installCoreUpdate: bridge('install_core_update'),
  downloadCoreUpdate: bridge('download_core_update'),
  openDownloadedCoreUpdate: bridge('open_downloaded_core_update'),
  installPrintComponent: bridge('install_print_component'),
  installOcrComponent: bridge('install_ocr_component'),

  buildSummary: bridge('build_summary'),
  previewBindleTransfer: bridge('preview_bindle_transfer'),
  exportBindle: bridgeWith(
    'export_bindle',
    (invoke) => (ids, name, options = null) => invoke(ids, name, options),
  ),
  exportOverviewExcel: bridge('export_overview_excel'),
  exportAttachmentArchive: bridge('export_attachment_archive'),
  inspectBindle: bridgeWith(
    'inspect_bindle',
    (invoke) => (path, scheme = null) => invoke(path, scheme),
  ),
  importBindle: bridgeWith(
    'import_bindle',
    (invoke) => (path, pid, allowTampered, options) =>
      invoke(path, pid, !!allowTampered, options || null),
  ),

  pickFiles: bridgeWith(
    'pick_files',
    (invoke) => (multiple, fileTypes) =>
      invoke(multiple !== false, fileTypes || null),
  ),
  pickFolder: bridge('pick_folder'),
  scanFolder: bridge('scan_folder'),
  scanFiles: bridgeAdapt(
    'scan_files',
    (invoke) => (paths?: BridgeArg<'scan_files', 0> | null) =>
      invoke(paths || []),
  ),
  classifyMaterialFiles: bridgeAdapt(
    'classify_material_files',
    (invoke) => (paths?: BridgeArg<'classify_material_files', 0> | null) =>
      invoke(paths || []),
  ),
  suggestMaterialBindings: bridgeAdapt(
    'suggest_material_bindings',
    (invoke) =>
      (
        infos?: BridgeArg<'suggest_material_bindings', 0> | null,
        candidateEntryIds?: BridgeArg<'suggest_material_bindings', 1>,
      ) => invoke(infos || [], candidateEntryIds || []),
  ),
  takeDroppedPaths: bridgeAdapt(
    'take_dropped_paths',
    (invoke) => (files?: BridgeArg<'take_dropped_paths', 0> | null) =>
      invoke(files || []),
  ),
  saveDroppedFiles: bridgeAdapt(
    'save_dropped_files',
    (invoke) => (files?: BridgeArg<'save_dropped_files', 0> | null) =>
      invoke(files || []),
  ),
  cleanupDroppedFiles: bridgeAdapt(
    'cleanup_dropped_files',
    (invoke) => (paths?: BridgeArg<'cleanup_dropped_files', 0> | null) =>
      invoke(paths || []),
  ),
  batchCreateEntries: bridgeNullable(
    'batch_create_entries',
    (invoke) => (profileId, groups, title, scheme = null, batch = null) =>
      invoke(profileId, groups, title || '', scheme, batch),
  ),
  dataRoot: bridge('data_root_path'),
  chooseAndMigrateDataRoot: bridge('choose_and_migrate_data_root'),
  resetDataRootToDefault: bridge('reset_data_root_to_default'),
  storageMaintenanceStatus: bridge('storage_maintenance_status'),
  cleanupAppCache: bridge('cleanup_app_cache'),
  cleanupOldBackups: bridge('cleanup_old_backups'),
  openPath: bridge('open_path'),
  openExternalUrl: bridge('open_external_url'),
  // 二维码取票：识别图片里的税务平台取票二维码并联网取回发票文件；preview_only 只识别、不联网。
  cancelInvoiceQr: bridge('cancel_invoice_qr'),
  fetchInvoiceByQr: bridgeWith(
    'fetch_invoice_by_qr',
    (invoke) => (imagePath, options) => invoke(imagePath, options || null),
  ),

  // 团队协同共享区（全部由用户显式触发，无后台自动联网）
  hubSettings: bridge('hub_settings'),
  hubBatchLinks: bridge('hub_batch_links'),
  hubLinkBatch: bridgeNullable(
    'hub_link_batch',
    (invoke) => (batchId, spaceId, autoSync) =>
      invoke(batchId || '', spaceId || '', !!autoSync),
  ),
  hubUnlinkBatch: bridge('hub_unlink_batch'),
  hubSetBatchAutoSync: bridgeAdapt(
    'hub_set_batch_auto_sync',
    (invoke) =>
      (
        batchId: BridgeArg<'hub_set_batch_auto_sync', 0>,
        enabled?: BridgeArg<'hub_set_batch_auto_sync', 1>,
      ) => invoke(batchId, !!enabled),
  ),
  hubSyncBatch: bridge('hub_sync_batch'),
  hubStopBatchSync: bridge('hub_stop_batch_sync'),
  hubBatchSyncReport: bridge('hub_batch_sync_report'),
  hubDetachOtherSpaceEntries: bridge('hub_detach_other_space_entries'),
  hubSyncTick: bridge('hub_sync_tick'),
  hubJoin: bridgeNullable(
    'hub_join',
    (invoke) => (serverUrl, inviteCode, name, reviewer) =>
      invoke(serverUrl, inviteCode, name || '', reviewer || ''),
  ),
  hubLogin: bridgeWith(
    'hub_login',
    (invoke) => (serverUrl, name, code, autoReceive) =>
      invoke(serverUrl, name, code, !!autoReceive),
  ),
  hubSetAutoReceiveBatches: bridgeAdapt(
    'hub_set_auto_receive_batches',
    (invoke) => (enabled?: BridgeArg<'hub_set_auto_receive_batches', 0>) =>
      invoke(!!enabled),
  ),
  hubInitializeMembers: bridgeWith(
    'hub_initialize_members',
    (invoke) => (apply, choices) => invoke(!!apply, choices || {}),
  ),
  hubPreviewRosterSync: bridge('hub_preview_roster_sync'),
  hubApplyRosterSync: bridgeNullable(
    'hub_apply_roster_sync',
    (invoke) => (choices, previewId) => invoke(choices || {}, previewId || ''),
  ),
  hubMemberLinks: bridge('hub_member_links'),
  hubResetMemberCode: bridge('hub_reset_member_code'),
  hubExportMemberAccounts: bridge('hub_export_member_accounts'),
  hubUpdateBatchReimbursement: bridgeNullable(
    'hub_update_batch_reimbursement',
    (invoke) =>
      (
        batchId,
        stage,
        stageDate = '',
        note = '',
        expectedRevision = null,
        alsoArchive = false,
        unarchiveIfNeeded = false,
      ) =>
        invoke(
          batchId,
          stage,
          stageDate || '',
          note || '',
          expectedRevision ?? null,
          !!alsoArchive,
          !!unarchiveIfNeeded,
        ),
  ),
  hubBatchReimbursementHistory: bridge('hub_batch_reimbursement_history'),
  hubConnectToken: bridge('hub_connect_token'),
  hubRefreshMe: bridge('hub_refresh_me'),
  hubDisconnect: bridge('hub_disconnect'),
  hubListSpaces: bridgeWith(
    'hub_list_spaces',
    (invoke) => (includeArchived) => invoke(!!includeArchived),
  ),
  hubListSpaceEntries: bridge('hub_list_space_entries'),
  hubCreateSpace: bridgeNullable(
    'hub_create_space',
    (invoke) => (name, description) => invoke(name, description || ''),
  ),
  hubUpdateSpace: bridgeWith(
    'hub_update_space',
    (invoke) => (spaceId, fields) => invoke(spaceId, fields || {}),
  ),
  hubListInvites: bridge('hub_list_invites'),
  hubCreateInvite: bridgeNullable(
    'hub_create_invite',
    (invoke) => (role, maxUses, expiresDays, note) =>
      invoke(role || 'member', maxUses || 20, expiresDays || 30, note || ''),
  ),
  hubRevokeInvite: bridge('hub_revoke_invite'),
  hubListUsers: bridge('hub_list_users'),
  hubUpdateUser: bridgeWith(
    'hub_update_user',
    (invoke) => (userId, fields) => invoke(userId, fields || {}),
  ),
  hubDeleteUser: bridge('hub_delete_user'),
  hubPreparePush: bridgeAdapt(
    'hub_prepare_push',
    (invoke) =>
      (
        spaceId: BridgeArg<'hub_prepare_push', 0>,
        entryIds?: BridgeArg<'hub_prepare_push', 1> | null,
      ) => invoke(spaceId, entryIds || []),
  ),
  hubPushEntries: bridgeAdapt(
    'hub_push_entries',
    (invoke) =>
      (
        spaceId: BridgeArg<'hub_push_entries', 0>,
        entryIds?: BridgeArg<'hub_push_entries', 1> | null,
        spaceName?: BridgeArg<'hub_push_entries', 2> | null,
        planId?: BridgeArg<'hub_push_entries', 3> | null,
      ) => invoke(spaceId, entryIds || [], spaceName || '', planId || ''),
  ),
  hubPreviewPull: bridgeWith(
    'hub_preview_pull',
    (invoke) => (spaceId, schemeId) => invoke(spaceId, schemeId || null),
  ),
  hubApplyPull: bridgeNullable(
    'hub_apply_pull',
    (invoke) => (spaceId, profileId, options) =>
      invoke(spaceId, profileId || '', options || null),
  ),
  hubReviewEntry: bridgeNullable(
    'hub_review_entry',
    (invoke) =>
      (entryId, reviewState, reviewNote, pushLocal, submissionId) =>
        invoke(
          entryId,
          reviewState,
          reviewNote || '',
          pushLocal !== false,
          submissionId || '',
        ),
  ),
  hubWithdrawEntry: bridge('hub_withdraw_entry'),
};
