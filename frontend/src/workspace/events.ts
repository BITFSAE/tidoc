import { RailwayUI } from '../railway-ui';
import { AdapterUI } from '../adapter-ui';
import { Api } from '../api';
import { HubUI } from '../hub-ui';
import { State } from './state';
import { $, $$, toast, DOCS_SITE_URL, VIEW_BATCH_FILTER_KEY, VIEW_SORT_KEY, VIEW_SORT_DIR_KEY, toggleTheme } from './common';
import { handleTopbarUpdateAction, persistViewPreference } from './startup';
import { SORT_DEFAULT_DIR, syncSortDirButton, dateRangeOf, refreshEntries } from './filters';
import { selectionHasReimbursed, focusEntryCard, stepEntryTab, toggleEntryGrouping, syncFilterControlStates, updateQuickViewButtons, resetNonBatchFilters, setQuickView, showSearchHintIfEmpty } from './entries';
import { selectAllVisible, clearEntrySelection, toggleSelectAllVisible } from './selection';
import { renderBatchFolders, addSelectionToBatch, tagSelectionFlow, changeSelectionProfile } from './batches';
import { openBatchVerification, batchReviewChecks } from './actions';
import { openSettings } from './settings';
import { openShortcutHelp } from './help';
import { openNewEntry } from './create';
import { openBatchImport } from './import';
import { setupGlobalDrop, setupClipboardUpload } from './drop';
import { exportSummary, doExport, doImport, openPrintDialog } from './export';
import { openOcrDialog, batchDelete, batchReparse } from './ocr';

