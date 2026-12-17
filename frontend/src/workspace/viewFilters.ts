import { RailwayUI } from '../railway-ui';
import { HubUI } from '../hub-ui';
import { State } from './state';
import { $$, $, VIEW_GROUP_BY_KEY, VIEW_GROUP_BY_EXPLICIT_KEY, VIEW_GROUP_BY_MODES } from './common';
import { persistViewPreference, setProfileChipHidden } from './startup';
import { refreshEntries } from './filters';
import { renderEntries } from './entries';

export function syncGroupingControls(): void {
  const labels: Record<string, string> = { title: '抬头', profile: '报账人', tag: '标签' };
  ($$('[data-group-by]') as HTMLElement[]).forEach((button) => {
    const mode = button.dataset.groupBy || '';
    const active = State.groupBy === mode;
    const action = `${active ? '取消' : ''}按${labels[mode] || mode}分组`;
    button.setAttribute('aria-pressed', String(active));
    button.setAttribute('aria-label', action);
    button.dataset.tooltip = `点击${action}；右侧下拉框用于筛选`;
  });
}

export function setEntryGrouping(mode: string, { persist = true }: { persist?: boolean } = {}): void {
  if (!VIEW_GROUP_BY_MODES.includes(mode)) return;
  State.groupBy = mode;
  // 只有用户自己切换分组时才算显式选择，之后不再被默认规则覆盖。
  if (persist) {
    State.groupByExplicit = true;
    persistViewPreference(VIEW_GROUP_BY_KEY, mode);
    persistViewPreference(VIEW_GROUP_BY_EXPLICIT_KEY, '1');
  }
  syncGroupingControls();
  if (typeof RailwayUI !== 'undefined') RailwayUI.syncControls();
  // 只按报账人分组时即使只有一个报账人也保留筛选下拉，方便直接取消该分组。
  setProfileChipHidden(State.profiles);
  renderEntries();
}

export function toggleEntryGrouping(mode: string): void {
  setEntryGrouping(State.groupBy === mode ? 'none' : mode);
}

// 自绘下拉和铁路条件使用原生 select，分组、可见性与筛选状态独立。
export function syncFilterControlStates(): void {
  const fields = {
    filterTitle: State.activeTitle, filterProfile: State.profileFilter,
    filterTag: State.tagFilter, filterHubReview: State.reviewFilter,
  };
  for (const [id, value] of Object.entries(fields)) {
    document.getElementById(id)?.closest('.chip-select')?.classList.toggle('is-filtered', !!value);
  }
  syncGroupingControls();
  if (typeof RailwayUI !== 'undefined') RailwayUI.syncControls();
  const clearButton = $('#clearFilters') as HTMLButtonElement | null;
  if (clearButton) clearButton.disabled = !hasAnyFilter();
}

export function hasNonBatchFilters(): boolean {
  return !!(
    State.checkFilter || State.profileFilter || State.activeTitle || State.keyword ||
    State.amountMin || State.amountMax || State.dateFrom || State.dateTo || State.reviewFilter ||
    State.tagFilter || State.notesFilter || State.paymentCountFilter ||
    State.quickView !== 'all' || (typeof RailwayUI !== 'undefined' && RailwayUI.active())
  );
}

export function hasAnyFilter(): boolean {
  return !!State.batchFilter || hasNonBatchFilters();
}

export function resetNonBatchFilters({ keepKeyword = false }: { keepKeyword?: boolean } = {}): void {
  if (!keepKeyword) State.keyword = '';
  State.checkFilter = State.profileFilter = State.activeTitle = State.reviewFilter = '';
  State.amountMin = State.amountMax = State.dateFrom = State.dateTo = '';
  State.quickView = 'all';
  State.checkCategory = '';
  State.tagFilter = State.notesFilter = State.paymentCountFilter = '';
  if (typeof RailwayUI !== 'undefined') {
    const type = $('#filterInvoiceType') as HTMLSelectElement | null;
    if (type) type.value = '';
    RailwayUI.clearConditions();
  }
}

export function setHubReviewFilter(reviewState = ''): Promise<void> {
  State.reviewFilter = reviewState.trim();
  if (State.quickView === 'hub_needs_fix' || State.quickView === 'hub_updated') State.quickView = 'all';
  syncFilterControlStates();
  if (typeof HubUI !== 'undefined') HubUI.renderBatchBar();
  return refreshEntries();
}

export function setQuickView(v = 'all', checkCategory = ''): Promise<void> {
  State.quickView = v || 'all';
  State.checkCategory = State.quickView === 'warning' ? checkCategory : '';
  if (State.quickView === 'warning') State.checkFilter = '';
  if (State.quickView === 'hub_needs_fix') State.reviewFilter = 'needs_fix';
  else if (State.quickView === 'hub_updated') State.reviewFilter = 'updated';
  else if (State.quickView === 'all' && ['needs_fix', 'updated'].includes(State.reviewFilter)) State.reviewFilter = '';
  syncFilterControlStates();
  if (typeof HubUI !== 'undefined') HubUI.renderBatchBar();
  return refreshEntries();
}
