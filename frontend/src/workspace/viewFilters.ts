import { railwayBarState } from '../railway/state';
import { RailwayUI } from '../railway-ui';
import { HubUI } from '../hub-ui';
import { filterState, batchState } from './state';
import { VIEW_GROUP_BY_KEY, VIEW_GROUP_BY_EXPLICIT_KEY, VIEW_GROUP_BY_MODES } from './common';
import { persistViewPreference } from './startup';
import { refreshEntries } from './filters';
import { renderEntries } from './entries';

export function setEntryGrouping(mode: string, { persist = true }: { persist?: boolean } = {}): void {
  if (!VIEW_GROUP_BY_MODES.includes(mode)) return;
  filterState.groupBy = mode;
  // 只有用户自己切换分组时才算显式选择，之后不再被默认规则覆盖。
  if (persist) {
    filterState.groupByExplicit = true;
    persistViewPreference(VIEW_GROUP_BY_KEY, mode);
    persistViewPreference(VIEW_GROUP_BY_EXPLICIT_KEY, '1');
  }
  if (typeof RailwayUI !== 'undefined') RailwayUI.syncControls();
  renderEntries();
}

export function toggleEntryGrouping(mode: string): void {
  setEntryGrouping(filterState.groupBy === mode ? 'none' : mode);
}

// 筛选范围改变后校准铁路排序，按钮外观由工具栏直接绑定。
export function syncFilterControlStates(): void {
  if (typeof RailwayUI !== 'undefined') RailwayUI.syncControls();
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
  railwayBarState.invoiceType = '';
  if (typeof RailwayUI !== 'undefined') RailwayUI.clearConditions();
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
