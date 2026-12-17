<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { HubUI } from '../hub-ui';
import { RailwayUI } from '../railway-ui';
import { deriveRailwayDisplayState, railwayBarState } from '../railway/state';
import RailwayFiltersBar from '../railway/RailwayFiltersBar.vue';
import { filterState, selectionState } from './state';
import { VIEW_SORT_KEY, VIEW_SORT_DIR_KEY } from './common';
import { filterOptionsState, invoiceCloudOcrVisible, persistViewPreference } from './startup';
import { dateRangeOf, refreshEntries, SORT_DEFAULT_DIR, sortDirLabel, syncSortDirButton } from './filters';
import { focusEntryCard, hasAnyFilter, toggleEntryGrouping, syncFilterControlStates, setQuickView } from './entries';
import { clearAllFilters } from './events';

const expanded = ref(false);
const keyword = ref<HTMLInputElement>();

onMounted(() => {
  filterOptionsState.toolbarMounted = true;
});

onBeforeUnmount(() => {
  filterOptionsState.toolbarMounted = false;
  cancelSearch();
});

const hasDates = computed(() => !!(filterState.dateFrom || filterState.dateTo));
const hasAmounts = computed(() => !!(filterState.amountMin || filterState.amountMax));
const hasAdvanced = computed(() => hasDates.value || hasAmounts.value || !!(
  filterState.checkFilter || filterState.notesFilter || filterState.paymentCountFilter || filterState.trainFilter
));

const railwayDisplay = computed(() => deriveRailwayDisplayState(filterState));
const showRailwayFilters = computed(() => (
  railwayDisplay.value.filtersEligible
  && (railwayBarState.invoiceType === 'railway' || expanded.value || railwayDisplay.value.hasConditions)
));
const keywordPlaceholder = computed(() => (
  railwayDisplay.value.available
    ? '搜索姓名、车站、车次、发票号、金额、备注、物资'
    : '搜索发票号、销售方、金额、备注、物资'
));
const isProfileChipHidden = computed(() => (
  filterOptionsState.profileChipHidden && !filterState.profileFilter && filterState.groupBy !== 'profile'
));
const isTagChipHidden = computed(() => (
  filterOptionsState.tagChipHidden && !filterState.tagFilter && filterState.groupBy !== 'tag'
));
const currentSortDirLabel = computed(() => sortDirLabel(filterState.sortField, filterState.sortDir));
const isHubConnected = computed(() => typeof HubUI !== 'undefined' && typeof HubUI.isConnected === 'function' && HubUI.isConnected());

function isOptionHidden(allowed: string[] | null, value: string, current: string): boolean {
  return allowed !== null && !current && !allowed.includes(value);
}

function isRange(range: string) {
  const [from, to] = dateRangeOf(range);
  return from === filterState.dateFrom && to === filterState.dateTo;
}
function setAmount(event: Event, key: 'amountMin' | 'amountMax') {
  // 金额保留用户输入的十进制文本，交给后端解析。
  filterState[key] = (event.target as HTMLInputElement).value;
  queueSearch();
}
let pending: number | undefined;

function cancelSearch() {
  window.clearTimeout(pending);
  pending = undefined;
}

function relist() {
  cancelSearch();
  syncFilterControlStates();
  return refreshEntries();
}

function queueSearch() {
  syncFilterControlStates();
  cancelSearch();
  pending = window.setTimeout(relist, 220);
}

