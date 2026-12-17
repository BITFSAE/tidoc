import type {
  AdapterChangeItem,
  AdapterConflictItem,
  AdapterPreview,
  BitfsaeRecoveryState,
  ExportGroupInfo,
  ExportJobFile,
  ExportJobRecord,
  ExportPlan,
  ExportRunResult,
  OperationState,
  OutputDefinition,
  RebindPlan,
  RebindPlanEntry,
  RevisionRecord,
  RuleDefinition,
  SchemeDefinition,
  SchemeManifest,
  SchemeRecord,
  SettingCatalogSpec,
  SettingPolicy,
  SetupState,
  TitleProfile,
} from '../api/adapters';
import type { Batch, PayeeInfo } from '../api/batches';
import type { EntryAttachment, MaterialRole, Profile } from '../api/common';
import type { EntryAdapterSnapshot, EntryAdapterSource, EntryExtensionHistoryItem } from '../api/entries';
import type { PrintComponentStatus } from '../api/settings';
import type {
  SchemaDescription,
  SchemaDiagnostic,
  SchemaErrorLike,
  SchemaField,
  SchemaFieldOption,
  SchemaFormInstance,
} from '../schema/types';

export type { ModalApi } from '../workspace/modal';
export type {
  AdapterChangeItem,
  AdapterConflictItem,
  AdapterPreview,
  BitfsaeRecoveryState,
  EntryAdapterSource,
  EntryExtensionHistoryItem,
  ExportGroupInfo,
  ExportJobFile,
  ExportJobRecord,
  ExportPlan,
  ExportRunResult,
  MaterialRole,
  OperationState,
  OutputDefinition,
  PrintComponentStatus,
  RebindPlan,
  RebindPlanEntry,
  RevisionRecord,
  RuleDefinition,
  SchemaDescription,
  SchemaDiagnostic,
  SchemaErrorLike,
  SchemaField,
  SchemaFieldOption,
  SchemaFormInstance,
  SchemeDefinition,
  SchemeManifest,
  SchemeRecord,
  SettingCatalogSpec,
  SettingPolicy,
  SetupState,
  TitleProfile,
};

export type PayeeRecord = PayeeInfo;
export type ProfileRecord = Profile;
export type AttachmentRecord = EntryAttachment;
export type EntryRecord = EntryAdapterSnapshot;
export type BatchRecord = Batch;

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