// ------------------------------------------------------------------ 事件
export function bindEvents(): void {
  $$('.chip-select select, .sort-chip select').forEach((select: HTMLSelectElement) => {
    select.addEventListener('change', () => requestAnimationFrame(() => select.blur()));
  });

  $$('[data-view]').forEach((btn: HTMLElement) => {
    btn.onclick = () => setQuickView(btn.dataset.view);
  });
  $('#viewPresets')?.addEventListener('keydown', (ev: KeyboardEvent) => {
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    const buttons = $$('[data-view]:not(.hidden)', $('#viewPresets')) as HTMLElement[];
    const idx = buttons.indexOf(document.activeElement as HTMLElement);
    if (idx < 0 || buttons.length < 2) return;
    ev.preventDefault();
    const next = buttons[(idx + (ev.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length];
    next.focus();
    next.click();
  });

  let kwTimer: ReturnType<typeof setTimeout> | null = null;
  const relist = () => { syncFilterControlStates(); return refreshEntries(); };
  const queueRelist = () => {
    if (kwTimer !== null) clearTimeout(kwTimer);
    kwTimer = setTimeout(() => { kwTimer = null; relist(); }, 220);
  };
  $('#filterTitle').onchange = () => { State.activeTitle = $('#filterTitle').value; relist(); };
  $('#filterCheck').onchange = () => {
    State.quickView = 'all';
    State.checkCategory = '';
    updateQuickViewButtons();
    if (typeof HubUI !== 'undefined') HubUI.renderBatchBar();
    relist();
  };
  $('#filterProfile').onchange = relist;
  $('#sortSelect').onchange = () => {
    const field = ($('#sortSelect') as HTMLSelectElement).value;
    const defaultDirs: Record<string, string> = SORT_DEFAULT_DIR;
    const dir = defaultDirs[field];
    State.sortDir = dir === 'asc' || dir === 'desc' ? dir : 'desc';
    persistViewPreference(VIEW_SORT_KEY, field);
    persistViewPreference(VIEW_SORT_DIR_KEY, State.sortDir);
    syncSortDirButton();
    relist();
  };
  syncSortDirButton();
  $('#sortDirBtn').onclick = () => {
    State.sortDir = State.sortDir === 'asc' ? 'desc' : 'asc';
    persistViewPreference(VIEW_SORT_DIR_KEY, State.sortDir);
    syncSortDirButton();
    relist();
  };
  $$('[data-group-by]').forEach((button: HTMLElement) => {
    button.onclick = () => toggleEntryGrouping(button.dataset.groupBy);
  });
  $$('[data-date-range]').forEach((btn: HTMLElement) => {
    btn.onclick = () => {
      const [from, to] = dateRangeOf(btn.dataset.dateRange);
      $('#filterDateFrom').value = from;
      $('#filterDateTo').value = to;
      relist();
    };
  });
  $('#filterKeyword').oninput = () => { showSearchHintIfEmpty(); syncFilterControlStates(); queueRelist(); };
  // 搜索框里按 ↓ 或 Enter：搜索词立即生效，焦点落到结果列表的当前卡片上。
  $('#filterKeyword').addEventListener('keydown', async (ev: KeyboardEvent) => {
    if (ev.isComposing || (ev.key !== 'Enter' && ev.key !== 'ArrowDown')) return;
    ev.preventDefault();
    if (kwTimer !== null) { clearTimeout(kwTimer); kwTimer = null; await relist(); }
    focusEntryCard(State.focusedEntryId);
  });
  $('#searchClear').onclick = () => {
    $('#filterKeyword').value = '';
    showSearchHintIfEmpty();
    if (kwTimer !== null) {
      clearTimeout(kwTimer);
      kwTimer = null;
    }
    relist();
    $('#filterKeyword').focus();
  };
  $('#filterAmountMin').oninput = () => { syncFilterControlStates(); queueRelist(); };
  $('#filterAmountMax').oninput = () => { syncFilterControlStates(); queueRelist(); };
  $('#filterDateFrom').onchange = relist;
  $('#filterDateTo').onchange = relist;

  $('#advancedToggle').onclick = () => {
    const p = $('#advancedPanel');
    p.classList.toggle('hidden');
    $('#advancedToggle').classList.toggle('active', !p.classList.contains('hidden'));
    $('#advancedToggle').setAttribute('aria-expanded', p.classList.contains('hidden') ? 'false' : 'true');
    if (typeof RailwayUI !== 'undefined') RailwayUI.syncControls();
  };
  $('#clearFilters').onclick = () => clearAllFilters();
  if (typeof RailwayUI !== 'undefined') RailwayUI.bind(relist);


  $('#newEntryBtn').onclick = openNewEntry;
  $('#batchImportBtn').onclick = openBatchImport;
  $('#settingsBtn').onclick = openSettings;
  $('#updateActionBtn').onclick = handleTopbarUpdateAction;
  $('#themeToggle').onclick = toggleTheme;
  $('#docsBtn').onclick = () => Api.openExternalUrl(DOCS_SITE_URL).catch((e: Error) => toast(e.message, 'err'));
  $('#appTitle').onclick = () => Api.openExternalUrl('https://github.com/totok22/tidoc').catch((e: Error) => toast(e.message, 'err'));
  $('#appTitle').onkeydown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      $('#appTitle').click();
    }
  };
  $('#emptyNew').onclick = () => openNewEntry();
  $('#hubBtn').onclick = () => HubUI.openWorkspace();
  $('#actionImport').onclick = doImport;

  $('#clearSelBtn').onclick = clearEntrySelection;
  $('#selectAllBtn').onclick = toggleSelectAllVisible;
  $('#addToBatchBtn').onclick = addSelectionToBatch;
  $('#tagBtn').onclick = () => tagSelectionFlow();
  $('#tagBtn').oncontextmenu = (event: MouseEvent) => {
    event.preventDefault();
    const ids = [...State.selected];
    if (selectionHasReimbursed(ids)) {
      toast('所选条目包含已报销条目，不可批量填写报账信息', 'err');
      return;
    }
    AdapterUI.batchFill(ids);
  };
  $('#changeProfileBtn').onclick = () => changeSelectionProfile();
  $('#batchReviewBtn').onclick = batchReviewChecks;
  $('#batchReparseBtn').onclick = batchReparse;
  $('#batchOcrBtn').onclick = () => openOcrDialog([...State.selected]);
  $('#batchVerificationBtn').onclick = () => openBatchVerification([...State.selected]);
  $('#batchSummaryBtn').onclick = () => exportSummary([...State.selected]);
  $('#batchExportBtn').onclick = () => doExport([...State.selected]);
  $('#batchHubReviewBtn').onclick = () => HubUI.openBatchReviewDialog([...State.selected]);
  $('#batchPrintBtn').onclick = () => openPrintDialog([...State.selected]);
  $('#batchDeleteBtn').onclick = batchDelete;

  // 新增筛选维度
  $('#filterTag').onchange = () => { State.tagFilter = $('#filterTag').value; relist(); };
  $('#filterHubReview')?.addEventListener('change', () => {
    if (State.quickView === 'hub_needs_fix' || State.quickView === 'hub_updated') {
      State.quickView = 'all';
      updateQuickViewButtons();
    }
    if (typeof HubUI !== 'undefined' && typeof HubUI.renderBatchBar === 'function') HubUI.renderBatchBar();
    relist();
  });
  $('#filterNotes').onchange = () => { State.notesFilter = $('#filterNotes').value; relist(); };
  $('#filterPaymentCount').onchange = () => { State.paymentCountFilter = $('#filterPaymentCount').value; relist(); };
  setupGlobalDrop();
  setupClipboardUpload();
  $('#entryList').addEventListener('keydown', stepEntryTab);

  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      const activeModal = $('#modalRoot').lastChild as (ChildNode & { _closeModal?: () => void }) | null;
      if (activeModal?._closeModal) {
        e.preventDefault();
        activeModal._closeModal();
        return;
      }
    }
    // 弹窗打开时，列表快捷键（/、n、t、?、Cmd+A）不应作用到后面的页面。
    if ($('#modalRoot').lastChild) return;
    if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.matches('input, textarea, select'))) {   // 事件目标可能是 document（脚本派发的事件），没有 matches
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;   // Cmd/Ctrl+N 等组合键不当作单键快捷键
    if (e.key === '/' && plain) { e.preventDefault(); $('#filterKeyword').focus(); }
    else if (e.key.toLowerCase() === 'n' && plain) openNewEntry();
    else if (e.key === '?' && plain) { e.preventDefault(); openShortcutHelp(); }
    else if (e.key.toLowerCase() === 't' && plain && State.selected.size) tagSelectionFlow();
    else if (e.key === 'Escape' && State.selected.size) {
      clearEntrySelection();
    }
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); selectAllVisible(); }
  });
}

export function clearAllFilters(): void {
  resetNonBatchFilters();
  State.batchFilter = '';
  persistViewPreference(VIEW_BATCH_FILTER_KEY, '');
  State.hubScopeBatchId = '';
  State.hubScopeEntries = null;
  syncFilterControlStates();
  renderBatchFolders();
  if (typeof HubUI !== 'undefined' && typeof HubUI.renderBatchBar === 'function') HubUI.renderBatchBar();
  refreshEntries();
}
