/* 与 Python 后端的通信封装。所有后端方法通过 window.pywebview.api 暴露，
   统一返回 {ok, data|error}。这里做等待桥就绪 + 解包 + 报错。 */

import type { PywebviewBridgeMethods, PywebviewBridgeResponse } from './bridge';
import type {
  ApiRecord,
  Diagnostic,
  ApiError,
  ProfileOptionalFields,
  ProfileFieldsInput,
  ReimbursementStage,
  AttachmentType,
  EntryItemInput,
  AttachmentUpdateFields,
  AddAttachmentOptions,
} from './api/common';
import type {
  ExtensionScope,
  AdapterInstallOptions,
  SchemeUpdateChanges,
  AdapterExportOptions,
  RebindMappings,
} from './api/adapters';
import type { EntryFilters, CreateEntryArgs } from './api/entries';
import type { PayeeInfo, BatchUpdateFields } from './api/batches';
import type { PaymentAiSettingsValues } from './api/payment';
import type { VerificationPreferences, UpdateChannel } from './api/settings';
import type { VerificationSaveOption, VerificationStatusOptions, OcrRecognitionOptions } from './api/recognition';
import type { BindleExportOptions, BindleImportOptions } from './api/bindle';
import type { DroppedFileMetaInput, DroppedFileUploadInput, BatchCreateGroupInput, QrFetchOptions } from './api/imports';
import type { HubReviewState, HubSpace, HubUser } from './api/hub';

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
