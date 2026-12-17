import type { Batch, BatchListResponse, CheckLine, Entry, EntryFilters } from '../api';
import { RailwayUI } from '../railway-ui';
import { Api } from '../api';
import { HubUI } from '../hub-ui';
import { State } from './state';
import { $, esc, toast, CHECK_CATEGORIES } from './common';
import { consumeBatchListing, refreshTitleOptions, syncViewFilterControls } from './startup';
import { renderEntries, isEntryReimbursed, syncFilterControlStates, setQuickView } from './entries';
import { applyBatchListing } from './batches';
import { batchReparse } from './ocr';

// ------------------------------------------------------------------ 筛选
export const UNBATCHED_BATCH_ID = 'unbatched';
export const ARCHIVED_BATCH_ID = 'archived';
export const inUnbatchedView = (): boolean => State.batchFilter === UNBATCHED_BATCH_ID;
export const inArchivedView = (): boolean => State.batchFilter === ARCHIVED_BATCH_ID;
export const activeBatchId = (): string => State.batchFilter || '';
export const actualBatchId = (): string => (
  inUnbatchedView() || inArchivedView() ? '' : activeBatchId()
);
export const focusedArchivedBatch = (): Batch | null => State.batches.find(
  (batch) => batch.id === State.batchFilter && batch.archived
) || null;
export const inArchivedShelf = (): boolean => inArchivedView() || !!focusedArchivedBatch();

export type SortDirection = 'asc' | 'desc';
export type DateRangePreset = 'this_month' | 'last_month' | 'this_year' | (string & {});

interface CheckableEntry {
  check_open?: string[];
  check_lines?: CheckLine[];
}

export interface InvoiceRecognitionNotice {
  version: string;
  dismissed: boolean;
}

interface ArchivedMatchCounts {
  matched_with_filters?: number;
  matched_keyword_only?: number;
}

// 各排序字段的常用方向：时间和金额先看新的、大的，销售方按名称正序。
export const SORT_DEFAULT_DIR: Record<string, SortDirection> = { updated: 'desc', created: 'desc', date: 'desc', amount: 'desc', seller: 'asc', travel_date: 'asc' };
export const SORT_DIR_LABEL: Record<string, Record<SortDirection, string>> = {
  amount: { desc: '从高到低', asc: '从低到高' },
  seller: { asc: '按名称正序', desc: '按名称倒序' },
};

export function syncSortDirButton(): void {
  const btn = $('#sortDirBtn') as HTMLElement | null;
  if (!btn) return;
  const sort = ($('#sortSelect') as HTMLSelectElement | null)?.value || 'updated';
  const label = (SORT_DIR_LABEL[sort] || { desc: '从新到旧', asc: '从旧到新' })[State.sortDir];
  btn.dataset.dir = State.sortDir;
  btn.title = `${label}（点击切换）`;
  btn.setAttribute('aria-label', label);
}

// 发票日期快捷范围，按本机日历计算，返回 [起, 止]（YYYY-MM-DD）。
export function dateRangeOf(range?: DateRangePreset, today: Date = new Date()): [string, string] {
  const ymd = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const y = today.getFullYear(), m = today.getMonth();
  if (range === 'last_month') return [ymd(new Date(y, m - 1, 1)), ymd(new Date(y, m, 0))];
  if (range === 'this_year') return [ymd(new Date(y, 0, 1)), ymd(new Date(y, 11, 31))];
  return [ymd(new Date(y, m, 1)), ymd(new Date(y, m + 1, 0))];
}

