import type { BitfsaeRecoveryState } from './adapters';
import type { PaymentAiConfig } from './payment';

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

export type DataRootMigrationResult = { changed: boolean } & Partial<DataPaths>;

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

export interface UpdateChannelResponse {
  channel: UpdateChannel | string;
}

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
