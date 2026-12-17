import { RailwayUI } from '../railway-ui';
import { HubUI } from '../hub-ui';
import { profileState, filterState, batchState } from './state';
import { $$, $, VIEW_GROUP_BY_KEY, VIEW_GROUP_BY_EXPLICIT_KEY, VIEW_GROUP_BY_MODES } from './common';
import { persistViewPreference, setProfileChipHidden } from './startup';
import { refreshEntries } from './filters';
import { renderEntries } from './entries';

export function syncGroupingControls(): void {
  const labels: Record<string, string> = { title: '抬头', profile: '报账人', tag: '标签' };
  ($$('[data-group-by]') as HTMLElement[]).forEach((button) => {
    const mode = button.dataset.groupBy || '';
    const active = filterState.groupBy === mode;
    const action = `${active ? '取消' : ''}按${labels[mode] || mode}分组`;
    button.setAttribute('aria-pressed', String(active));
    button.setAttribute('aria-label', action);
    button.dataset.tooltip = `点击${action}；右侧下拉框用于筛选`;
  });
}

export function setEntryGrouping(mode: string, { persist = true }: { persist?: boolean } = {}): void {
  if (!VIEW_GROUP_BY_MODES.includes(mode)) return;
  filterState.groupBy = mode;
  // 只有用户自己切换分组时才算显式选择，之后不再被默认规则覆盖。
  if (persist) {
    filterState.groupByExplicit = true;
    persistViewPreference(VIEW_GROUP_BY_KEY, mode);
    persistViewPreference(VIEW_GROUP_BY_EXPLICIT_KEY, '1');
  }
  syncGroupingControls();
  if (typeof RailwayUI !== 'undefined') RailwayUI.syncControls();
  // 只按报账人分组时即使只有一个报账人也保留筛选下拉，方便直接取消该分组。
  setProfileChipHidden(profileState.profiles);
  renderEntries();
}

export function toggleEntryGrouping(mode: string): void {
  setEntryGrouping(filterState.groupBy === mode ? 'none' : mode);
}

// 自绘下拉和铁路条件使用原生 select，分组、可见性与筛选状态独立。
export function syncFilterControlStates(): void {
  const fields = {
    filterTitle: filterState.activeTitle, filterProfile: filterState.profileFilter,
    filterTag: filterState.tagFilter, filterHubReview: filterState.reviewFilter,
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
    filterState.checkFilter || filterState.profileFilter || filterState.activeTitle || filterState.keyword ||
    filterState.amountMin || filterState.amountMax || filterState.dateFrom || filterState.dateTo || filterState.reviewFilter ||
    filterState.tagFilter || filterState.notesFilter || filterState.paymentCountFilter ||
    filterState.quickView !== 'all' || (typeof RailwayUI !== 'undefined' && RailwayUI.active())
  );
}

export function hasAnyFilter(): boolean {
  return !!batchState.batchFilter || hasNonBatchFilters();
}

export function resetNonBatchFilters({ keepKeyword = false }: { keepKeyword?: boolean } = {}): void {
  if (!keepKeyword) filterState.keyword = '';
  filterState.checkFilter = filterState.profileFilter = filterState.activeTitle = filterState.reviewFilter = '';
  filterState.amountMin = filterState.amountMax = filterState.dateFrom = filterState.dateTo = '';
  filterState.quickView = 'all';
  filterState.checkCategory = '';
  filterState.tagFilter = filterState.notesFilter = filterState.paymentCountFilter = '';
  if (typeof RailwayUI !== 'undefined') {
    const type = $('#filterInvoiceType') as HTMLSelectElement | null;
    if (type) type.value = '';
    RailwayUI.clearConditions();
  }
}

export function setHubReviewFilter(reviewState = ''): Promise<void> {
  filterState.reviewFilter = reviewState.trim();
  if (filterState.quickView === 'hub_needs_fix' || filterState.quickView === 'hub_updated') filterState.quickView = 'all';
  syncFilterControlStates();
  if (typeof HubUI !== 'undefined') HubUI.renderBatchBar();
  return refreshEntries();
}

export function setQuickView(v = 'all', checkCategory = ''): Promise<void> {
  filterState.quickView = v || 'all';
  filterState.checkCategory = filterState.quickView === 'warning' ? checkCategory : '';
  if (filterState.quickView === 'warning') filterState.checkFilter = '';
  if (filterState.quickView === 'hub_needs_fix') filterState.reviewFilter = 'needs_fix';
  else if (filterState.quickView === 'hub_updated') filterState.reviewFilter = 'updated';
  else if (filterState.quickView === 'all' && ['needs_fix', 'updated'].includes(filterState.reviewFilter)) filterState.reviewFilter = '';
  syncFilterControlStates();
  if (typeof HubUI !== 'undefined') HubUI.renderBatchBar();
  return refreshEntries();
}