export function currentFilters(): EntryFilters {
  const val = (id: string): string => ($('#' + id) as HTMLInputElement | HTMLSelectElement | null)?.value || '';
  State.activeTitle = val('filterTitle');
  const f: EntryFilters = { title: State.activeTitle || undefined };
  const check = val('filterCheck');
  const profile = val('filterProfile');
  const kw = val('filterKeyword').trim();
  const amin = val('filterAmountMin');
  const amax = val('filterAmountMax');
  const dfrom = val('filterDateFrom');
  const dto = val('filterDateTo');
  const sort = val('sortSelect') || 'updated';

  // 先按状态在库里筛，待核对和已核对的分开在 applyCheckCategory 里做。
  if (State.quickView === 'warning') f.check_status = 'warning';
  else if (State.quickView === 'modified') f.modified_only = true;
  else if (State.quickView === 'ocr_pending') f.ocr_pending = true;

  const hubConnected = typeof HubUI === 'undefined' || HubUI.isConnected();
  const hubReview = hubConnected
    ? (val('filterHubReview') || (State.quickView === 'hub_needs_fix' ? 'needs_fix' : (State.quickView === 'hub_updated' ? 'updated' : '')))
    : '';
  if (hubReview) f.hub_review_state = hubReview;

  if (check) f.check_status = check;
  if (profile) f.profile_id = profile;
  if (kw) f.keyword = kw;
  if (amin) f.amount_min = amin;
  if (amax) f.amount_max = amax;
  if (dfrom) f.date_from = dfrom;
  if (dto) f.date_to = dto;
  f.sort = sort;
  f.sort_dir = State.sortDir;
  if (State.tagFilter) f.tags = [State.tagFilter];
  if (State.notesFilter) f.has_notes = State.notesFilter;
  if (State.paymentCountFilter) f.payment_count = State.paymentCountFilter;
  if (inUnbatchedView()) f.unbatched = true;
  else if (inArchivedView()) f.archived_only = true;
  else if (State.batchFilter) {
    // 聚焦具体批次时查看该批次完整成员；全局“已归档”展示所有已归档批次的条目。
    f.batch_id = State.batchFilter;
  } else f.active_only = true;
  if (typeof RailwayUI !== 'undefined') RailwayUI.appendFilters(f);
  return f;
}

