import { replaceSelection } from './selection';
import { createVNode, render } from 'vue';
import { RailwayUI, type RailwayEntry } from '../railway-ui';
import { HubUI } from '../hub-ui';
import type { TidocBatch } from '../hub/types';
import EntryEmptyState from '../entries/EntryEmptyState.vue';
import EntryStatsBar from '../entries/EntryStatsBar.vue';
import type {
  ArchivedMatchBarModel,
  ArchivedSearchMatches,
  EntryEmptyKind,
  EntryEmptyStateViewModel,
  EntryStatsPersonModel,
  EntryStatsViewModel,
  WorkspaceBatch,
  WorkspaceEntry,
} from '../entries/types';
import { filterState, entryState, batchState } from './state';
import { $, uiIcon, fmtMoney, iconNote } from './common';
import { syncHorizontalScrollers } from './startup';
import { ARCHIVED_BATCH_ID, actualBatchId, inArchivedShelf, refreshEntries } from './filters';
import { focusBatch, openBatchReimbursementDialog } from './batches';
import { clearAllFilters } from './events';
import { openNewEntry } from './create';
import { batchReimbStage, entryHasManualChanges } from './entryRules';
import { syncFilterControlStates, hasNonBatchFilters, hasAnyFilter, resetNonBatchFilters, setQuickView } from './viewFilters';

interface CheckCategoryCounts {
  reviewed?: number;
  [key: string]: number | undefined;
}

export function jumpToArchivedMatches(mode: 'keep' | 'clear'): void {
  replaceSelection();
  if (mode === 'clear') resetNonBatchFilters({ keepKeyword: true });
  focusBatch(ARCHIVED_BATCH_ID);
}

export function buildArchivedMatchBarModel(
  matches: ArchivedSearchMatches | null | undefined,
  { inEmpty = false }: { inEmpty?: boolean } = {},
): ArchivedMatchBarModel | null {
  if (!matches || inArchivedShelf()) return null;
  const kw = (matches.keyword || (filterState.keyword || '')).trim();
  if (!kw) return null;
  const withFilters = Number(matches.matched_with_filters || 0);
  const keywordOnly = Number(matches.matched_keyword_only || 0);
  if (withFilters <= 0 && keywordOnly <= 0) return null;
  return {
    inEmpty,
    mode: withFilters > 0 ? 'keep' : 'clear',
    count: withFilters > 0 ? withFilters : keywordOnly,
    keyword: kw,
  };
}

function buildEntryStatsModel(): EntryStatsViewModel {
  const entries: WorkspaceEntry[] = entryState.entries;
  const batches: WorkspaceBatch[] = batchState.batches;
  const currentBatch = batchState.currentBatch as WorkspaceBatch | null;
  let sum = 0;
  let paidSum = 0;
  let modifiedCount = 0;
  entries.forEach((entry) => {
    sum += Math.round((Number(entry.total) || 0) * 100);
    const paid = Number(entry.fields?.paid_amount?.current);
    paidSum += isNaN(paid) ? 0 : Math.round(paid * 100);
    if (entryHasManualChanges(entry)) modifiedCount++;
  });
  const activeBatch = actualBatchId();
  const batch = activeBatch ? (currentBatch || batches.find((item) => item.id === activeBatch) || null) : null;
  const batchStage = batchReimbStage(batch);
  const batchReimbursed = batchStage === 'reimbursed';
  const batchDatePart = batchReimbursed && batch?.reimbursement_date ? ` · ${batch.reimbursement_date}` : '';
  let batchTitle = '';
  if (batch) {
    const shared = typeof HubUI !== 'undefined' && HubUI.isConnected()
      ? HubUI.batchInfo(batch as unknown as TidocBatch)
      : null;
    const tipParts = batchReimbursed
      ? ['整批已报销（点击查看或撤回）']
      : ['点击标为已报销或查看记录'];
    if (batchReimbursed && batch.reimbursement_date) tipParts.push(`日期 ${batch.reimbursement_date}`);
    if (batchReimbursed && batch.reimbursement_note) tipParts.push(batch.reimbursement_note);
    if (shared?.state === 'error') tipParts.push('最近同步失败，显示上次已同步进度');
    if (shared?.reimbursement_needs_upgrade) tipParts.push('当前服务端较旧，未支持共享进度同步');
    batchTitle = tipParts.join(' · ');
  }
  const refundFees = typeof RailwayUI !== 'undefined' ? RailwayUI.feeTotal(entries as unknown as RailwayEntry[]) : 0;
  const byPersonRows = batch?.stats?.by_person || [];
  const profileValue = filterState.profileFilter || '';
  const byPerson: EntryStatsPersonModel[] = byPersonRows.map((person) => {
    const active = profileValue === person.profile_id;
    const duplicate = byPersonRows.some((other) => other !== person && other.name === person.name);
    const label = duplicate && person.reviewer ? `${person.name} · ${person.reviewer}` : person.name;
    return {
      profileId: person.profile_id,
      label,
      count: person.count,
      totalText: fmtMoney(person.total),
      incomplete: person.incomplete || 0,
      active,
    };
  });
  return {
    batch,
    batchStage,
    batchReimbursed,
    batchDatePart,
    batchTitle,
    checkCircleIconHtml: uiIcon('checkCircle', 12),
    noteIconHtml: iconNote(11),
    entryCount: entries.length,
    totalText: fmtMoney(sum / 100),
    paidSum,
    paidText: fmtMoney(paidSum / 100),
    modifiedCount,
    refundFees,
    refundFeesText: fmtMoney(refundFees),
    batchNote: batch?.note || '',
    byPerson,
  };
}

