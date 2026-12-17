<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue';
import { HubUI } from '../hub-ui';
import { RailwayUI } from '../railway-ui';
import { State } from './state';
import { VIEW_SORT_KEY, VIEW_SORT_DIR_KEY } from './common';
import { invoiceCloudOcrVisible, persistViewPreference } from './startup';
import { dateRangeOf, refreshEntries, SORT_DEFAULT_DIR, syncSortDirButton } from './filters';
import { focusEntryCard, toggleEntryGrouping, syncFilterControlStates, setQuickView } from './entries';
import { clearAllFilters } from './events';

const expanded = ref(false);
const keyword = ref<HTMLInputElement>();
const hasDates = computed(() => !!(State.dateFrom || State.dateTo));
const hasAmounts = computed(() => !!(State.amountMin || State.amountMax));
const hasAdvanced = computed(() => hasDates.value || hasAmounts.value || !!(
  State.checkFilter || State.notesFilter || State.paymentCountFilter || State.trainFilter
));

function isRange(range: string) {
  const [from, to] = dateRangeOf(range);
  return from === State.dateFrom && to === State.dateTo;
}
function setAmount(event: Event, key: 'amountMin' | 'amountMax') {
  // 金额保留用户输入的十进制文本，交给后端解析。
  State[key] = (event.target as HTMLInputElement).value;
  queueSearch();
}
let pending: number | undefined;

function cancelSearch() {
  window.clearTimeout(pending);
  pending = undefined;
}
onBeforeUnmount(cancelSearch);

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
  focusEntryCard(State.focusedEntryId);
}

function clearSearch() {
  if (!keyword.value) return;
  State.keyword = '';
  relist();
  keyword.value.focus();
}

function applyRange(range: string) {
  [State.dateFrom, State.dateTo] = dateRangeOf(range);
  relist();
}

function changeCheck() {
  State.quickView = 'all';
  State.checkCategory = '';
  HubUI.renderBatchBar();
  relist();
}

function changeReview() {
  if (State.quickView === 'hub_needs_fix' || State.quickView === 'hub_updated') {
    State.quickView = 'all';
  }
  HubUI.renderBatchBar();
  relist();
}

function changeSort(event: Event) {
  const field = (event.target as HTMLSelectElement).value;
  State.sortField = field;
  persistViewPreference(VIEW_SORT_KEY, field);
  changeDirection(SORT_DEFAULT_DIR[field] || 'desc');
}

function changeDirection(direction: 'asc' | 'desc') {
  State.sortDir = direction;
  persistViewPreference(VIEW_SORT_DIR_KEY, direction);
  syncSortDirButton();
  relist();
}

