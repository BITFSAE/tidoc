import type {
  Diagnostic,
  EntryStatus,
  CheckStatus,
  InvoiceType,
  EntryFields,
  EntryItem,
  CheckLine,
  InspectionInfo,
  EntryAttachment,
  FieldHistoryItem,
  EntryBatchSummary,
  RailwayMetadata,
  MaterialRole,
  Completeness,
  HubEntryLink,
} from './common';
import type { SchemaField, TitleProfile, SchemeManifest, SchemeDefinition } from './adapters';

export interface EntryAdapterSource {
  definition?: {
    manifest?: SchemeManifest;
    fields?: SchemaField[];
  };
  extension_values?: Array<{ field_id: string; value: unknown }>;
}

export interface EntryExtensionHistoryItem {
  kind: string;
  changed_at: string;
}

export interface EntryAdapterSnapshot {
  id: string;
  invoice_no?: string;
  invoice_type?: string;
  scheme_id?: string | null;
  scheme_revision_id?: string | null;
  material_roles?: MaterialRole[];
  role_counts?: Record<string, number>;
  attachments?: EntryAttachment[];
  diagnostics?: Diagnostic[];
  batches?: Array<{ id: string; name: string }>;
  adapter?: {
    scheme_name?: string;
    revision_id?: string;
    definition?: SchemeDefinition | Record<string, unknown> | null;
  };
  adapter_sources?: EntryAdapterSource[];
  extension_history?: Array<EntryExtensionHistoryItem | Record<string, unknown>>;
}

export interface Entry {
  id: string;
  profile_id: string;
  title: string;
  invoice_no: string;
  invoice_date: string;
  seller: string;
  seller_tax_id: string;
  recognition_data?: string;
  total: string;
  buyer_name: string;
  buyer_tax_id: string;
  category: string;
  tags: string[];
  status: EntryStatus | string;
  check_status: CheckStatus | string;
  check_message: string;
  check_lines: CheckLine[];
  check_open: string[];
  source: string;
  recognition_version?: string;
  recognition_fingerprint?: string;
  scheme_id: string | null;
  scheme_revision_id: string | null;
  title_profile_id: string;
  status_engine_version?: string;
  created_at: string;
  updated_at: string;
  invoice_type: InvoiceType | string;
  railway: RailwayMetadata;
  fields: EntryFields;
  inspection: InspectionInfo | null;
  batches: EntryBatchSummary[];
  adapter_sources: EntryAdapterSource[];
  has_invoice: boolean;
  has_payment: boolean;
  has_physical: boolean;
  has_inspection: boolean;
  completeness: Completeness;
  diagnostics: Diagnostic[];
  paid_required: boolean;
  modified_fields: string[];
  hub: HubEntryLink | null;
  ocr_pending?: boolean;
  ocr_recognized?: boolean;
  attachment_count?: number;
  attachment_types?: Record<string, number>;
  role_counts?: Record<string, number>;
  invoice_recognition_state?: string;
  invoice_recognition_outdated?: boolean;
  extension_values?: Record<string, unknown>;
  historical_extension_values?: Array<Record<string, unknown>>;
  title_profile?: TitleProfile | null;
  material_roles?: MaterialRole[];
  verification_visible?: boolean;
  items?: EntryItem[];
  attachments?: EntryAttachment[];
  history?: FieldHistoryItem[];
  batch_id?: string | null;
  batch_name?: string;
  adapter?: {
    scheme_name: string;
    revision_id: string;
    definition: SchemeDefinition | Record<string, unknown> | null;
  };
  extension_history?: Array<EntryExtensionHistoryItem | Record<string, unknown>>;
}

export interface EntryDetail extends Entry {
  items: EntryItem[];
  attachments: EntryAttachment[];
  history: FieldHistoryItem[];
  batch_id: string | null;
  batch_name: string;
}

export interface EntryFilters {
  title?: string;
  scheme_id?: string;
  profile_id?: string;
  hub_review_state?: string;
  hub_server_url?: string;
  hub_space_id?: string;
  hub_owner_user_id?: string;
  status?: EntryStatus | string;
  check_status?: CheckStatus | string;
  category?: string;
  seller?: string;
  invoice_type?: InvoiceType | 'all' | string;
  passenger_name?: string;
  railway_business_type?: string;
  departure_station?: string;
  arrival_station?: string;
  travel_date_from?: string;
  travel_date_to?: string;
  train_number?: string;
  keyword?: string;
  date_from?: string;
  date_to?: string;
  modified_only?: boolean;
  has_notes?: boolean | 'yes' | 'no' | '';
  payment_count?: 'none' | 'multiple' | string;
  tags?: string | string[];
  batch_id?: string;
  not_in_batch_id?: string;
  exclude_batch_id?: string;
  unbatched?: boolean;
  unbatched_only?: boolean;
  active_only?: boolean;
  archived_only?: boolean;
  amount_min?: string | number;
  amount_max?: string | number;
  sort?: string;
  sort_dir?: 'asc' | 'desc' | string;
  ocr_pending?: boolean;
  ocr_recognized?: boolean;
  [key: string]: unknown;
}

export interface CreateEntryArgs {
  profileId: string;
  title?: string | null;
  xmlPath?: string | null;
  pdfPath?: string | null;
  paymentPaths?: string[] | null;
  inspectionPath?: string | null;
  status?: EntryStatus | string | null;
  physicalPaths?: string[] | null;
  schemeId?: string | null;
  batchId?: string | null;
  paymentAiJobId?: string | null;
}
