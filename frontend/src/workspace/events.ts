import { RailwayUI } from '../railway-ui';
import { HubUI } from '../hub-ui';
import { selectionState, batchState } from './state';
import { $, VIEW_BATCH_FILTER_KEY } from './common';
import { persistViewPreference } from './startup';
import { syncSortDirButton, refreshEntries } from './filters';
import { stepEntryTab, syncFilterControlStates, resetNonBatchFilters } from './entries';
import { selectAllVisible, clearEntrySelection } from './selection';
import { renderBatchFolders, tagSelectionFlow } from './batches';
import { openShortcutHelp } from './help';
import { openNewEntry } from './create';
import { setupGlobalDrop, setupClipboardUpload } from './drop';

export function bindEvents(): void {
  syncSortDirButton();
  RailwayUI.bind(() => {
    syncFilterControlStates();
    return refreshEntries();
  });
  setupGlobalDrop();
  setupClipboardUpload();
  $('#entryList')?.addEventListener('keydown', stepEntryTab);

  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      const activeModal = $('#modalRoot')?.lastChild as (ChildNode & { _closeModal?: () => void }) | null;
      if (activeModal?._closeModal) {
        e.preventDefault();
        activeModal._closeModal();
        return;
      }
    }
    // 弹窗打开时，列表快捷键（/、n、t、?、Cmd+A）不应作用到后面的页面。
    if ($('#modalRoot')?.lastChild) return;
    if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.matches('input, textarea, select'))) {   // 事件目标可能是 document（脚本派发的事件），没有 matches
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;   // Cmd/Ctrl+N 等组合键不当作单键快捷键
    if (e.key === '/' && plain) { e.preventDefault(); $('#filterKeyword')?.focus(); }
    else if (e.key.toLowerCase() === 'n' && plain) openNewEntry();
    else if (e.key === '?' && plain) { e.preventDefault(); openShortcutHelp(); }
    else if (e.key.toLowerCase() === 't' && plain && selectionState.selected.size) tagSelectionFlow();
    else if (e.key === 'Escape' && selectionState.selected.size) {
      clearEntrySelection();
    }
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); selectAllVisible(); }
  });
}

export function clearAllFilters(): void {
  resetNonBatchFilters();
  batchState.batchFilter = '';
  persistViewPreference(VIEW_BATCH_FILTER_KEY, '');
  batchState.hubScopeBatchId = '';
  batchState.hubScopeEntries = null;
  syncFilterControlStates();
  renderBatchFolders();
  if (typeof HubUI !== 'undefined' && typeof HubUI.renderBatchBar === 'function') HubUI.renderBatchBar();
  refreshEntries();
}
