import type {
  ApiRecord,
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
  Profile,
} from '../api';
import type { ModalApi } from '../adapter/types';

export type {
  ApiRecord,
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

export interface AttachmentMutationResult extends EntryAttachment {
  cleanup_warning?: string;
  paid_amount_reset?: {
    reset: boolean;
    value: string;
  };
}

export interface AttachmentDeleteResult {
  cleanup_warning?: string;
  paid_amount_reset?: {
    reset: boolean;
    value: string;
  };
  [key: string]: any;
}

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

export interface PaymentAiResultItem {
  name: string;
  amount?: string;
  status: string;
  message?: string;
}

export interface PaymentAiResultView {
  items?: PaymentAiResultItem[];
  compare_to?: 'paid' | 'invoice' | string;
  recognized_total?: string | number | null;
  paid?: string;
  invoice_total?: string;
  mismatch?: boolean;
  settled?: boolean;
  available?: boolean;
}

export type LockedFieldCommitFn = (field: string, nextValue: string) => Promise<boolean>;

export type EditableFieldCommitFn = (field: string, nextValue: string) => Promise<boolean>;