async function focusResults(event: KeyboardEvent) {
  if (event.isComposing || !['Enter', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault();
  if (pending !== undefined) await relist();
  focusEntryCard(selectionState.focusedEntryId);
}

function clearSearch() {
  if (!keyword.value) return;
  filterState.keyword = '';
  relist();
  keyword.value.focus();
}

function applyRange(range: string) {
  [filterState.dateFrom, filterState.dateTo] = dateRangeOf(range);
  relist();
}

function changeCheck() {
  filterState.quickView = 'all';
  filterState.checkCategory = '';
  HubUI.renderBatchBar();
  relist();
}

function changeReview() {
  if (filterState.quickView === 'hub_needs_fix' || filterState.quickView === 'hub_updated') {
    filterState.quickView = 'all';
  }
  HubUI.renderBatchBar();
  relist();
}

function changeInvoiceType() {
  if (railwayBarState.invoiceType === 'general') {
    RailwayUI.clearConditions();
    if (filterState.groupBy === 'passenger' || filterState.groupBy === 'corridor') filterState.groupBy = 'none';
  }
  relist();
}

function clearRailwayFilters() {
  RailwayUI.clearConditions();
  relist();
}

function clearAll() {
  cancelSearch();
  railwayBarState.invoiceType = '';
  clearAllFilters();
}

function changeSort(event: Event) {
  const field = (event.target as HTMLSelectElement).value;
  filterState.sortField = field;
  persistViewPreference(VIEW_SORT_KEY, field);
  changeDirection(SORT_DEFAULT_DIR[field] || 'desc');
}

function changeDirection(direction: 'asc' | 'desc') {
  filterState.sortDir = direction;
  persistViewPreference(VIEW_SORT_DIR_KEY, direction);
  syncSortDirButton();
  relist();
}

function toggleAdvanced() {
  expanded.value = !expanded.value;
}

function blurSelect(event: Event) {
  const select = event.target;
  if (select instanceof HTMLSelectElement && select.matches('.chip-select select, .sort-chip select')) {
    requestAnimationFrame(() => select.blur());
  }
}

function stepPreset(event: KeyboardEvent) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  const group = event.currentTarget as HTMLElement;
  const buttons = [...group.querySelectorAll<HTMLButtonElement>('[data-view]:not(.hidden)')];
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (index < 0 || buttons.length < 2) return;
  event.preventDefault();
  const next = buttons[(index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length];
  next.focus();
  next.click();
}
</script>

<template>
  <div class="toolbar" id="toolbar" @change="blurSelect">
    <div class="toolbar-query-row">
      <div class="search" :class="{ 'is-filtered': !!filterState.keyword }">
        <svg class="search-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
        <input id="filterKeyword" v-model="filterState.keyword" ref="keyword" @input="queueSearch" @keydown="focusResults" type="search" :placeholder="keywordPlaceholder" autocomplete="off"/>
        <button type="button" id="searchClear" @click="clearSearch()" class="search-clear" :class="{ hidden: !filterState.keyword }" aria-label="清除搜索" title="清除搜索">
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
        <kbd id="searchKbd" :hidden="!!filterState.keyword" title="按 / 搜索，按 ? 查看常用快捷键">/</kbd>
      </div>

      <div class="quick-chips" id="quickChips" aria-label="筛选与分组">
        <div class="chip-select" :class="{ hidden: !railwayDisplay.showTypeChip, 'is-filtered': !!railwayBarState.invoiceType }" id="invoiceTypeChip">
          <span class="chip-label">类型</span>
          <select id="filterInvoiceType" v-model="railwayBarState.invoiceType" @change="changeInvoiceType" aria-label="票据类型">
            <option value="">全部</option>
            <option value="general">普通发票</option>
            <option value="railway">铁路客票</option>
          </select>
        </div>
        <div class="chip-select chip-split title-filter-chip" :class="{ 'is-filtered': !!filterState.activeTitle, 'has-custom-title': filterOptionsState.hasCustomTitle }">
          <button type="button" class="chip-group-toggle" data-group-by="title" @click="toggleEntryGrouping('title')" aria-label="按抬头分组" aria-pressed="false" data-tooltip="点击按抬头分组；右侧下拉框用于筛选">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2M10 6h4M10 10h4M10 14h4M10 18h4"/></svg>
          <span class="chip-label">抬头</span>
          </button>
          <select id="filterTitle" v-model="filterState.activeTitle" @change="relist" aria-label="按抬头筛选">
            <option value="">全部</option>
            <option v-for="opt in filterOptionsState.titles" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
          </select>
          <span class="title-notice-dot" title="存在未配置的抬头" aria-hidden="true"></span>
        </div>
        <div class="chip-select chip-split" :class="{ hidden: isProfileChipHidden, 'is-filtered': !!filterState.profileFilter }">
          <button type="button" class="chip-group-toggle" data-group-by="profile" @click="toggleEntryGrouping('profile')" aria-label="按报账人分组" aria-pressed="false" data-tooltip="点击按报账人分组；右侧下拉框用于筛选">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M20 21a8 8 0 0 0-16 0"/></svg>
          <span class="chip-label">报账人</span>
          </button>
          <select id="filterProfile" v-model="filterState.profileFilter" @change="relist" aria-label="按报账人筛选">
            <option value="">全部</option>
            <option v-for="profile in filterOptionsState.profiles" :key="profile.id" :value="profile.id">{{ profile.name }}</option>
          </select>
        </div>
        <div class="chip-select chip-split" :class="{ hidden: isTagChipHidden, 'is-filtered': !!filterState.tagFilter }">
          <button type="button" class="chip-group-toggle" data-group-by="tag" @click="toggleEntryGrouping('tag')" aria-label="按标签分组" aria-pressed="false" data-tooltip="点击按标签分组；右侧下拉框用于筛选">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r="1" fill="currentColor"/></svg>
          <span class="chip-label">标签</span>
          </button>
          <select id="filterTag" v-model="filterState.tagFilter" @change="relist" aria-label="按标签筛选">
            <option value="">全部</option>
            <option v-for="tag in filterOptionsState.tags" :key="tag" :value="tag">{{ tag }}</option>
          </select>
        </div>
        <div class="chip-select" :class="{ hidden: !isHubConnected, 'is-filtered': !!filterState.reviewFilter }" id="hubReviewChip">
          <span class="chip-label">审核</span>
          <select id="filterHubReview" v-model="filterState.reviewFilter" @change="changeReview" aria-label="按共享审核状态筛选">
            <option value="">全部</option>
            <option value="submitted">待审核</option>
            <option value="needs_fix">待修改</option>
            <option value="updated">待复核</option>
            <option value="locked" title="已审核通过并锁定">已审核</option>
            <option value="withdrawn">已撤回</option>
          </select>
        </div>
      </div>
      <button type="button" class="chip-toggle" id="advancedToggle" @click="toggleAdvanced()" :class="{ active: expanded, 'is-filtered': hasAdvanced }" :title="hasAdvanced ? '已启用高级筛选' : '高级筛选'" :aria-expanded="expanded">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/></svg>
        <span>高级</span>
      </button>

      <div class="chip-toggle sort-chip">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5h10M11 12h7M11 19h4M3 8l3-3 3 3M6 5v14"/></svg>
        <select id="sortSelect" :value="filterState.sortField" @change="changeSort" aria-label="排序">
          <option value="updated">最近更新</option>
          <option value="created">创建时间</option>
          <option value="date">发票日期</option>
          <option value="amount">金额</option>
          <option value="seller">销售方</option>
          <option value="travel_date" :hidden="!railwayDisplay.showTravelSort" :disabled="!railwayDisplay.showTravelSort">乘车时间</option>
        </select>
        <button type="button" class="sort-dir-btn" id="sortDirBtn" @click="changeDirection(filterState.sortDir === 'asc' ? 'desc' : 'asc')" :data-dir="filterState.sortDir" :title="`${currentSortDirLabel}（点击切换）`" :aria-label="currentSortDirLabel">
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14m0 0-5-5m5 5 5-5"/></svg>
        </button>
      </div>

    </div>

    <div class="railway-filters" :class="{ hidden: !showRailwayFilters }" id="railwayFilters" role="group" aria-label="铁路客票条件">
      <RailwayFiltersBar :on-filter-change="relist" :on-clear="clearRailwayFilters" />
    </div>

    <div class="toolbar-view-row">
      <div class="batch-folders" id="batchFolders"></div>
      <div class="view-presets" id="viewPresets" @keydown="stepPreset" role="group" aria-label="状态">
        <button class="preset-btn" data-view="all" :class="{ active: filterState.quickView === 'all' }" @click="setQuickView('all')">全部</button>
        <button class="preset-btn" data-view="incomplete" :class="{ active: filterState.quickView === 'incomplete' }" @click="setQuickView('incomplete')" title="缺少方案要求的材料、实付还没确认或有严重问题的条目">待补充</button>
        <button class="preset-btn" data-view="warning" :class="{ active: filterState.quickView === 'warning' }" @click="setQuickView('warning')" title="发票或付款截图的识别结果需要核对的条目">识别提醒</button>
        <button class="preset-btn" data-view="ocr_pending" :class="{ active: filterState.quickView === 'ocr_pending', hidden: !invoiceCloudOcrVisible() }" @click="setQuickView('ocr_pending')" title="阿里云 OCR 结果与当前值有差异、待确认的条目" data-ocr-ui>OCR 待确认</button>
        <button class="preset-btn" data-view="modified" :class="{ active: filterState.quickView === 'modified' }" @click="setQuickView('modified')" title="手动改过发票信息、物品明细、实际物资名称或实付金额，且与原值不同的条目">已修改</button>
      </div>
    </div>

  </div>

  <!-- 高级筛选面板（可折叠） -->
  <div class="advanced-panel" :class="{ hidden: !expanded }" id="advancedPanel">
    <div class="railway-extra-filters" :class="{ hidden: !railwayDisplay.filtersEligible }" id="railwayExtraFilters">
      <label class="railway-filter" :class="{ 'is-filtered': !!filterState.trainFilter }">
        <span>车次</span>
        <input id="filterTrain" v-model="filterState.trainFilter" @change="relist" type="text" aria-label="车次" placeholder="如 G56" autocomplete="off"/>
      </label>
    </div>
    <div class="adv-grid">
      <div class="adv-field" :class="{ 'is-filtered': hasDates }">
        <div class="adv-field-head">
          <label>发票日期</label>
          <span class="adv-quick">
            <button type="button" data-date-range="this_month" :class="{ active: isRange('this_month') }" @click="applyRange('this_month')">本月</button>
            <button type="button" data-date-range="last_month" :class="{ active: isRange('last_month') }" @click="applyRange('last_month')">上月</button>
            <button type="button" data-date-range="this_year" :class="{ active: isRange('this_year') }" @click="applyRange('this_year')">今年</button>
          </span>
        </div>
        <div class="adv-range">
          <input id="filterDateFrom" v-model="filterState.dateFrom" @change="relist" type="date" placeholder="起"/>
          <span>—</span>
          <input id="filterDateTo" v-model="filterState.dateTo" @change="relist" type="date" placeholder="止"/>
        </div>
      </div>
      <div class="adv-field" :class="{ 'is-filtered': hasAmounts }">
        <label>金额区间 ¥</label>
        <div class="adv-range">
          <input id="filterAmountMin" :value="filterState.amountMin" @input="setAmount($event, 'amountMin')" type="number" placeholder="最小" step="0.01"/>
          <span>—</span>
          <input id="filterAmountMax" :value="filterState.amountMax" @input="setAmount($event, 'amountMax')" type="number" placeholder="最大" step="0.01"/>
        </div>
      </div>
      <div class="adv-field" :class="{ 'is-filtered': !!filterState.checkFilter }">
        <label>校验</label>
        <select id="filterCheck" v-model="filterState.checkFilter" @change="changeCheck">
          <option value="">全部</option>
          <option value="pass" :hidden="isOptionHidden(filterOptionsState.checkAllowed, 'pass', filterState.checkFilter)" :disabled="isOptionHidden(filterOptionsState.checkAllowed, 'pass', filterState.checkFilter)">通过</option>
          <option value="blocked" :hidden="isOptionHidden(filterOptionsState.checkAllowed, 'blocked', filterState.checkFilter)" :disabled="isOptionHidden(filterOptionsState.checkAllowed, 'blocked', filterState.checkFilter)">严重问题</option>
        </select>
      </div>
      <div class="adv-field" :class="{ 'is-filtered': !!filterState.notesFilter }">
        <label>条目备注</label>
        <select id="filterNotes" v-model="filterState.notesFilter" @change="relist">
          <option value="">全部</option>
          <option value="yes" :hidden="isOptionHidden(filterOptionsState.notesAllowed, 'yes', filterState.notesFilter)" :disabled="isOptionHidden(filterOptionsState.notesAllowed, 'yes', filterState.notesFilter)">有备注</option>
          <option value="no" :hidden="isOptionHidden(filterOptionsState.notesAllowed, 'no', filterState.notesFilter)" :disabled="isOptionHidden(filterOptionsState.notesAllowed, 'no', filterState.notesFilter)">无备注</option>
        </select>
      </div>
      <div class="adv-field" :class="{ 'is-filtered': !!filterState.paymentCountFilter }">
        <label>付款截图</label>
        <select id="filterPaymentCount" v-model="filterState.paymentCountFilter" @change="relist">
          <option value="">全部</option>
          <option value="none" :hidden="isOptionHidden(filterOptionsState.paymentCountAllowed, 'none', filterState.paymentCountFilter)" :disabled="isOptionHidden(filterOptionsState.paymentCountAllowed, 'none', filterState.paymentCountFilter)">没有付款截图</option>
          <option value="multiple" :hidden="isOptionHidden(filterOptionsState.paymentCountAllowed, 'multiple', filterState.paymentCountFilter)" :disabled="isOptionHidden(filterOptionsState.paymentCountAllowed, 'multiple', filterState.paymentCountFilter)">多张（2 张及以上）</option>
        </select>
      </div>
      <div class="adv-actions">
        <button type="button" class="btn small adv-clear-btn" id="clearFilters" @click="clearAll" :disabled="!hasAnyFilter()">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
          <span>清空全部筛选</span>
        </button>
      </div>
    </div>
  </div>
</template>