export function updateListSummary(): void {
  const model = buildEntryStatsModel();
  const stats = $('#stats') as HTMLElement | null;
  if (stats) {
    render(
      createVNode(EntryStatsBar, {
        model,
        onOpenReimbursement: (batch: WorkspaceBatch) => {
          void openBatchReimbursementDialog(batch as Parameters<typeof openBatchReimbursementDialog>[0]);
        },
        onToggleProfile: (profileId: string) => {
          void toggleStatsProfile(profileId);
        },
      }),
      stats,
    );
  }
  if (typeof HubUI !== 'undefined' && typeof HubUI.renderBatchBar === 'function') HubUI.renderBatchBar();
  syncHorizontalScrollers();
}

export function toggleStatsProfile(profileId: string): Promise<void> {
  filterState.profileFilter = filterState.profileFilter === profileId ? '' : profileId;
  syncFilterControlStates();
  return refreshEntries();
}

function buildEmptyStateModel(): EntryEmptyStateViewModel {
  const hasFilter = hasAnyFilter();
  const hasNonBatchFilter = hasNonBatchFilters();
  const batches: WorkspaceBatch[] = batchState.batches;
  const hasArchivedEntries = batches.some((batch) => batch.archived && (batch.stats?.count || 0) > 0);
  const checkCategoryCounts = filterState.checkCategoryCounts as CheckCategoryCounts | null;
  const archivedMatch = buildArchivedMatchBarModel(entryState.archivedSearchMatches as ArchivedSearchMatches | null, { inEmpty: true });

  if (inArchivedShelf()) {
    if (hasNonBatchFilter) {
      return {
        kind: 'archived-filtered',
        title: '没有匹配的条目',
        subtitle: '清掉一些筛选，或换个关键词、抬头。',
        actionLabel: '清空筛选',
        archivedMatch,
      };
    }
    return {
      kind: 'archived-empty',
      title: '还没有归档条目',
      subtitle: '批次归档后，其中的条目会放在这里。',
      actionLabel: '返回在办',
      archivedMatch,
    };
  }
  if (!hasFilter && hasArchivedEntries) {
    return {
      kind: 'active-all-archived',
      title: '在办没有条目',
      subtitle: '当前要处理的条目都已完成批次并归档；可到「已归档」查看或恢复。',
      actionLabel: '查看已归档',
      archivedMatch,
    };
  }
  if (filterState.quickView === 'warning' && !filterState.checkCategory && checkCategoryCounts?.reviewed) {
    return {
      kind: 'warning-all-reviewed',
      title: '提醒都已核对',
      subtitle: '核对过的条目在「已核对」里，可以随时撤销。',
      actionLabel: '查看已核对',
      archivedMatch,
    };
  }
  if (hasFilter) {
    return {
      kind: 'filtered-empty',
      title: '没有匹配的条目',
      subtitle: '清掉一些筛选，或换个关键词、抬头。',
      actionLabel: '清空筛选',
      archivedMatch,
    };
  }
  return {
    kind: 'initial-empty',
    title: '还没有报账条目',
    subtitle: '上传一张发票，开始整理报账凭证。',
    actionLabel: '新建第一条',
    archivedMatch,
  };
}

function handleEmptyStateAction(kind: EntryEmptyKind): void {
  if (kind === 'archived-filtered' || kind === 'filtered-empty') clearAllFilters();
  else if (kind === 'archived-empty') focusBatch('');
  else if (kind === 'active-all-archived') focusBatch(ARCHIVED_BATCH_ID);
  else if (kind === 'warning-all-reviewed') void setQuickView('warning', 'reviewed');
  else openNewEntry();
}

export function renderEmptyState(): void {
  const emptyBox = $('#emptyState') as HTMLElement | null;
  if (!emptyBox) return;
  const model = buildEmptyStateModel();
  render(
    createVNode(EntryEmptyState, {
      model,
      onAction: handleEmptyStateAction,
      onJumpArchived: jumpToArchivedMatches,
    }),
    emptyBox,
  );
}
