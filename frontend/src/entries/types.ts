import type {
  Batch,
  BatchStats,
  CheckLine,
  CheckStatus,
  Diagnostic,
  Entry,
  EntryAttachment,
  EntryBatchMembership,
  EntryBatchSummary,
  EntryFieldValue,
  EntryFields,
  EntryItem,
  EntryStatus,
  HubEntryLink,
  MaterialRole,
  Profile,
  RailwayMetadata,
  ReimbursementStage,
} from '../api';
import type { RailwayEntry } from '../railway-ui';

export type {
  Batch,
  BatchStats,
  CheckLine,
  CheckStatus,
  Diagnostic,
  Entry,
  EntryAttachment,
  EntryBatchMembership,
  EntryBatchSummary,
  EntryFieldValue,
  EntryFields,
  EntryItem,
  EntryStatus,
  HubEntryLink,
  MaterialRole,
  Profile,
  RailwayMetadata,
  ReimbursementStage,
};

export interface InspectionInfo {
  files?: number;
  count?: number | null;
  count_scope?: string;
  checked_at?: string;
  invoice_no?: string;
  [key: string]: unknown;
}

export type WorkspaceBatch = Partial<Batch> & {
  id: string;
  name: string;
  note?: string;
  archived?: boolean;
  reimbursement_stage?: ReimbursementStage | string;
  reimbursement_date?: string;
  reimbursement_note?: string;
  entry_notes?: Record<string, string>;
  stats?: Partial<BatchStats>;
};

export type WorkspaceEntryBatch = (EntryBatchSummary | EntryBatchMembership) & {
  reimbursement_note?: string;
};

export type WorkspaceEntry = Omit<Partial<Entry>, 'inspection'> & {
  id: string;
  profile_name?: string;
  check_lines?: CheckLine[];
  inspection?: InspectionInfo | null;
  batches?: WorkspaceEntryBatch[];
  title_profile?: Record<string, any> | null;
};

export interface ArchivedSearchMatches {
  keyword?: string;
  matched_with_filters?: number;
  matched_keyword_only?: number;
}

export interface EntrySelectionGroup {
  key: string;
  items: WorkspaceEntry[];
  meta: HTMLElement;
  button: HTMLButtonElement;
  toggle: HTMLButtonElement;
  content: HTMLElement;
  collapseKey: string;
  collapsed: boolean;
  size: number;
  selectedCount: number;
}

export interface SortedCheckLine extends CheckLine {
  index: number;
}

export interface EntryCardOwnerBadge {
  id: string;
  name: string;
  tooltip: string;
}

export interface EntryCardBatchBadge {
  id: string;
  name: string;
  archived: boolean;
  shared: boolean;
  reimbursed: boolean;
  tooltip: string;
  sharedIcon: string;
  reimbIcon: string;
}

export interface EntryCardCheckBadge {
  kind: 'warning' | 'other';
  status: string;
  label: string;
  tooltip: string;
}

export type EntryCardAction =
  | 'detail'
  | 'hub-approve'
  | 'hub-return'
  | 'invoice'
  | 'paid'
  | 'pay'
  | 'inspect'
  | 'physical';

export type AttachmentCardAction = 'invoice' | 'pay' | 'physical' | 'inspect';