async function toggleAdvanced() {
  expanded.value = !expanded.value;
  await nextTick();
  RailwayUI.syncControls();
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
      <div class="search" :class="{ 'is-filtered': !!State.keyword }">
        <svg class="search-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
        <input id="filterKeyword" v-model="State.keyword" ref="keyword" @input="queueSearch" @keydown="focusResults" type="search" placeholder="搜索发票号、销售方、金额、备注、物资" autocomplete="off"/>
        <button type="button" id="searchClear" @click="clearSearch()" class="search-clear" :class="{ hidden: !State.keyword }" aria-label="清除搜索" title="清除搜索">
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
        <kbd id="searchKbd" :hidden="!!State.keyword" title="按 / 搜索，按 ? 查看常用快捷键">/</kbd>
      </div>

      <div class="quick-chips" id="quickChips" aria-label="筛选与分组">
        <div class="chip-select hidden" id="invoiceTypeChip"><span class="chip-label">类型</span><select id="filterInvoiceType" aria-label="票据类型"><option value="">全部</option><option value="general">普通发票</option><option value="railway">铁路客票</option></select></div>
        <div class="chip-select chip-split title-filter-chip">
          <button type="button" class="chip-group-toggle" data-group-by="title" @click="toggleEntryGrouping('title')" aria-label="按抬头分组" aria-pressed="false" data-tooltip="点击按抬头分组；右侧下拉框用于筛选">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2M10 6h4M10 10h4M10 14h4M10 18h4"/></svg>
          <span class="chip-label">抬头</span>
          </button>
          <select id="filterTitle" v-model="State.activeTitle" @change="relist" aria-label="按抬头筛选">
            <option value="">全部</option>
          </select>
          <span class="title-notice-dot" title="存在未配置的抬头" aria-hidden="true"></span>
        </div>
        <div class="chip-select chip-split">
          <button type="button" class="chip-group-toggle" data-group-by="profile" @click="toggleEntryGrouping('profile')" aria-label="按报账人分组" aria-pressed="false" data-tooltip="点击按报账人分组；右侧下拉框用于筛选">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M20 21a8 8 0 0 0-16 0"/></svg>
          <span class="chip-label">报账人</span>
          </button>
          <select id="filterProfile" v-model="State.profileFilter" @change="relist" aria-label="按报账人筛选">
            <option value="">全部</option>
          </select>
        </div>
        <div class="chip-select chip-split">
          <button type="button" class="chip-group-toggle" data-group-by="tag" @click="toggleEntryGrouping('tag')" aria-label="按标签分组" aria-pressed="false" data-tooltip="点击按标签分组；右侧下拉框用于筛选">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r="1" fill="currentColor"/></svg>
          <span class="chip-label">标签</span>
          </button>
          <select id="filterTag" v-model="State.tagFilter" @change="relist" aria-label="按标签筛选">
            <option value="">全部</option>
          </select>
        </div>
        <div class="chip-select hidden" id="hubReviewChip">
          <span class="chip-label">审核</span>
          <select id="filterHubReview" v-model="State.reviewFilter" @change="changeReview" aria-label="按共享审核状态筛选">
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
        <select id="sortSelect" :value="State.sortField" @change="changeSort" aria-label="排序">
          <option value="updated">最近更新</option>
          <option value="created">创建时间</option>
          <option value="date">发票日期</option>
          <option value="amount">金额</option>
          <option value="seller">销售方</option>
          <option value="travel_date" hidden disabled>乘车时间</option>
        </select>
        <button type="button" class="sort-dir-btn" id="sortDirBtn" @click="changeDirection(State.sortDir === 'asc' ? 'desc' : 'asc')" data-dir="desc" title="从新到旧" aria-label="从新到旧">
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14m0 0-5-5m5 5 5-5"/></svg>
        </button>
      </div>

    </div>

    <div class="railway-filters hidden" id="railwayFilters" role="group" aria-label="铁路客票条件">
      <span class="railway-filter-label">铁路客票</span>
      <label class="railway-filter"><span>乘车人</span><select id="filterPassenger" aria-label="乘车人"><option value="">全部</option></select></label>
      <label class="railway-filter"><span>业务</span><select id="filterRailwayBusiness" aria-label="客票业务类型"><option value="">全部</option><option value="sale">乘车票</option><option value="refund">退票费</option><option value="unknown">未识别</option></select></label>
      <label class="railway-filter"><span>出发站</span><select id="filterDeparture" aria-label="出发站"><option value="">全部</option></select></label>
      <label class="railway-filter"><span>到达站</span><select id="filterArrival" aria-label="到达站"><option value="">全部</option></select></label>
      <div class="railway-filter railway-date-range"><span>乘车日期</span><input id="filterTravelFrom" type="date" aria-label="乘车日期起"/><span>至</span><input id="filterTravelTo" type="date" aria-label="乘车日期止"/></div>
      <button type="button" class="link-btn" id="clearRailwayFilters">清空客票条件</button>
    </div>

    <div class="toolbar-view-row">
      <div class="batch-folders" id="batchFolders"></div>
      <div class="view-presets" id="viewPresets" @keydown="stepPreset" role="group" aria-label="状态">
        <button class="preset-btn" data-view="all" :class="{ active: State.quickView === 'all' }" @click="setQuickView('all')">全部</button>
        <button class="preset-btn" data-view="incomplete" :class="{ active: State.quickView === 'incomplete' }" @click="setQuickView('incomplete')" title="缺少方案要求的材料、实付还没确认或有严重问题的条目">待补充</button>
        <button class="preset-btn" data-view="warning" :class="{ active: State.quickView === 'warning' }" @click="setQuickView('warning')" title="发票或付款截图的识别结果需要核对的条目">识别提醒</button>
        <button class="preset-btn" data-view="ocr_pending" :class="{ active: State.quickView === 'ocr_pending', hidden: !invoiceCloudOcrVisible() }" @click="setQuickView('ocr_pending')" title="阿里云 OCR 结果与当前值有差异、待确认的条目" data-ocr-ui>OCR 待确认</button>
        <button class="preset-btn" data-view="modified" :class="{ active: State.quickView === 'modified' }" @click="setQuickView('modified')" title="手动改过发票信息、物品明细、实际物资名称或实付金额，且与原值不同的条目">已修改</button>
      </div>
    </div>

  </div>

  <!-- 高级筛选面板（可折叠） -->
  <div class="advanced-panel" :class="{ hidden: !expanded }" id="advancedPanel">
    <div class="railway-extra-filters hidden" id="railwayExtraFilters"><label class="railway-filter"><span>车次</span><input id="filterTrain" v-model="State.trainFilter" type="text" aria-label="车次" placeholder="如 G56" autocomplete="off"/></label></div>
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
          <input id="filterDateFrom" v-model="State.dateFrom" @change="relist" type="date" placeholder="起"/>
          <span>—</span>
          <input id="filterDateTo" v-model="State.dateTo" @change="relist" type="date" placeholder="止"/>
        </div>
      </div>
      <div class="adv-field" :class="{ 'is-filtered': hasAmounts }">
        <label>金额区间 ¥</label>
        <div class="adv-range">
          <input id="filterAmountMin" :value="State.amountMin" @input="setAmount($event, 'amountMin')" type="number" placeholder="最小" step="0.01"/>
          <span>—</span>
          <input id="filterAmountMax" :value="State.amountMax" @input="setAmount($event, 'amountMax')" type="number" placeholder="最大" step="0.01"/>
        </div>
      </div>
      <div class="adv-field" :class="{ 'is-filtered': !!State.checkFilter }">
        <label>校验</label>
        <select id="filterCheck" v-model="State.checkFilter" @change="changeCheck">
          <option value="">全部</option>
          <option value="pass">通过</option>
          <option value="blocked">严重问题</option>
        </select>
      </div>
      <div class="adv-field" :class="{ 'is-filtered': !!State.notesFilter }">
        <label>条目备注</label>
        <select id="filterNotes" v-model="State.notesFilter" @change="relist">
          <option value="">全部</option>
          <option value="yes">有备注</option>
          <option value="no">无备注</option>
        </select>
      </div>
      <div class="adv-field" :class="{ 'is-filtered': !!State.paymentCountFilter }">
        <label>付款截图</label>
        <select id="filterPaymentCount" v-model="State.paymentCountFilter" @change="relist">
          <option value="">全部</option>
          <option value="none">没有付款截图</option>
          <option value="multiple">多张（2 张及以上）</option>
        </select>
      </div>
      <div class="adv-actions">
        <button type="button" class="btn small adv-clear-btn" id="clearFilters" @click="cancelSearch(); clearAllFilters()" disabled>
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
          <span>清空全部筛选</span>
        </button>
      </div>
    </div>
  </div>
</template>
