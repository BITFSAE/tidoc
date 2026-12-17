import type {
  AddAttachmentOptions,
  ApiRecord,
  AttachmentDeleteResult,
  AttachmentType,
  AttachmentUpdateFields,
  ChangedCountResult,
  EntryAttachment,
  EntryBatchMembership,
  EntryFields,
  EntryItem,
  EntryItemInput,
  Profile,
  ProfileFieldsInput,
  ProfileOptionalFields,
  ReimbursementStage,
} from './api/common';
import type {
  AdapterExportOptions,
  AdapterExportResult,
  AdapterInstallOptions,
  AdapterPreview,
  BitfsaeRecoveryState,
  ExportJobRecord,
  ExportPlan,
  ExportProgressState,
  ExportRunResult,
  ExtensionScope,
  OperationState,
  RebindMappings,
  RebindPlan,
  RebindResult,
  RestoreBitfsaeSchemeResult,
  RevisionRecord,
  SchemaDescription,
  SchemeRecord,
  SchemeUpdateChanges,
  SetupState,
  TitleProfilesResponse,
} from './api/adapters';
import type {
  Batch,
  BatchDeleteResult,
  BatchListResponse,
  BatchReimbursementHistoryResponse,
  BatchUpdateFields,
  PayeeInfo,
  RailwayFilterOptions,
  ScopeFilterOptions,
} from './api/batches';
import type {
  BindleExportOptions,
  BindleImportOptions,
  BindleImportResult,
  BindleInspection,
  BindleTransferPreview,
  ExportFileResult,
  SummaryResponse,
} from './api/bindle';
import type { Entry, EntryDetail, EntryFilters } from './api/entries';
import type {
  HubBatchLink,
  HubBatchLinkResult,
  HubBatchSyncReportResponse,
  HubConnectionResult,
  HubExportMemberAccountsResult,
  HubInitializeMembersResponse,
  HubInvite,
  HubLoginResult,
  HubMemberLinksResponse,
  HubPullPreview,
  HubPullResult,
  HubPushResult,
  HubRefreshMeResult,
  HubResetMemberCodeResult,
  HubReviewEntryResult,
  HubReviewState,
  HubRosterSyncPreview,
  HubRosterSyncResult,
  HubSettingsState,
  HubSpace,
  HubSpaceEntry,
  HubSyncTickResponse,
  HubUpdateUserResult,
  HubUser,
  HubUsersListResult,
  HubWithdrawEntryResult,
} from './api/hub';
import type {
  BatchCreateGroupInput,
  BatchCreateResponse,
  BatchScanResult,
  ClassifiedMaterialFile,
  DroppedFileMetaInput,
  DroppedFileUploadInput,
  MaterialBindingSuggestion,
  QrFetchOptions,
  QrFetchResponse,
} from './api/imports';
import type {
  PaymentAiBalanceResponse,
  PaymentAiConfig,
  PaymentAiJobState,
  PaymentAiResultView,
  PaymentAiSettingsValues,
} from './api/payment';
import type {
  ApplyOcrFieldResponse,
  ApplyOcrItemsResponse,
  ArchivedSearchMatches,
  InvoiceRecognitionNotice,
  OcrPreviewResponse,
  OcrRecognitionOptions,
  OcrRecognitionResponse,
  OcrResultView,
  ParseFilesResult,
  RecognitionPreviewResponse,
  ReparseEntriesResult,
  RerecognizeResponse,
  VerificationBatchJob,
  VerificationInfoResponse,
  VerificationSaveOption,
  VerificationSessionStart,
  VerificationStatusOptions,
  VerificationStatusResponse,
} from './api/recognition';
import type {
  AppInfo,
  AutoUpdateStatus,
  ComponentInstallResult,
  DataPaths,
  DataRootMigrationResult,
  DownloadCoreUpdateResult,
  OcrComponentStatus,
  PrintComponentStatus,
  SettingsData,
  StartupUpdateState,
  StorageMaintenanceStatus,
  UpdateChannel,
  UpdateChannelResponse,
  UpdateRuntime,
  UpdateStatus,
  VerificationPreferences,
} from './api/settings';

export interface PywebviewBridgeResponse<T = unknown> {
  ok?: boolean;
  data?: T;
  error?: string;
  diagnostics?: unknown[];
  code?: string;
  stage?: string;
  open_url?: string;
  detail?: unknown;
  payload?: unknown;
}

