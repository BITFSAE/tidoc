import type {
  AdapterExportOptions,
  AdapterInstallOptions,
  AdapterPreview,
  ApiRecord,
  AppInfo,
  ApplyOcrFieldResponse,
  ApplyOcrItemsResponse,
  ArchivedSearchMatches,
  AttachmentDeleteResult,
  AttachmentType,
  AttachmentUpdateFields,
  AutoUpdateStatus,
  Batch,
  BatchCreateGroupInput,
  BatchCreateResponse,
  BatchDeleteResult,
  BatchListResponse,
  BatchReimbursementHistoryResponse,
  BatchScanResult,
  BatchUpdateFields,
  BindleExportOptions,
  BindleImportOptions,
  BindleImportResult,
  BindleInspection,
  BindleTransferPreview,
  BitfsaeRecoveryState,
  ClassifiedMaterialFile,
  ComponentInstallResult,
  DataPaths,
  DownloadCoreUpdateResult,
  DroppedFileMetaInput,
  DroppedFileUploadInput,
  Entry,
  EntryAttachment,
  EntryBatchMembership,
  EntryDetail,
  EntryFields,
  EntryFilters,
  EntryItem,
  EntryItemInput,
  ExportJobRecord,
  ExportPlan,
  ExportProgressState,
  ExportRunResult,
  ExtensionScope,
  HubBatchLink,
  HubBatchSyncReportResponse,
  HubEntryLink,
  HubEntryMeta,
  HubInitializeMembersResponse,
  HubInvite,
  HubMemberLinksResponse,
  HubPullPreview,
  HubPullResult,
  HubPushResult,
  HubReviewState,
  HubRosterSyncPreview,
  HubRosterSyncResult,
  HubSettingsState,
  HubSpace,
  HubSpaceEntry,
  HubSyncTickResponse,
  HubUser,
  InvoiceRecognitionNotice,
  MaterialBindingSuggestion,
  OcrComponentStatus,
  OcrPreviewResponse,
  OcrRecognitionOptions,
  OcrRecognitionResponse,
  OcrResultView,
  OperationState,
  ParseFilesResult,
  PayeeInfo,
  PaymentAiBalanceResponse,
  PaymentAiConfig,
  PaymentAiJobState,
  PaymentAiResultView,
  PaymentAiSettingsValues,
  PrintComponentStatus,
  Profile,
  ProfileFieldsInput,
  ProfileOptionalFields,
  QrFetchOptions,
  QrFetchResponse,
  RailwayFilterOptions,
  RebindMappings,
  RebindPlan,
  RebindResult,
  RecognitionPreviewResponse,
  ReimbursementStage,
  ReparseEntriesResult,
  RerecognizeResponse,
  RestoreBitfsaeSchemeResult,
  RevisionRecord,
  SchemaDescription,
  SchemeRecord,
  SchemeUpdateChanges,
  ScopeFilterOptions,
  SettingsData,
  SetupState,
  StartupUpdateState,
  StorageMaintenanceStatus,
  SummaryResponse,
  TitleProfile,
  UpdateChannel,
  UpdateRuntime,
  UpdateStatus,
  VerificationBatchJob,
  VerificationInfoResponse,
  VerificationPreferences,
  VerificationSaveOption,
  VerificationSessionStart,
  VerificationStatusOptions,
  VerificationStatusResponse,
} from './api';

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