// 连续筛选、输入搜索词时只采用最后一次请求的结果，较早的慢响应不覆盖新列表。
export let entryRefreshSequence = 0;
export let renderedListKey = '';
export async function refreshEntries(): Promise<void> {
  const sequence = ++entryRefreshSequence;
  let currentBatch: Batch | null = null;
  let entries: Entry[] = [];
  let recognitionNotice: InvoiceRecognitionNotice | null = null;
  let batchListing: BatchListResponse | Batch[] | null = null;
  let hubScopeEntries: Entry[] | null = null;
  let archivedMatches: ArchivedMatchCounts | null = null;
  let listKey = '';
  const kw = (($('#filterKeyword') as HTMLInputElement | null)?.value || '').trim();
  // 后端忙时切换批次或搜索可能要等一会儿；稍等仍未返回就把列表标成刷新中，不让旧列表看起来像结果。
  const list = $('#entryList') as HTMLElement;
  const busyTimer = setTimeout(() => {
    if (sequence === entryRefreshSequence) list.classList.add('is-refreshing');
  }, 150);
  try {
    const batchId = actualBatchId();
    const batchRequest = batchId ? Api.getBatch(batchId) : null;
    State.viewTypesKnown = false;
    await Promise.all([refreshTitleOptions(batchRequest, () => sequence === entryRefreshSequence),
      typeof RailwayUI !== 'undefined' ? RailwayUI.refreshOptions(() => sequence === entryRefreshSequence) : null]);
    if (sequence !== entryRefreshSequence) return;
    // 先按整批抬头更新选项，避免上一个批次的抬头把新批次筛空。
    const filters = currentFilters();
    listKey = JSON.stringify([filters, State.quickView, State.groupBy]);
    const needHubScopeList = !!(batchId && filters.hub_review_state && typeof HubUI !== 'undefined' && HubUI.isConnected());
    const needArchivedMatches = !inArchivedShelf() && !!kw && typeof Api.countArchivedMatches === 'function';
    const startupListing = consumeBatchListing();
    [currentBatch, entries, recognitionNotice, batchListing, hubScopeEntries, archivedMatches] = await Promise.all([
      batchRequest,
      Api.listEntries(filters),
      Api.invoiceRecognitionNotice() as Promise<InvoiceRecognitionNotice | null>,
      startupListing ? Promise.resolve(startupListing) : Api.listBatches(true).catch((error: unknown): null => {
        const message = error instanceof Error ? error.message : String(error);
        if (sequence === entryRefreshSequence) toast(`批次统计刷新失败：${message}`, 'err');
        return null;
      }),
      needHubScopeList ? Api.listEntries({ ...filters, hub_review_state: undefined }) : null,
      needArchivedMatches ? (Api.countArchivedMatches(filters) as Promise<ArchivedMatchCounts | null>).catch((): null => null) : null,
    ]);
    if (State.quickView === 'incomplete') {
      entries = entries.filter((e) => (e.completeness?.status || e.status) !== 'complete');
      if (hubScopeEntries) {
        hubScopeEntries = hubScopeEntries.filter((e) => (e.completeness?.status || e.status) !== 'complete');
      }
    }
    entries = applyCheckCategory(entries);
    if (hubScopeEntries) hubScopeEntries = applyCheckCategoryFilter(hubScopeEntries);
  } catch (e) {
    if (sequence !== entryRefreshSequence) return;
    toast(e.message, 'err');
    currentBatch = null;
    entries = [];
    hubScopeEntries = null;
    archivedMatches = null;
  }
  finally {
    clearTimeout(busyTimer);
    if (sequence === entryRefreshSequence) list.classList.remove('is-refreshing');
  }
  if (sequence !== entryRefreshSequence) return;
  const loadedBatchId = actualBatchId();
  State.currentBatch = currentBatch;
  State.hubScopeBatchId = loadedBatchId;
  State.hubScopeEntries = loadedBatchId ? (hubScopeEntries || entries) : null;
  State.archivedSearchMatches = (!inArchivedShelf() && kw && archivedMatches)
    ? { keyword: kw, matched_with_filters: Number(archivedMatches.matched_with_filters || 0), matched_keyword_only: Number(archivedMatches.matched_keyword_only || 0) }
    : null;
  // 批次汇总取完整成员的统计，不随搜索或「待补充」筛选缩小，也不沿用补材料前的数字。
  if (batchListing) applyBatchListing(batchListing);
  State.entries = entries;
  if (typeof RailwayUI !== 'undefined' && typeof RailwayUI.syncView === 'function') {
    RailwayUI.syncView(entries);
  }
  syncViewFilterControls(entries);
  State.invoiceRecognitionNotice = recognitionNotice;
  renderInvoiceRecognitionNotice();
  renderEntries();
  // 换了批次、搜索词或筛选就回到列表顶部，免得停在旧位置像没切换。
  if (listKey !== renderedListKey) list.scrollTop = 0;
  renderedListKey = listKey;
  repaintEntryList(list);
  syncFilterControlStates();
}

// 「识别提醒」视图默认只列还有待核对提醒的条目，按类别统计条目数，一张发票有几类提醒就计入几类；
// 「已核对」列出核对过至少一条提醒的条目，方便回看和撤销。
export function applyCheckCategoryFilter<T extends CheckableEntry>(entries: T[]): T[] {
  if (State.quickView !== 'warning') return entries;
  if (State.checkCategory === 'reviewed') {
    return entries.filter((e) => (e.check_lines || []).some((line) => line.reviewed));
  }
  const open = entries.filter((e) => (e.check_open || []).length);
  return State.checkCategory ? open.filter((e) => e.check_open.includes(State.checkCategory)) : open;
}

