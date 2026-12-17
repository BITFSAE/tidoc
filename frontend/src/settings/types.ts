import type { ApiRecord, Profile, AppInfo, DataPaths, PrintComponentStatus, OcrComponentStatus, StorageMaintenanceStatus } from '../api';
import type { ModalApi } from '../workspace/modal';
import type { PaymentAiConfig } from '../payment-ai-ui';

export type { ModalApi };
export type {
  AppInfo, DataPaths, PrintComponentStatus, OcrComponentStatus, VerificationPreferences,
  SettingsData, StorageMaintenanceStatus, UpdateAssetInfo, UpdateItem, UpdateStatus,
} from '../api';

export type PaymentAiSettingsData = PaymentAiConfig;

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

export interface UsageGuideStep {
  title: string;
  description: string;
}

export type ShortcutHelpRow = [keys: string, label: string];

export type ProfileItem = Profile;
