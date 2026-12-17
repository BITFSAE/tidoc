import type {
  ApiRecord,
  AttachmentDeleteResult,
  AttachmentType,
  CheckLine,
  Entry,
  EntryAttachment,
  EntryBatchSummary,
  EntryDetail,
  EntryFieldValue,
  EntryItem,
  FieldHistoryItem,
  MaterialRole,
  PaymentAiResultItem,
  PaymentAiResultView,
  Profile,
} from '../api';
import type { ModalApi } from '../adapter/types';

export type {
  ApiRecord,
  AttachmentDeleteResult,
  AttachmentType,
  CheckLine,
  Entry,
  EntryAttachment,
  EntryBatchSummary,
  EntryDetail,
  EntryFieldValue,
  EntryItem,
  FieldHistoryItem,
  MaterialRole,
  ModalApi,
  PaymentAiResultItem,
  PaymentAiResultView,
  Profile,
};

export interface DetailNavOptions {
  replaceModal?: ModalApi | null;
  focusNav?: 'prev' | 'next' | '';
}

export interface DetailReopenOptions {
  searchable?: boolean;
  notes?: boolean;
  affectsStatus?: boolean;
  relist?: boolean;
}

export type DetailReopenFn = (options?: DetailReopenOptions) => Promise<void>;

export type DetailSaveTracker = <T>(fn: () => Promise<T>) => Promise<T>;

export interface AttachmentGroupSpec {
  key: string;
  label: string;
  list: EntryAttachment[];
  required: boolean;
  hint: string;
  addType: AttachmentType | string;
  roleId: string;
  online: boolean;
}

export type LockedFieldCommitFn = (field: string, nextValue: string) => Promise<boolean>;

export type EditableFieldCommitFn = (field: string, nextValue: string) => Promise<boolean>;