export interface PywebviewBridgeMethods {
  railway_filter_options?: (
    filters?: EntryFilters,
  ) => Promise<PywebviewBridgeResponse<RailwayFilterOptions>>;
  scope_filter_options?: (
    filters?: EntryFilters,
  ) => Promise<PywebviewBridgeResponse<ScopeFilterOptions>>;
  list_schemes?: (
    includeDisabled?: boolean,
  ) => Promise<PywebviewBridgeResponse<SchemeRecord[]>>;
  scheme_details?: (
    id?: string | null,
  ) => Promise<PywebviewBridgeResponse<SchemeRecord>>;
  scheme_revision_history?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<RevisionRecord[]>>;
  adapter_setup_state?: () => Promise<PywebviewBridgeResponse<SetupState>>;
  complete_adapter_setup?: (
    id?: string | null,
    preferences?: Record<string, unknown> | null,
  ) => Promise<PywebviewBridgeResponse<SetupState>>;
  inspect_adapter?: (
    path: string,
    operation?: string | null,
  ) => Promise<PywebviewBridgeResponse<AdapterPreview>>;
  choose_adapter_file?: (
    operation?: string | null,
  ) => Promise<PywebviewBridgeResponse<AdapterPreview | null>>;
  install_adapter?: (
    id: string,
    options?: AdapterInstallOptions | ApiRecord | null,
    operation?: string | null,
  ) => Promise<PywebviewBridgeResponse<SchemeRecord>>;
  adapter_operation_status?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<OperationState | null>>;
  cancel_adapter_operation?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<OperationState>>;
  set_default_scheme?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<SchemeRecord>>;
  bitfsae_scheme_recovery_status?: () => Promise<
    PywebviewBridgeResponse<BitfsaeRecoveryState>
  >;
  restore_default_bitfsae_scheme?: () => Promise<
    PywebviewBridgeResponse<RestoreBitfsaeSchemeResult>
  >;
  dismiss_bitfsae_scheme_recovery?: (
    permanent?: boolean,
  ) => Promise<PywebviewBridgeResponse<BitfsaeRecoveryState>>;
  copy_scheme?: (
    id: string,
    name: string,
  ) => Promise<PywebviewBridgeResponse<SchemeRecord>>;
  disable_scheme?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<SchemeRecord>>;
  enable_scheme?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<SchemeRecord>>;
  update_scheme?: (
    id: string,
    revision: string,
    changes?: SchemeUpdateChanges | ApiRecord | null,
  ) => Promise<PywebviewBridgeResponse<SchemeRecord>>;
  rollback_scheme?: (
    id: string,
    revision: string,
    expected?: string | null,
  ) => Promise<PywebviewBridgeResponse<SchemeRecord>>;
  export_adapter?: (
    id: string,
    options?: AdapterExportOptions | ApiRecord | null,
  ) => Promise<
    PywebviewBridgeResponse<{
      scheme_id: string;
      changed: boolean;
      requires_new_id: boolean;
      ok: boolean;
      preview: boolean;
      path: string | null;
      message?: string;
      package_id?: string;
      [key: string]: unknown;
    }>
  >;
  get_form_description?: (
    scope: ExtensionScope | string,
    id: string,
    scheme?: string | null,
    revision?: string | null,
  ) => Promise<PywebviewBridgeResponse<SchemaDescription>>;
  preview_form_description?: (
    scope: ExtensionScope | string,
    id: string,
    values: ApiRecord,
    scheme?: string | null,
    revision?: string | null,
  ) => Promise<PywebviewBridgeResponse<SchemaDescription>>;
  update_batch_output_settings?: (
    id: string,
    values: ApiRecord,
    updatedAt?: string | null,
  ) => Promise<PywebviewBridgeResponse<Batch>>;
  save_extension_values?: (
    scope: ExtensionScope | string,
    id: string,
    values: ApiRecord,
    scheme?: string | null,
    version?: number | string | null,
    revision?: string | null,
  ) => Promise<PywebviewBridgeResponse<SchemaDescription>>;
  batch_save_extension_values?: (
    ids: string[],
    field: string,
    value: unknown,
  ) => Promise<PywebviewBridgeResponse<{ changed: number }>>;
  list_payees?: () => Promise<PywebviewBridgeResponse<PayeeInfo[]>>;
  save_payee?: (
    id: string | null,
    values?: Partial<PayeeInfo> | ApiRecord | null,
  ) => Promise<PywebviewBridgeResponse<PayeeInfo>>;
  delete_payee?: (id: string) => Promise<PywebviewBridgeResponse<null>>;
  set_payee_mapping?: (
    scheme: string,
    profile: string,
    payee: string | null,
  ) => Promise<PywebviewBridgeResponse<PayeeInfo | null>>;
  set_scheme_payee?: (
    scheme: string,
    payee: string | null,
  ) => Promise<PywebviewBridgeResponse<PayeeInfo | null>>;
  set_batch_payee?: (
    batch: string,
    scheme: string,
    payee: string | null,
  ) => Promise<PywebviewBridgeResponse<null>>;
  preview_rebind?: (
    ids: string[],
    scheme: string,
    revision?: string | null,
    mappings?: RebindMappings | ApiRecord | null,
  ) => Promise<PywebviewBridgeResponse<RebindPlan>>;
  apply_rebind?: (
    id: string,
    operation?: string | null,
  ) => Promise<PywebviewBridgeResponse<RebindResult>>;
  preview_export?: (
    ids: string[],
    outputs?: string[] | null,
    options?: ApiRecord | null,
  ) => Promise<PywebviewBridgeResponse<ExportPlan>>;
  run_export?: (
    id: string,
    dir?: string | null,
  ) => Promise<PywebviewBridgeResponse<ExportRunResult>>;
  cancel_export?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<{ job_id: string; status: string }>>;
  list_export_jobs?: () => Promise<PywebviewBridgeResponse<ExportJobRecord[]>>;
  get_export_job?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<ExportJobRecord>>;
  get_export_progress?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<ExportProgressState | null>>;
  regenerate_export?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<ExportRunResult>>;
  reclassify_attachment?: (
    id: string,
    role: string,
    actorId?: string,
    paymentAiJobId?: string | null,
  ) => Promise<PywebviewBridgeResponse<EntryAttachment>>;
  payment_ai_settings?: () => Promise<PywebviewBridgeResponse<PaymentAiConfig>>;
  payment_ai_balance?: () => Promise<
    PywebviewBridgeResponse<PaymentAiBalanceResponse>
  >;
  save_payment_ai_settings?: (
    values: Partial<PaymentAiSettingsValues> | ApiRecord,
    key?: string | null,
    clear?: boolean,
  ) => Promise<PywebviewBridgeResponse<PaymentAiConfig>>;
  start_payment_ai?: (
    paths?: string[] | null,
    ids?: string[] | null,
  ) => Promise<PywebviewBridgeResponse<{ id: string; total: number }>>;
  payment_ai_progress?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<PaymentAiJobState>>;
  cancel_payment_ai?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<{ cancelled: boolean }>>;
  payment_ai_result?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<PaymentAiResultView>>;
  apply_payment_ai_total?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<EntryDetail>>;
  list_profiles?: () => Promise<PywebviewBridgeResponse<Profile[]>>;
  create_profile?: (
    name: string,
    reviewer: string,
    isDefault?: boolean,
    opt?: ProfileOptionalFields | null,
  ) => Promise<PywebviewBridgeResponse<Profile>>;
  update_profile?: (
    id: string,
    fields?: ProfileFieldsInput | null,
  ) => Promise<PywebviewBridgeResponse<Profile>>;
  set_default_profile?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<{ profile_id: string }>>;
  delete_profile?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<{ deleted: string }>>;
  app_preference?: (
    key: string,
    defaultValue?: string,
  ) => Promise<PywebviewBridgeResponse<string>>;
  set_app_preference?: (
    key: string,
    value?: string,
  ) => Promise<PywebviewBridgeResponse<{ key: string; value: string }>>;
  material_requirements?: () => Promise<
    PywebviewBridgeResponse<Record<string, boolean>>
  >;
  title_profiles?: () => Promise<
    PywebviewBridgeResponse<{
      profiles: Array<{ name: string; tax_id: string }>;
      titles: TitleProfile[];
    }>
  >;
  take_launch_file?: () => Promise<PywebviewBridgeResponse<{ path: string }>>;
  invoice_verification_preferences?: () => Promise<
    PywebviewBridgeResponse<VerificationPreferences>
  >;
  set_invoice_verification_preferences?: (
    options?: Partial<VerificationPreferences> | ApiRecord | null,
  ) => Promise<PywebviewBridgeResponse<VerificationPreferences>>;
  app_info?: () => Promise<PywebviewBridgeResponse<AppInfo>>;
  settings_data?: () => Promise<PywebviewBridgeResponse<SettingsData>>;
  startup_update_state?: () => Promise<
    PywebviewBridgeResponse<StartupUpdateState>
  >;
  mark_frontend_ready?: () => Promise<
    PywebviewBridgeResponse<{ required: boolean }>
  >;
  parse_files?: (
    xml?: string | null,
    pdf?: string | null,
    scheme?: string | null,
  ) => Promise<PywebviewBridgeResponse<ParseFilesResult>>;
  reparse_entries?: (
    ids?: string[],
  ) => Promise<PywebviewBridgeResponse<ReparseEntriesResult>>;
  invoice_recognition_notice?: () => Promise<
    PywebviewBridgeResponse<InvoiceRecognitionNotice>
  >;
  dismiss_invoice_recognition_notice?: (
    version: string,
  ) => Promise<PywebviewBridgeResponse<InvoiceRecognitionNotice>>;
  recognition_preview?: (
    ids?: string[],
  ) => Promise<PywebviewBridgeResponse<RecognitionPreviewResponse>>;
  rerecognize_materials?: (
    ids?: string[],
    kinds?: string[],
    forceNewer?: boolean,
  ) => Promise<PywebviewBridgeResponse<RerecognizeResponse>>;
  create_entry?: (
    profileId: string,
    title?: string,
    xmlPath?: string | null,
    pdfPath?: string | null,
    paymentPaths?: string[],
    inspectionPath?: string | null,
    status?: string,
    physicalPaths?: string[],
    schemeId?: string | null,
    batchId?: string | null,
    paymentAiJobId?: string | null,
  ) => Promise<PywebviewBridgeResponse<EntryDetail>>;
  list_entries?: (
    filters?: EntryFilters,
  ) => Promise<PywebviewBridgeResponse<Entry[]>>;
  count_archived_matches?: (
    filters?: EntryFilters,
  ) => Promise<PywebviewBridgeResponse<ArchivedSearchMatches>>;
  list_titles?: () => Promise<PywebviewBridgeResponse<string[]>>;
  get_entry?: (id: string) => Promise<PywebviewBridgeResponse<EntryDetail>>;
  update_field?: (
    id: string,
    field: string,
    value: string,
    pid?: string,
  ) => Promise<PywebviewBridgeResponse<EntryFields>>;
  set_recognized_paid_amount?: (
    id: string,
    value: string,
  ) => Promise<PywebviewBridgeResponse<EntryFields>>;
  correct_locked_field?: (
    id: string,
    field: string,
    value: string,
    pid?: string,
  ) => Promise<PywebviewBridgeResponse<EntryDetail>>;
  review_check_lines?: (
    id: string,
    texts?: string[],
    reviewed?: boolean,
    operatorProfileId?: string,
  ) => Promise<PywebviewBridgeResponse<EntryDetail>>;
  review_all_check_lines?: (
    ids?: string[],
    operatorProfileId?: string,
  ) => Promise<PywebviewBridgeResponse<{ entries: number; lines: number }>>;
  update_entry_profile?: (
    id: string,
    profileId: string,
    operatorProfileId?: string,
  ) => Promise<PywebviewBridgeResponse<EntryDetail>>;
  update_entry_profiles?: (
    ids: string[],
    profileId: string,
    operatorProfileId?: string,
  ) => Promise<PywebviewBridgeResponse<{ changed: number }>>;
  set_meta?: (
    id: string,
    category?: string | { category?: string | null; tags?: string[] | null } | null,
    tags?: string[] | null,
  ) => Promise<PywebviewBridgeResponse<EntryDetail>>;
  delete_entry?: (
    id: string,
  ) => Promise<
    PywebviewBridgeResponse<{ deleted: string; cleanup_warning: string }>
  >;
  delete_entries?: (
    ids: string[],
  ) => Promise<
    PywebviewBridgeResponse<{ deleted: number; cleanup_warning: string }>
  >;
  add_tag?: (
    ids: string[],
    tag: string,
  ) => Promise<PywebviewBridgeResponse<{ changed: number }>>;
  remove_tag?: (
    ids: string[],
    tag: string,
  ) => Promise<PywebviewBridgeResponse<{ changed: number }>>;
  list_tags?: () => Promise<PywebviewBridgeResponse<string[]>>;
  rename_tag?: (
    oldTag: string,
    newTag: string,
  ) => Promise<PywebviewBridgeResponse<{ changed: number }>>;
  delete_tag?: (
    tag: string,
  ) => Promise<PywebviewBridgeResponse<{ changed: number }>>;
  list_batches?: (
    includeArchived?: boolean,
  ) => Promise<PywebviewBridgeResponse<BatchListResponse>>;
  get_batch?: (id: string) => Promise<PywebviewBridgeResponse<Batch>>;
  reorder_batches?: (
    ids?: string[],
  ) => Promise<PywebviewBridgeResponse<BatchListResponse>>;
  create_batch?: (
    name: string,
    note?: string,
    entryIds?: string[],
  ) => Promise<PywebviewBridgeResponse<Batch>>;
  update_batch?: (
    id: string,
    fields?: BatchUpdateFields,
  ) => Promise<PywebviewBridgeResponse<Batch>>;
  archive_batch?: (
    id: string,
    archived?: boolean,
  ) => Promise<PywebviewBridgeResponse<Batch>>;
  update_batch_reimbursement?: (
    id: string,
    stage: ReimbursementStage | string,
    stageDate?: string,
    note?: string,
    alsoArchive?: boolean,
    unarchiveIfNeeded?: boolean,
  ) => Promise<PywebviewBridgeResponse<Batch>>;
  batch_reimbursement_history?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<BatchReimbursementHistoryResponse>>;
  delete_batch?: (
    id: string,
    deleteEntries?: boolean,
  ) => Promise<PywebviewBridgeResponse<BatchDeleteResult>>;
  add_entries_to_batch?: (
    id: string,
    entryIds?: string[],
  ) => Promise<PywebviewBridgeResponse<{ added: number }>>;
  remove_entries_from_batch?: (
    id: string,
    entryIds?: string[],
  ) => Promise<PywebviewBridgeResponse<{ removed: number }>>;
  move_entries_between_batches?: (
    sourceId: string,
    targetId: string,
    entryIds?: string[],
  ) => Promise<PywebviewBridgeResponse<{ added: number; removed: number }>>;
  set_entry_batch?: (
    entryId: string,
    batchId?: string,
  ) => Promise<
    PywebviewBridgeResponse<{ added: number; removed: number; batch_id: string }>
  >;
  set_entries_batch?: (
    entryIds?: string[],
    batchId?: string,
  ) => Promise<PywebviewBridgeResponse<{ changed: number; batch_id: string }>>;
  set_batch_entry_note?: (
    id: string,
    entryId: string,
    note?: string,
  ) => Promise<PywebviewBridgeResponse<Batch>>;
  batches_of_entry?: (
    entryId: string,
  ) => Promise<PywebviewBridgeResponse<EntryBatchMembership[]>>;
  add_item?: (
    entryId: string,
    fields?: EntryItemInput,
  ) => Promise<PywebviewBridgeResponse<EntryItem>>;
  update_item?: (
    itemId: number | string,
    fields?: EntryItemInput,
  ) => Promise<PywebviewBridgeResponse<EntryItem>>;
  delete_item?: (
    itemId: number | string,
  ) => Promise<PywebviewBridgeResponse<{ deleted: number | string; entry_id: string }>>;
  add_attachment?: (
    id: string,
    path: string,
    type: AttachmentType | string,
    note?: string,
    options?: ApiRecord | null,
  ) => Promise<PywebviewBridgeResponse<EntryAttachment>>;
  delete_attachment?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<AttachmentDeleteResult>>;
  set_attachment_note?: (
    id: string,
    note: string,
  ) => Promise<PywebviewBridgeResponse<EntryAttachment>>;
  update_attachment?: (
    id: string,
    fields?: AttachmentUpdateFields | ApiRecord,
  ) => Promise<PywebviewBridgeResponse<EntryAttachment>>;
  open_attachment?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<{ opened: string }>>;
  reveal_attachment?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<{ revealed: string }>>;
  invoice_verification_info?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<VerificationInfoResponse>>;
  start_invoice_verification?: (
    id: string,
    fields?: ApiRecord,
    auto?: boolean,
    save?: boolean | string | VerificationSaveOption | ApiRecord | null,
  ) => Promise<PywebviewBridgeResponse<VerificationSessionStart>>;
  invoice_verification_status?: (
    sessionId: string,
    options?: VerificationStatusOptions | ApiRecord | null,
  ) => Promise<PywebviewBridgeResponse<VerificationStatusResponse>>;
  close_invoice_verification?: (
    sessionId: string,
  ) => Promise<PywebviewBridgeResponse<{ closed: boolean }>>;
  start_invoice_verification_batch?: (
    ids: string[],
    concurrency?: number,
    replaceExisting?: boolean,
  ) => Promise<
    PywebviewBridgeResponse<{ id: string; total: number; skipped: number }>
  >;
  invoice_verification_batch_status?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<VerificationBatchJob>>;
  cancel_invoice_verification_batch?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<{ cancelled: boolean }>>;
  print_component_status?: () => Promise<
    PywebviewBridgeResponse<PrintComponentStatus>
  >;
  ocr_component_status?: () => Promise<
    PywebviewBridgeResponse<OcrComponentStatus>
  >;
  save_ocr_credentials?: (
    keyId: string,
    keySecret: string,
  ) => Promise<
    PywebviewBridgeResponse<{ configured: boolean; access_key_id_masked: string }>
  >;
  clear_ocr_credentials?: () => Promise<
    PywebviewBridgeResponse<{ configured: boolean }>
  >;
  ocr_preview?: (
    ids?: string[],
  ) => Promise<PywebviewBridgeResponse<OcrPreviewResponse>>;
  run_ocr_recognition?: (
    ids?: string[],
    options?: OcrRecognitionOptions | ApiRecord | null,
  ) => Promise<PywebviewBridgeResponse<OcrRecognitionResponse>>;
  get_ocr_result?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<OcrResultView>>;
  apply_ocr_field?: (
    id: string,
    field: string,
  ) => Promise<PywebviewBridgeResponse<ApplyOcrFieldResponse>>;
  apply_ocr_items?: (
    id: string,
  ) => Promise<PywebviewBridgeResponse<ApplyOcrItemsResponse>>;
  update_channel?: () => Promise<
    PywebviewBridgeResponse<{ channel: UpdateChannel | string }>
  >;
  set_update_channel?: (
    channel: UpdateChannel | string,
  ) => Promise<PywebviewBridgeResponse<{ channel: UpdateChannel | string }>>;
  check_updates?: () => Promise<PywebviewBridgeResponse<UpdateStatus>>;
  cached_update_status?: () => Promise<PywebviewBridgeResponse<UpdateStatus>>;
  auto_check_updates?: () => Promise<PywebviewBridgeResponse<AutoUpdateStatus>>;
  core_update_status?: () => Promise<PywebviewBridgeResponse<UpdateRuntime>>;
  start_core_update_download?: () => Promise<
    PywebviewBridgeResponse<UpdateRuntime>
  >;
  install_core_update?: () => Promise<PywebviewBridgeResponse<UpdateRuntime>>;
  download_core_update?: () => Promise<
    PywebviewBridgeResponse<DownloadCoreUpdateResult>
  >;
  open_downloaded_core_update?: () => Promise<
    PywebviewBridgeResponse<DownloadCoreUpdateResult>
  >;
  install_print_component?: () => Promise<
    PywebviewBridgeResponse<ComponentInstallResult>
  >;
  install_ocr_component?: () => Promise<
    PywebviewBridgeResponse<ComponentInstallResult>
  >;
  build_summary?: (
    ids: string[],
  ) => Promise<PywebviewBridgeResponse<SummaryResponse>>;
  preview_bindle_transfer?: (
    ids: string[],
  ) => Promise<PywebviewBridgeResponse<BindleTransferPreview>>;
  export_bindle?: (
    ids: string[],
    name?: string | null,
    options?: BindleExportOptions | ApiRecord | null,
  ) => Promise<PywebviewBridgeResponse<{ path: string; count: number }>>;
  export_overview_excel?: (
    ids: string[],
    name?: string | null,
  ) => Promise<PywebviewBridgeResponse<{ path: string; count: number }>>;
  export_attachment_archive?: (
    ids: string[],
    name?: string | null,
  ) => Promise<PywebviewBridgeResponse<{ path: string; count: number }>>;
  inspect_bindle?: (
    path: string,
    scheme?: string | null,
  ) => Promise<PywebviewBridgeResponse<BindleInspection>>;
  import_bindle?: (
    path: string,
    pid: string,
    allowTampered?: boolean,
    options?: Partial<BindleImportOptions> | ApiRecord | null,
  ) => Promise<PywebviewBridgeResponse<BindleImportResult>>;
  pick_files?: (
    multiple?: boolean,
    fileTypes?: string[] | null,
  ) => Promise<PywebviewBridgeResponse<{ paths: string[] }>>;
  pick_folder?: () => Promise<PywebviewBridgeResponse<{ path: string }>>;
  scan_folder?: (
    folder: string,
  ) => Promise<PywebviewBridgeResponse<BatchScanResult>>;
  scan_files?: (
    paths?: string[],
  ) => Promise<PywebviewBridgeResponse<BatchScanResult>>;
  classify_material_files?: (
    paths?: string[],
  ) => Promise<PywebviewBridgeResponse<ClassifiedMaterialFile[]>>;
  suggest_material_bindings?: (
    infos?: ApiRecord[],
    candidateEntryIds?: string[],
  ) => Promise<PywebviewBridgeResponse<MaterialBindingSuggestion[]>>;
  take_dropped_paths?: (
    files?: Array<DroppedFileMetaInput | ApiRecord>,
  ) => Promise<PywebviewBridgeResponse<{ paths: string[] | null }>>;
  save_dropped_files?: (
    files?: Array<DroppedFileUploadInput | ApiRecord>,
  ) => Promise<PywebviewBridgeResponse<{ paths: string[] }>>;
  cleanup_dropped_files?: (
    paths?: string[],
  ) => Promise<PywebviewBridgeResponse<{ deleted: number }>>;
  batch_create_entries?: (
    profileId: string,
    groups: Array<BatchCreateGroupInput | ApiRecord>,
    title?: string,
    scheme?: string | null,
    batch?: string | null,
  ) => Promise<PywebviewBridgeResponse<BatchCreateResponse>>;
  data_root_path?: () => Promise<PywebviewBridgeResponse<DataPaths>>;
  choose_and_migrate_data_root?: () => Promise<
    PywebviewBridgeResponse<{ changed: boolean } & Partial<DataPaths>>
  >;
  reset_data_root_to_default?: () => Promise<
    PywebviewBridgeResponse<{ changed: boolean } & Partial<DataPaths>>
  >;
  storage_maintenance_status?: () => Promise<
    PywebviewBridgeResponse<StorageMaintenanceStatus>
  >;
  cleanup_app_cache?: () => Promise<
    PywebviewBridgeResponse<{ files: number; size: number }>
  >;
  cleanup_old_backups?: () => Promise<
    PywebviewBridgeResponse<{ count: number; size: number }>
  >;
  open_path?: (
    path: string,
  ) => Promise<PywebviewBridgeResponse<{ opened: string }>>;
  open_external_url?: (
    url: string,
  ) => Promise<PywebviewBridgeResponse<{ opened: string }>>;
  cancel_invoice_qr?: (
    requestId: string,
  ) => Promise<PywebviewBridgeResponse<{ cancelled: boolean }>>;
  fetch_invoice_by_qr?: (
    imagePath: string,
    options?: QrFetchOptions | ApiRecord | null,
  ) => Promise<PywebviewBridgeResponse<QrFetchResponse>>;
  hub_settings?: () => Promise<PywebviewBridgeResponse<HubSettingsState>>;
  hub_batch_links?: () => Promise<
    PywebviewBridgeResponse<{ batches: Record<string, HubBatchLink> }>
  >;
  hub_link_batch?: (
    batchId?: string,
    spaceId?: string,
    autoSync?: boolean,
  ) => Promise<
    PywebviewBridgeResponse<{ batch_id: string; shared: HubBatchLink }>
  >;
  hub_unlink_batch?: (
    batchId: string,
  ) => Promise<PywebviewBridgeResponse<{ batch_id: string; unlinked: boolean }>>;
  hub_set_batch_auto_sync?: (
    batchId: string,
    enabled?: boolean,
  ) => Promise<
    PywebviewBridgeResponse<{ batch_id: string; shared: HubBatchLink }>
  >;
  hub_sync_batch?: (
    batchId: string,
  ) => Promise<
    PywebviewBridgeResponse<{ batch_id: string; shared: HubBatchLink }>
  >;
  hub_stop_batch_sync?: (
    batchId: string,
  ) => Promise<
    PywebviewBridgeResponse<{ batch_id: string; shared: HubBatchLink }>
  >;
  hub_batch_sync_report?: (
    batchId: string,
  ) => Promise<PywebviewBridgeResponse<HubBatchSyncReportResponse>>;
  hub_detach_other_space_entries?: (
    batchId: string,
  ) => Promise<
    PywebviewBridgeResponse<{
      batch_id: string;
      detached: number;
      shared: HubBatchLink;
    }>
  >;
  hub_sync_tick?: () => Promise<PywebviewBridgeResponse<HubSyncTickResponse>>;
  hub_join?: (
    serverUrl: string,
    inviteCode: string,
    name?: string,
    reviewer?: string,
  ) => Promise<
    PywebviewBridgeResponse<{ hub: HubSettingsState; message: string }>
  >;
  hub_login?: (
    serverUrl: string,
    name: string,
    code: string,
    autoReceive?: boolean,
  ) => Promise<
    PywebviewBridgeResponse<{
      hub: HubSettingsState;
      message: string;
      name_updated: boolean;
      old_name: string;
      new_name: string;
    }>
  >;
  hub_set_auto_receive_batches?: (
    enabled?: boolean,
  ) => Promise<PywebviewBridgeResponse<{ hub: HubSettingsState }>>;
  hub_initialize_members?: (
    apply?: boolean,
    choices?: Record<string, string> | ApiRecord,
  ) => Promise<PywebviewBridgeResponse<HubInitializeMembersResponse>>;
  hub_preview_roster_sync?: () => Promise<
    PywebviewBridgeResponse<HubRosterSyncPreview>
  >;
  hub_apply_roster_sync?: (
    choices?: Record<string, string> | ApiRecord,
    previewId?: string,
  ) => Promise<PywebviewBridgeResponse<HubRosterSyncResult>>;
  hub_member_links?: () => Promise<
    PywebviewBridgeResponse<HubMemberLinksResponse>
  >;
  hub_reset_member_code?: (
    userId: string,
  ) => Promise<
    PywebviewBridgeResponse<{
      user: HubUser;
      login_code: string;
      [key: string]: unknown;
    }>
  >;
  hub_export_member_accounts?: () => Promise<
    PywebviewBridgeResponse<{
      path: string;
      count: number;
      missing_codes: number;
    }>
  >;
  hub_update_batch_reimbursement?: (
    batchId: string,
    stage: ReimbursementStage | string,
    stageDate?: string,
    note?: string,
    expectedRevision?: number | null,
    alsoArchive?: boolean,
    unarchiveIfNeeded?: boolean,
  ) => Promise<
    PywebviewBridgeResponse<{ batch: Batch | null; space: HubSpace }>
  >;
  hub_batch_reimbursement_history?: (
    batchId: string,
  ) => Promise<PywebviewBridgeResponse<BatchReimbursementHistoryResponse>>;
  hub_connect_token?: (
    serverUrl: string,
    token: string,
  ) => Promise<
    PywebviewBridgeResponse<{ hub: HubSettingsState; message: string }>
  >;
  hub_refresh_me?: () => Promise<
    PywebviewBridgeResponse<{
      hub: HubSettingsState;
      name_changed: boolean;
      old_name: string;
      new_name: string;
      role_changed: boolean;
    }>
  >;
  hub_disconnect?: () => Promise<
    PywebviewBridgeResponse<{ hub: HubSettingsState; message: string }>
  >;
  hub_list_spaces?: (
    includeArchived?: boolean,
  ) => Promise<
    PywebviewBridgeResponse<{ spaces: HubSpace[]; hub: HubSettingsState }>
  >;
  hub_list_space_entries?: (
    spaceId: string,
  ) => Promise<PywebviewBridgeResponse<{ entries: HubSpaceEntry[] }>>;
  hub_create_space?: (
    name: string,
    description?: string,
  ) => Promise<PywebviewBridgeResponse<{ space: HubSpace }>>;
  hub_update_space?: (
    spaceId: string,
    fields?: Partial<HubSpace> | ApiRecord,
  ) => Promise<PywebviewBridgeResponse<{ space: HubSpace }>>;
  hub_list_invites?: () => Promise<
    PywebviewBridgeResponse<{ invites: HubInvite[] }>
  >;
  hub_create_invite?: (
    role?: string,
    maxUses?: number,
    expiresDays?: number,
    note?: string,
  ) => Promise<PywebviewBridgeResponse<{ invite: HubInvite }>>;
  hub_revoke_invite?: (
    code: string,
  ) => Promise<PywebviewBridgeResponse<{ revoked: boolean }>>;
  hub_list_users?: () => Promise<
    PywebviewBridgeResponse<{
      users: HubUser[];
      supports_user_delete: boolean;
      supports_shared_login_codes: boolean;
    }>
  >;
  hub_update_user?: (
    userId: string,
    fields?: Partial<HubUser> | ApiRecord,
  ) => Promise<
    PywebviewBridgeResponse<{
      user: HubUser;
      credentials_revoked: boolean;
      hub?: HubSettingsState;
    }>
  >;
  hub_delete_user?: (
    userId: string,
  ) => Promise<
    PywebviewBridgeResponse<{ deleted: boolean; user_id: string; name: string }>
  >;
  hub_prepare_push?: (
    spaceId: string,
    entryIds?: string[],
  ) => Promise<PywebviewBridgeResponse<{ plan_id: string }>>;
  hub_push_entries?: (
    spaceId: string,
    entryIds?: string[],
    spaceName?: string,
    planId?: string,
  ) => Promise<PywebviewBridgeResponse<HubPushResult>>;
  hub_preview_pull?: (
    spaceId: string,
    schemeId?: string | null,
  ) => Promise<PywebviewBridgeResponse<HubPullPreview>>;
  hub_apply_pull?: (
    spaceId: string,
    profileId?: string,
    options?: Partial<BindleImportOptions> | ApiRecord | null,
  ) => Promise<PywebviewBridgeResponse<HubPullResult>>;
  hub_review_entry?: (
    entryId: string,
    reviewState: HubReviewState | string,
    reviewNote?: string,
    pushLocal?: boolean,
    submissionId?: string,
  ) => Promise<
    PywebviewBridgeResponse<{
      entry: HubEntryMeta | Record<string, unknown>;
      link: HubEntryLink;
      message: string;
    }>
  >;
  hub_withdraw_entry?: (
    entryId: string,
  ) => Promise<
    PywebviewBridgeResponse<{
      entry: Record<string, unknown>;
      link: HubEntryLink;
      message: string;
    }>
  >;
}

export interface PywebviewApi extends PywebviewBridgeMethods {
  [method: string]: PywebviewApiMethod | undefined;
}

export interface PywebviewBridge {
  api?: PywebviewApi;
}

declare global {
  interface Window {
    pywebview?: PywebviewBridge;
  }
}
