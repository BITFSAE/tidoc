import type { CheckLine, Entry } from '../api';

export interface InspectionInfo {
  files?: number;
  count?: number | null;
  count_scope?: string;
  checked_at?: string;
  invoice_no?: string;
}

export interface InspectionConflictAttachment {
  id: string;
  original_name?: string;
  added_at?: string;
}

export interface InspectionConflictDetail {
  existing_ids: string[];
  attachments?: InspectionConflictAttachment[];
}

export interface InspectionChoice {
  inspection_action: 'keep' | 'replace';
  inspection_existing_ids: string[];
  inspection_replace_id: string;
}

export interface PaymentAddInfo {
  paid_amount?: string;
  payment_ai?: {
    paid_amount?: string;
    needs_review?: boolean;
    reason?: string;
  };
}

export interface ContextMenuOptions {
  keyboard?: boolean;
}

export type ActionEntryLike = Omit<Partial<Entry>, 'inspection'> & {
  id: string;
  check_lines?: CheckLine[];
  inspection?: InspectionInfo | null;
};

export interface VerificationExistingAttachment {
  id: string;
  name: string;
  count?: number | null;
  count_scope?: string;
  checked_at?: string;
}

export interface VerificationInfoResponse {
  invoice_no?: string;
  invoice_date?: string;
  verification_value?: string;
  verification_value_label?: string;
  auto_save?: boolean;
  auto_available?: boolean;
  existing_inspections?: VerificationExistingAttachment[];
}

export interface VerificationFinishResult {
  state?: string;
  message?: string;
  cleanup_warning?: string;
  source_trashed?: boolean;
  replaced?: boolean;
  auto_cost?: number | string;
  inspection?: InspectionInfo | null;
  auto_save_rejected?: boolean;
  auto_state?: string;
  auto_message?: string;
  window_closed?: boolean;
}

export interface VerificationBatchItem {
  entry_id: string;
  state: string;
  auto_state?: string;
  attempts?: number;
  message?: string;
}

export interface VerificationBatchJob {
  id: string;
  done: boolean;
  completed: number;
  total: number;
  succeeded: number;
  failed: number;
  skipped: number;
  cost: number;
  items?: VerificationBatchItem[];
}

export type VerificationSaveChoice =
  | { mode: 'keep' }
  | { mode: 'replace'; replace_id: string };

export type RecognizedPaymentChoice = 'keep' | 'manual' | 'use';

export interface VerificationModalHandle {
  getFields: () => Record<string, string>;
  getSaveChoice: () => VerificationSaveChoice | null;
  isAuto: () => boolean;
  setLocked: (locked: boolean) => void;
  setStatus: (state: string, title: string, detail?: string) => void;
}

export interface BatchVerificationModalHandle {
  getSelectedEntryIds: () => string[];
  getConcurrency: () => number;
  getReplaceExisting: () => boolean;
  getRunnableCount: () => number;
  setRunning: (running: boolean) => void;
  applyJobProgress: (job: VerificationBatchJob, skippedHere: number) => void;
  setSummary: (text: string) => void;
}
