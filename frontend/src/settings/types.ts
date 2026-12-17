import type { ApiRecord, Profile } from '../api';
import type { PaymentAiConfig } from '../payment-ai-ui';

export interface ModalApi {
  mask: HTMLElement;
  body: HTMLElement;
  foot: HTMLElement;
  close: () => void;
  requestClose: () => Promise<void>;
}

export interface AppInfo {
  name?: string;
  version?: string;
  repository?: string;
  releases?: string;
  [key: string]: any;
}

export interface DataPaths {
  root: string;
  exports: string;
  is_default: boolean;
  [key: string]: any;
}

export interface PrintComponentStatus {
  available: boolean;
  version?: string;
  [key: string]: any;
}

export interface OcrComponentStatus {
  available: boolean;
  credentials_configured?: boolean;
  access_key_id_masked?: string;
  total_calls?: number;
  version?: string;
  [key: string]: any;
}

export interface VerificationPreferences {
  watch_directory?: string;
  trash_source_after_archive?: boolean;
  auto_captcha_supported?: boolean;
  auto_captcha?: boolean;
  captcha_calls?: number;
  captcha_cost?: number;
  [key: string]: any;
}

export type PaymentAiSettingsData = PaymentAiConfig;

export interface SettingsData {
  paths: DataPaths;
  app_info: AppInfo;
  verification: VerificationPreferences;
  payment_ai: PaymentAiSettingsData;
  preferences: Record<string, string>;
  channel?: string;
  [key: string]: any;
}

export interface StorageMaintenanceStatus {
  files: number;
  size: number;
  exports_size: number;
  old_backups: number;
  old_backups_size: number;
  [key: string]: any;
}

export interface BuildSettingsOptions {
  replace?: ModalApi | null;
}

export interface SettingsDialogState {
  appInfo: AppInfo;
  paths: DataPaths;
  printStatus: PrintComponentStatus;
  ocrStatus: OcrComponentStatus;
  paymentAi: PaymentAiSettingsData;
  usesPayee: boolean;
  hubSummary: string;
  hubConnected: boolean;
  multiMode: boolean;
  titleOptions: string[];
  defaultTitle: string;
  defaultDensity: string;
  themeMode: string;
  showCreatedAtMode: boolean;
  verificationWatchDir: string;
  verificationTrash: boolean;
  verificationAutoSupported: boolean;
  verificationAuto: boolean;
  verificationCaptchaCalls: number;
  verificationCaptchaCost: number;
  autoUpdateMode: boolean;
  betaChannel: boolean;
  schemeName: string;
  maintenance: StorageMaintenanceStatus | null;
  maintenanceError: boolean;
}

export interface UpdateComponentConfig {
  name: string;
  description: string;
  busy: string;
  install: () => Promise<ApiRecord>;
}

export interface UpdateAssetInfo {
  size?: number;
  notes?: string | string[];
  auto_update?: { size?: number; [key: string]: any };
  [key: string]: any;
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
  [key: string]: any;
}

export interface UpdateStatus {
  updates?: UpdateItem[];
  checked_at?: number | string;
  platform?: string;
  current_core_version?: string;
  [key: string]: any;
}

export interface UsageGuideStep {
  title: string;
  description: string;
}

export type ShortcutHelpRow = [keys: string, label: string];

export type ProfileItem = Profile;