export interface EntryCardViewModel {
  id: string;
  railway: boolean;
  railwayEntry: RailwayEntry;
  titleClass: string;
  selected: boolean;
  ariaLabel: string;
  titleTooltip: string;
  showTitleDot: boolean;
  hasTitle: boolean;
  itemTitle: string;
  owner: EntryCardOwnerBadge | null;
  hasBatches: boolean;
  batchBadges: EntryCardBatchBadge[];
  hubBadgeHtml: string;
  checkBadge: EntryCardCheckBadge | null;
  hasManualChanges: boolean;
  modifiedTooltip: string;
  ocrPending: boolean;
  sellerText: string;
  sellerTooltip: string;
  invoiceNoText: string;
  invoiceDateText: string;
  createdAtText: string;
  notesCur: string;
  tags: string[];
  batchNote: string;
  hubCardNoteHtml: string;
  totalText: string;
  paidDiff: boolean;
  paidCur: string;
  paidText: string;
  reimbLocked: boolean;
  hasInvoice: boolean;
  invoiceTooltip: string;
  showPaidAction: boolean;
  paidTooltip: string;
  showPayAction: boolean;
  hasPayment: boolean;
  paymentCount: number;
  payTooltip: string;
  showInspectAction: boolean;
  hasInspection: boolean;
  inspectTooltip: string;
  inspectionBadgeHtml: string;
  onlineVerify: boolean;
  customActions: { id: string; label: string; count: number; title: string }[];
  showPhysicalAction: boolean;
  hasPhysical: boolean;
  physicalTooltip: string;
  showHubApprove: boolean;
  showHubReturn: boolean;
  pencilIconHtml: string;
  noteIconHtml: string;
}

export interface EntryCardHandlers {
  onCardClick: (card: HTMLElement, shiftKey: boolean) => void;
  onCardFocus: (card: HTMLElement) => void;
  onCardKeydown: (ev: KeyboardEvent) => void;
  onCardContextMenu: (ev: MouseEvent) => void;
  onCardDrop: (ev: DragEvent) => void | Promise<void>;
  onOwnerClick: () => void;
  onOcrClick: () => void;
  onCheckClick: (ev: MouseEvent) => void;
  onBatchClick: () => void;
  onCardAction: (action: EntryCardAction, button: HTMLElement | null) => void | Promise<void>;
  onAttachmentContextMenu: (action: AttachmentCardAction) => void | Promise<void>;
  onCustomMaterial: (roleId: string, action: 'add' | 'open') => Promise<void>;
  onLockedAction: () => void;
  onMount: (card: HTMLElement, right: HTMLElement, main: HTMLElement) => void;
  onUpdate?: (card: HTMLElement, right: HTMLElement, main: HTMLElement) => void;
  onUnmount?: (card: HTMLElement, id: string) => void;
}

export interface EntryCardItem {
  id: string;
  entry: WorkspaceEntry;
  model: EntryCardViewModel;
  handlers: EntryCardHandlers;
}

export interface EntryGroupViewModel {
  key: string;
  name: string;
  titleClass: string;
  collapseKey: string;
  collapsed: boolean;
  contentId: string;
  items: EntryCardItem[];
  entries: WorkspaceEntry[];
  size: number;
  totalText: string;
  readyCount: number;
  refundCount: number;
  selectedCount: number;
}

export interface EntryGroupHandlers {
  onSelectGroup: (group: EntrySelectionGroup) => void;
  onToggleGroup: (group: EntrySelectionGroup) => void;
  onRegisterGroup: (group: EntrySelectionGroup) => void;
  onUnregisterGroup: (group: EntrySelectionGroup) => void;
}

export interface ArchivedMatchBarModel {
  inEmpty: boolean;
  mode: 'keep' | 'clear';
  count: number;
  keyword: string;
}

export interface EntryStatsPersonModel {
  profileId: string;
  label: string;
  count: number;
  totalText: string;
  incomplete: number;
  active: boolean;
}

export interface EntryStatsViewModel {
  batch: WorkspaceBatch | null;
  batchStage: ReimbursementStage;
  batchReimbursed: boolean;
  batchDatePart: string;
  batchTitle: string;
  checkCircleIconHtml: string;
  noteIconHtml: string;
  entryCount: number;
  totalText: string;
  paidSum: number;
  paidText: string;
  modifiedCount: number;
  refundFees: number;
  refundFeesText: string;
  batchNote: string;
  byPerson: EntryStatsPersonModel[];
}

export type EntryEmptyKind =
  | 'archived-filtered'
  | 'archived-empty'
  | 'active-all-archived'
  | 'warning-all-reviewed'
  | 'filtered-empty'
  | 'initial-empty';

export interface EntryEmptyStateViewModel {
  kind: EntryEmptyKind;
  title: string;
  subtitle: string;
  actionLabel: string;
  archivedMatch: ArchivedMatchBarModel | null;
}
