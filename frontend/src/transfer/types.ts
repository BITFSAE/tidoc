import type { QrReport } from '../qr-ticket';
import type { MaterialFileInfo } from '../workspace/drop';

export interface BatchScanFile {
  path: string;
  name: string;
  type: string;
  type_label?: string;
  invoice_no?: string;
  warning?: string;
}

export interface BatchScanGroup {
  key: string;
  label: string;
  invoice_no?: string;
  selected?: boolean;
  warnings?: string[];
  files: BatchScanFile[];
}

export interface BatchScanResult {
  groups: BatchScanGroup[];
  ungrouped?: BatchScanFile[];
  ignored?: BatchScanFile[];
  total_files: number;
  invoice_pdf_count?: number;
  invoice_xml_only_count?: number;
  matched_xml_count?: number;
}

export interface BatchImportPreviewOptions {
  fromEntry?: { profileId: string; batchId: string };
  pendingMaterialInfos?: MaterialFileInfo[];
  qrReport?: QrReport | null;
  cleanupPaths?: string[];
}

export interface BatchPreviewGroup {
  key: string;
  label: string;
  selected: boolean;
  created: boolean;
  error: string;
  existingEntryId: string;
  existingBatchReimbursed: boolean;
  existingBatchReimbDate: string;
  warnings: string[];
  files: BatchScanFile[];
}

export interface CreatedBatchEntry {
  group?: string;
  label?: string;
  entry_id?: string;
  id?: string;
  invoice_no?: string;
}

export interface BatchCreateFailure {
  key?: string;
  group?: string;
  code?: string;
  error?: string;
  existing_entry_id?: string;
  existing_batch_id?: string;
  existing_batch_name?: string;
  existing_batch_archived?: boolean;
  existing_batch_reimbursed?: boolean;
  existing_batch_reimbursement_date?: string;
  invoice_no?: string;
}

export interface BatchCreateResponse {
  created?: number;
  entry_ids?: string[];
  created_entries?: CreatedBatchEntry[];
  failed?: BatchCreateFailure[];
}

export interface PreviewFileListItem {
  path: string;
  name: string;
  typeLabel: string;
  extraWarning?: string;
  warning?: string;
}

export interface BatchPreviewFormState {
  profileId: string;
  batchId: string;
  newBatchName: string;
  schemeId: string | null;
  groups: BatchPreviewGroup[];
}

export interface SummaryEntry {
  invoice_no?: string;
  seller?: string;
  total?: string | number | null;
  status?: string;
}

export interface SummaryResponse {
  count?: number;
  total?: string | number;
  by_title?: Record<string, number>;
  entries?: SummaryEntry[];
}

export interface BindleTransferField {
  key?: string;
  field_key?: string;
  label?: string;
  record_count?: number;
  count?: number;
}

export interface BindleTransferPreview {
  ask_fields?: BindleTransferField[];
}

export interface ExportOutputItem {
  path: string;
}

export interface ExportPendingHandle {
  mask: HTMLElement;
  close?: () => void;
}

export type ExportFormatId = 'bindle' | 'excel' | 'archive';

export interface ExportFormatSpec {
  id: ExportFormatId;
  label: string;
  suffix: string;
  tail: string;
  help: string;
}

export interface ExportFormatChoiceState extends ExportFormatSpec {
  checked: boolean;
  fileName: string;
}

export interface ExportChosenFormat {
  id: ExportFormatId;
  fileName: string;
}

export interface ExportDialogSelection {
  chosenFormats: ExportChosenFormat[];
  askFields: string[];
}