export type PywebviewApiMethod<
  TArgs extends readonly unknown[] = never[],
  TResult = unknown,
> = (...args: TArgs) => Promise<TResult>;

/**
 * Single source of truth for Python pywebview bridge signatures.
 * Each entry defines `(args) => DataResult` (without repeating Promise/Response wrappers).
 */
export interface PywebviewBridgeContracts {
  railway_filter_options: (filters?: EntryFilters | null) => RailwayFilterOptions;
  scope_filter_options: (filters?: EntryFilters | null) => ScopeFilterOptions;
  list_schemes: (includeDisabled?: boolean) => SchemeRecord[];
  scheme_details: (id?: string | null) => SchemeRecord;
  scheme_revision_history: (id: string) => RevisionRecord[];
  adapter_setup_state: () => SetupState;
  complete_adapter_setup: (
    id?: string | null,
    preferences?: Record<string, unknown> | null,
  ) => SetupState;
  inspect_adapter: (path: string, operation?: string | null) => AdapterPreview;
  choose_adapter_file: (operation?: string | null) => AdapterPreview | null;
  install_adapter: (
    id: string,
    options?: AdapterInstallOptions | ApiRecord | null,
    operation?: string | null,
  ) => SchemeRecord;
  adapter_operation_status: (id: string) => OperationState | null;
  cancel_adapter_operation: (id: string) => OperationState;
  set_default_scheme: (id: string) => SchemeRecord;
  bitfsae_scheme_recovery_status: () => BitfsaeRecoveryState;
  restore_default_bitfsae_scheme: () => RestoreBitfsaeSchemeResult;
  dismiss_bitfsae_scheme_recovery: (permanent?: boolean) => BitfsaeRecoveryState;
  copy_scheme: (id: string, name: string) => SchemeRecord;
  disable_scheme: (id: string) => SchemeRecord;
  enable_scheme: (id: string) => SchemeRecord;
  update_scheme: (
    id: string,
    revision: string,
    changes?: SchemeUpdateChanges | ApiRecord | null,
  ) => SchemeRecord;
  rollback_scheme: (
    id: string,
    revision: string,
    expected?: string | null,
  ) => SchemeRecord;
  export_adapter: (
    id: string,
    options?: AdapterExportOptions | ApiRecord | null,
  ) => AdapterExportResult;
  get_form_description: (
    scope: ExtensionScope | string,
    id: string,
    scheme?: string | null,
    revision?: string | null,
  ) => SchemaDescription;
  preview_form_description: (
    scope: ExtensionScope | string,
    id: string,
    values: ApiRecord,
    scheme?: string | null,
    revision?: string | null,
  ) => SchemaDescription;
  update_batch_output_settings: (
    id: string,
    values: ApiRecord,
    updatedAt?: string | null,
  ) => Batch;
  save_extension_values: (
    scope: ExtensionScope | string,
    id: string,
    values: ApiRecord,
    scheme?: string | null,
    version?: number | string | null,
    revision?: string | null,
  ) => SchemaDescription;
  batch_save_extension_values: (
    ids: string[],
    field: string,
    value: unknown,
  ) => ChangedCountResult;
  list_payees: () => PayeeInfo[];
  save_payee: (
    id?: string | null,
    values?: Partial<PayeeInfo> | ApiRecord | null,
  ) => PayeeInfo;
  delete_payee: (id: string) => null;
  set_payee_mapping: (
    scheme: string,
    profile: string,
    payee: string | null,
  ) => PayeeInfo | null;
  set_scheme_payee: (scheme: string, payee: string | null) => PayeeInfo | null;
  set_batch_payee: (batch: string, scheme: string, payee: string | null) => null;
  preview_rebind: (
    ids: string[],
    scheme: string,
    revision?: string | null,
    mappings?: RebindMappings | ApiRecord | null,
  ) => RebindPlan;
  apply_rebind: (id: string, operation?: string | null) => RebindResult;
  preview_export: (
    ids: string[],
    outputs?: string[] | null,
    options?: ApiRecord | null,
  ) => ExportPlan;
  run_export: (id: string, dir?: string | null) => ExportRunResult;
  cancel_export: (id: string) => { job_id: string; status: string };
  list_export_jobs: () => ExportJobRecord[];
  get_export_job: (id: string) => ExportJobRecord;
  get_export_progress: (id: string) => ExportProgressState | null;
  regenerate_export: (id: string) => ExportRunResult;
  reclassify_attachment: (
    id: string,
    role: string,
    actorId?: string,
    paymentAiJobId?: string | null,
  ) => EntryAttachment;
  payment_ai_settings: () => PaymentAiConfig;
  payment_ai_balance: () => PaymentAiBalanceResponse;
  save_payment_ai_settings: (
    values?: Partial<PaymentAiSettingsValues> | ApiRecord | null,
    key?: string | null,
    clear?: boolean,
  ) => PaymentAiConfig;
  start_payment_ai: (
    paths?: string[] | null,
    ids?: string[] | null,
  ) => { id: string; total: number };
  payment_ai_progress: (id: string) => PaymentAiJobState;
  cancel_payment_ai: (id: string) => { cancelled: boolean };
  payment_ai_result: (id: string) => PaymentAiResultView;
  apply_payment_ai_total: (id: string) => EntryDetail;
  list_profiles: () => Profile[];
  create_profile: (
    name: string,
    reviewer: string,
    isDefault?: boolean,
    opt?: ProfileOptionalFields | null,
  ) => Profile;
  update_profile: (
    id: string,
    fields?: ProfileFieldsInput | null,
  ) => Profile;
  set_default_profile: (id: string) => { profile_id: string };
  delete_profile: (id: string) => { deleted: string };
  app_preference: (key: string, defaultValue?: string) => string;
  set_app_preference: (key: string, value: string) => { key: string; value: string };
  material_requirements: () => Record<string, boolean>;
  title_profiles: () => TitleProfilesResponse;
  take_launch_file: () => { path: string };
  invoice_verification_preferences: () => VerificationPreferences;
  set_invoice_verification_preferences: (
    options?: Partial<VerificationPreferences> | ApiRecord | null,
  ) => VerificationPreferences;
  app_info: () => AppInfo;
  settings_data: () => SettingsData;
  startup_update_state: () => StartupUpdateState;
  mark_frontend_ready: () => { required: boolean };
  parse_files: (
    xml?: string | null,
    pdf?: string | null,
    scheme?: string | null,
  ) => ParseFilesResult;
  reparse_entries: (ids: string[]) => ReparseEntriesResult;
  invoice_recognition_notice: () => InvoiceRecognitionNotice;
  dismiss_invoice_recognition_notice: (version: string) => InvoiceRecognitionNotice;
  recognition_preview: (ids: string[]) => RecognitionPreviewResponse;
  rerecognize_materials: (
    ids: string[],
    kinds?: string[] | null,
    forceNewer?: boolean,
  ) => RerecognizeResponse;
  create_entry: (
    profileId: string,
    title?: string,
    xmlPath?: string | null,
    pdfPath?: string | null,
    paymentPaths?: string[] | null,
    inspectionPath?: string | null,
    status?: string,
    physicalPaths?: string[] | null,
    schemeId?: string | null,
    batchId?: string | null,
    paymentAiJobId?: string | null,
  ) => EntryDetail;
  list_entries: (filters?: EntryFilters | null) => Entry[];
  count_archived_matches: (filters?: EntryFilters | null) => ArchivedSearchMatches;
  list_titles: () => string[];
  get_entry: (id: string) => EntryDetail;
  update_field: (id: string, field: string, value: string, pid?: string) => EntryFields;
  set_recognized_paid_amount: (id: string, value: string) => EntryFields;
  correct_locked_field: (
    id: string,
    field: string,
    value: string,
    pid?: string,
  ) => EntryDetail;
  review_check_lines: (
    id: string,
    texts: string[],
    reviewed?: boolean,
    operatorProfileId?: string,
  ) => EntryDetail;
  review_all_check_lines: (
    ids: string[],
    operatorProfileId?: string,
  ) => { entries: number; lines: number };
  update_entry_profile: (
    id: string,
    profileId: string,
    operatorProfileId?: string,
  ) => EntryDetail;
  update_entry_profiles: (
    ids: string[],
    profileId: string,
    operatorProfileId?: string,
  ) => ChangedCountResult;
  set_meta: (
    id: string,
    category?: string | { category?: string | null; tags?: string[] | null } | null,
    tags?: string[] | null,
  ) => EntryDetail;
  delete_entry: (id: string) => { deleted: string; cleanup_warning: string };
  delete_entries: (ids: string[]) => { deleted: number; cleanup_warning: string };
  add_tag: (ids: string[], tag: string) => ChangedCountResult;
  remove_tag: (ids: string[], tag: string) => ChangedCountResult;
  list_tags: () => string[];
  rename_tag: (oldTag: string, newTag: string) => ChangedCountResult;
  delete_tag: (tag: string) => ChangedCountResult;
  list_batches: (includeArchived?: boolean) => BatchListResponse;
  get_batch: (id: string) => Batch;
  reorder_batches: (ids?: string[] | null) => BatchListResponse;
  create_batch: (
    name: string,
    note?: string,
    entryIds?: string[] | null,
  ) => Batch;
  update_batch: (id: string, fields?: BatchUpdateFields | null) => Batch;
  archive_batch: (id: string, archived?: boolean) => Batch;
  update_batch_reimbursement: (
    id: string,
    stage: ReimbursementStage | string,
    stageDate?: string,
    note?: string,
    alsoArchive?: boolean,
    unarchiveIfNeeded?: boolean,
  ) => Batch;
  batch_reimbursement_history: (id: string) => BatchReimbursementHistoryResponse;
  delete_batch: (id: string, deleteEntries?: boolean) => BatchDeleteResult;
  add_entries_to_batch: (id: string, entryIds: string[]) => { added: number };
  remove_entries_from_batch: (id: string, entryIds: string[]) => { removed: number };
  move_entries_between_batches: (
    sourceId: string,
    targetId: string,
    entryIds: string[],
  ) => { added: number; removed: number };
  set_entry_batch: (
    entryId: string,
    batchId?: string,
  ) => { added: number; removed: number; batch_id: string };
  set_entries_batch: (
    entryIds: string[],
    batchId?: string,
  ) => { changed: number; batch_id: string };
  set_batch_entry_note: (id: string, entryId: string, note: string) => Batch;
  batches_of_entry: (entryId: string) => EntryBatchMembership[];
  add_item: (entryId: string, fields?: EntryItemInput | null) => EntryItem;
  update_item: (itemId: number | string, fields?: EntryItemInput | null) => EntryItem;
  delete_item: (
    itemId: number | string,
  ) => { deleted: number | string; entry_id: string };
  add_attachment: (
    id: string,
    path: string,
    type: AttachmentType | string,
    note?: string,
    options?: AddAttachmentOptions | ApiRecord | null,
    roleId?: string | null,
  ) => EntryAttachment;
  delete_attachment: (id: string) => AttachmentDeleteResult;
  set_attachment_note: (id: string, note: string) => EntryAttachment;
  update_attachment: (
    id: string,
    fields?: AttachmentUpdateFields | ApiRecord | null,
  ) => EntryAttachment;
  open_attachment: (id: string) => { opened: string };
  reveal_attachment: (id: string) => { revealed: string };
  invoice_verification_info: (id: string) => VerificationInfoResponse;
  start_invoice_verification: (
    id: string,
    fields?: ApiRecord | null,
    auto?: boolean,
    save?: boolean | string | VerificationSaveOption | ApiRecord | null,
  ) => VerificationSessionStart;
  invoice_verification_status: (
    sessionId: string,
    options?: VerificationStatusOptions | ApiRecord | null,
  ) => VerificationStatusResponse;
  close_invoice_verification: (sessionId: string) => { closed: boolean };
  start_invoice_verification_batch: (
    ids?: string[] | null,
    concurrency?: number | null,
    replaceExisting?: boolean,
  ) => { id: string; total: number; skipped: number };
  invoice_verification_batch_status: (id: string) => VerificationBatchJob;
  cancel_invoice_verification_batch: (id: string) => { cancelled: boolean };
  print_component_status: () => PrintComponentStatus;
  ocr_component_status: () => OcrComponentStatus;
  save_ocr_credentials: (
    keyId: string,
    keySecret: string,
  ) => { configured: boolean; access_key_id_masked: string };
  clear_ocr_credentials: () => { configured: boolean };
  ocr_preview: (ids: string[]) => OcrPreviewResponse;
  run_ocr_recognition: (
    ids: string[],
    options?: OcrRecognitionOptions | ApiRecord | null,
  ) => OcrRecognitionResponse;
  get_ocr_result: (id: string) => OcrResultView;
  apply_ocr_field: (id: string, field: string) => ApplyOcrFieldResponse;
  apply_ocr_items: (id: string) => ApplyOcrItemsResponse;
  update_channel: () => UpdateChannelResponse;
  set_update_channel: (channel: UpdateChannel | string) => UpdateChannelResponse;
  check_updates: () => UpdateStatus;
  cached_update_status: () => UpdateStatus;
  auto_check_updates: () => AutoUpdateStatus;
  core_update_status: () => UpdateRuntime;
  start_core_update_download: () => UpdateRuntime;
  install_core_update: () => UpdateRuntime;
  download_core_update: () => DownloadCoreUpdateResult;
  open_downloaded_core_update: () => DownloadCoreUpdateResult;
  install_print_component: () => ComponentInstallResult;
  install_ocr_component: () => ComponentInstallResult;
  build_summary: (ids: string[]) => SummaryResponse;
  preview_bindle_transfer: (ids: string[]) => BindleTransferPreview;
  export_bindle: (
    ids: string[],
    name?: string | null,
    options?: BindleExportOptions | ApiRecord | null,
  ) => ExportFileResult;
  export_overview_excel: (ids: string[], name?: string | null) => ExportFileResult;
  export_attachment_archive: (ids: string[], name?: string | null) => ExportFileResult;
  inspect_bindle: (path: string, scheme?: string | null) => BindleInspection;
  import_bindle: (
    path: string,
    pid: string,
    allowTampered?: boolean,
    options?: Partial<BindleImportOptions> | ApiRecord | null,
  ) => BindleImportResult;
  pick_files: (
    multiple?: boolean,
    fileTypes?: string[] | null,
  ) => { paths: string[] };
  pick_folder: () => { path: string };
  scan_folder: (folder: string) => BatchScanResult;
  scan_files: (paths: string[]) => BatchScanResult;
  classify_material_files: (paths: string[]) => ClassifiedMaterialFile[];
  suggest_material_bindings: (
    infos: ApiRecord[],
    candidateEntryIds?: string[] | null,
  ) => MaterialBindingSuggestion[];
  take_dropped_paths: (
    files: Array<DroppedFileMetaInput | ApiRecord>,
  ) => { paths: string[] | null };
  save_dropped_files: (
    files: Array<DroppedFileUploadInput | ApiRecord>,
  ) => { paths: string[] };
  cleanup_dropped_files: (paths: string[]) => { deleted: number };
  batch_create_entries: (
    profileId: string,
    groups: Array<BatchCreateGroupInput | ApiRecord>,
    title?: string,
    scheme?: string | null,
    batch?: string | null,
  ) => BatchCreateResponse;
  data_root_path: () => DataPaths;
  choose_and_migrate_data_root: () => DataRootMigrationResult;
  reset_data_root_to_default: () => DataRootMigrationResult;
  storage_maintenance_status: () => StorageMaintenanceStatus;
  cleanup_app_cache: () => { files: number; size: number };
  cleanup_old_backups: () => { count: number; size: number };
  open_path: (path: string) => { opened: string };
  open_external_url: (url: string) => { opened: string };
  cancel_invoice_qr: (requestId: string) => { cancelled: boolean };
  fetch_invoice_by_qr: (
    imagePath: string,
    options?: QrFetchOptions | ApiRecord | null,
  ) => QrFetchResponse;
  hub_settings: () => HubSettingsState;
  hub_batch_links: () => { batches: Record<string, HubBatchLink> };
  hub_link_batch: (
    batchId?: string,
    spaceId?: string,
    autoSync?: boolean,
  ) => HubBatchLinkResult;
  hub_unlink_batch: (batchId: string) => { batch_id: string; unlinked: boolean };
  hub_set_batch_auto_sync: (batchId: string, enabled: boolean) => HubBatchLinkResult;
  hub_sync_batch: (batchId: string) => HubBatchLinkResult;
  hub_stop_batch_sync: (batchId: string) => HubBatchLinkResult;
  hub_batch_sync_report: (batchId: string) => HubBatchSyncReportResponse;
  hub_detach_other_space_entries: (
    batchId: string,
  ) => { batch_id: string; detached: number; shared: HubBatchLink };
  hub_sync_tick: () => HubSyncTickResponse;
  hub_join: (
    serverUrl: string,
    inviteCode: string,
    name?: string,
    reviewer?: string,
  ) => HubConnectionResult;
  hub_login: (
    serverUrl: string,
    name: string,
    code: string,
    autoReceive?: boolean,
  ) => HubLoginResult;
  hub_set_auto_receive_batches: (enabled: boolean) => { hub: HubSettingsState };
  hub_initialize_members: (
    apply?: boolean,
    choices?: Record<string, string> | ApiRecord | null,
  ) => HubInitializeMembersResponse;
  hub_preview_roster_sync: () => HubRosterSyncPreview;
  hub_apply_roster_sync: (
    choices?: Record<string, string> | ApiRecord | null,
    previewId?: string,
  ) => HubRosterSyncResult;
  hub_member_links: () => HubMemberLinksResponse;
  hub_reset_member_code: (userId: string) => HubResetMemberCodeResult;
  hub_export_member_accounts: () => HubExportMemberAccountsResult;
  hub_update_batch_reimbursement: (
    batchId: string,
    stage: ReimbursementStage | string,
    stageDate?: string,
    note?: string,
    expectedRevision?: number | null,
    alsoArchive?: boolean,
    unarchiveIfNeeded?: boolean,
  ) => { batch: Batch | null; space: HubSpace };
  hub_batch_reimbursement_history: (
    batchId: string,
  ) => BatchReimbursementHistoryResponse;
  hub_connect_token: (serverUrl: string, token: string) => HubConnectionResult;
  hub_refresh_me: () => HubRefreshMeResult;
  hub_disconnect: () => HubConnectionResult;
  hub_list_spaces: (
    includeArchived?: boolean,
  ) => { spaces: HubSpace[]; hub: HubSettingsState };
  hub_list_space_entries: (spaceId: string) => { entries: HubSpaceEntry[] };
  hub_create_space: (name: string, description?: string) => { space: HubSpace };
  hub_update_space: (
    spaceId: string,
    fields?: Partial<HubSpace> | ApiRecord | null,
  ) => { space: HubSpace };
  hub_list_invites: () => { invites: HubInvite[] };
  hub_create_invite: (
    role?: string,
    maxUses?: number,
    expiresDays?: number,
    note?: string,
  ) => { invite: HubInvite };
  hub_revoke_invite: (code: string) => { revoked: boolean };
  hub_list_users: () => HubUsersListResult;
  hub_update_user: (
    userId: string,
    fields?: Partial<HubUser> | ApiRecord | null,
  ) => HubUpdateUserResult;
  hub_delete_user: (
    userId: string,
  ) => { deleted: boolean; user_id: string; name: string };
  hub_prepare_push: (spaceId: string, entryIds: string[]) => { plan_id: string };
  hub_push_entries: (
    spaceId: string,
    entryIds: string[],
    spaceName?: string,
    planId?: string,
  ) => HubPushResult;
  hub_preview_pull: (spaceId: string, schemeId?: string | null) => HubPullPreview;
  hub_apply_pull: (
    spaceId: string,
    profileId?: string,
    options?: Partial<BindleImportOptions> | ApiRecord | null,
  ) => HubPullResult;
  hub_review_entry: (
    entryId: string,
    reviewState: HubReviewState | string,
    reviewNote?: string,
    pushLocal?: boolean,
    submissionId?: string,
  ) => HubReviewEntryResult;
  hub_withdraw_entry: (entryId: string) => HubWithdrawEntryResult;
}

export type PywebviewBridgeMethods = {
  [K in keyof PywebviewBridgeContracts]?: (
    ...args: Parameters<PywebviewBridgeContracts[K]>
  ) => Promise<PywebviewBridgeResponse<ReturnType<PywebviewBridgeContracts[K]>>>;
};

export type PywebviewApi = PywebviewBridgeMethods & {
  [method: string]: PywebviewApiMethod | undefined;
};

export interface PywebviewBridge {
  api?: PywebviewApi;
}

declare global {
  interface Window {
    pywebview?: PywebviewBridge;
  }
}