export function applyCheckCategory<T extends CheckableEntry>(entries: T[]): T[] {
  if (State.quickView !== 'warning') {
    State.checkCategoryCounts = null;
    return entries;
  }
  const open = entries.filter((e) => (e.check_open || []).length);
  const reviewed = entries.filter((e) => (e.check_lines || []).some((line) => line.reviewed));
  const counts: Record<string, number> = { '': open.length, reviewed: reviewed.length };
  open.forEach((e) => e.check_open.forEach((id) => { counts[id] = (counts[id] || 0) + 1; }));
  State.checkCategoryCounts = counts;
  if (State.checkCategory === 'reviewed') return reviewed;
  return State.checkCategory ? open.filter((e) => e.check_open.includes(State.checkCategory)) : open;
}

export function renderCheckCategoryBar(): void {
  const bar = $('#checkCategoryBar') as HTMLElement;
  const counts = State.checkCategoryCounts as Record<string, number> | null;
  bar.classList.toggle('hidden', !counts);
  if (!counts) { bar.replaceChildren(); return; }
  const chip = (id: string, label: string, extra = ''): string => {
    const active = State.checkCategory === id;
    return `<button type="button" class="check-category-btn${extra}${active ? ' active' : ''}" data-check-category="${id}" aria-pressed="${active}">` +
      `${esc(label)}<span>${counts[id] || 0}</span></button>`;
  };
  // 只列有条目的类别；选中的类别核对完变成 0 时仍留着，免得列表突然换成全部。
  const showReviewed = (counts.reviewed || 0) > 0 || State.checkCategory === 'reviewed';
  bar.innerHTML = chip('', '全部') + CHECK_CATEGORIES
    .filter(([id]) => counts[id] || State.checkCategory === id)
    .map(([id, label]) => chip(id, label)).join('') +
    (showReviewed ? '<span class="check-category-divider" aria-hidden="true"></span>' + chip('reviewed', '已核对', ' reviewed') : '') +
    '<span class="check-category-hint">点卡片上的提醒标记可逐条核对</span>';
  bar.querySelectorAll<HTMLButtonElement>('[data-check-category]').forEach((button) => {
    button.onclick = () => setQuickView('warning', button.dataset.checkCategory);
  });
}

// macOS 的 WebKit 在滚动容器整体换内容后偶尔沿用旧画面，直到鼠标移动或滚动才重绘。
// 换完内容后让列表临时成为独立图层，下一帧再撤掉，强制它按新内容重画。
export function repaintEntryList(list: HTMLElement): void {
  if (document.documentElement.dataset.engine !== 'webkit') return;
  list.style.transform = 'translateZ(0)';
  requestAnimationFrame(() => { list.style.transform = ''; });
}

export function renderInvoiceRecognitionNotice(): void {
  const node = $('#invoiceRecognitionNotice') as HTMLElement;
  const notice = State.invoiceRecognitionNotice as InvoiceRecognitionNotice | null;
  const ids = State.entries.filter((entry) => entry.invoice_recognition_outdated && !isEntryReimbursed(entry)).map((entry) => entry.id);
  node.classList.toggle('hidden', !ids.length || !notice || notice.dismissed);
  if (!ids.length || !notice || notice.dismissed) return;
  ($('#invoiceRecognitionNoticeText') as HTMLElement).textContent = `当前列表有 ${ids.length} 张发票可在本机重新识别，不联网、不计费。`;
  ($('#invoiceRecognitionNoticeRun') as HTMLElement).onclick = () => batchReparse(ids, true);
  const dismiss = $('#invoiceRecognitionNoticeDismiss') as HTMLButtonElement;
  dismiss.onclick = async () => {
    dismiss.disabled = true;
    try {
      const saved = await Api.dismissInvoiceRecognitionNotice(notice.version) as InvoiceRecognitionNotice;
      if (State.invoiceRecognitionNotice?.version === saved.version) {
        State.invoiceRecognitionNotice = saved;
        renderInvoiceRecognitionNotice();
      }
    } catch (e) { toast((e as Error).message, 'err'); }
    finally { dismiss.disabled = false; }
  };
}
