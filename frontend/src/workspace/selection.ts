import type { EntrySelectionGroup, WorkspaceEntry } from '../entries/types';
import { entryState, selectionState } from './state';
import { entryCardNodes, entryCardOrder, entryCardPositions, entrySelectionGroups, $ } from './common';
import { focusEntryCard } from './entries';

// ------------------------------------------------------------------ 选择 / 批量
export function toggleSelect(id: string, range = false): void {
  selectEntryFromCard(id, range);
}

export function selectEntryFromCard(id: string, range = false): void {
  const selectedSet = selectionState.selected;
  const cardOrder = entryCardOrder;
  const cardPositions = entryCardPositions;
  const groupMap = entrySelectionGroups;

  const changedIds: string[] = [];
  let selectedRange = false;
  if (range && selectionState.lastSelectedId) {
    // 范围按屏幕上的卡片顺序计算；分组浏览时与数据顺序不同。
    const start = cardPositions.get(selectionState.lastSelectedId);
    const end = cardPositions.get(id);
    if (start !== undefined && end !== undefined) {
      const [from, to] = start < end ? [start, end] : [end, start];
      for (let index = from; index <= to; index++) {
        const entryId = cardOrder[index].dataset.entryId || '';
        if (groupMap.get(entryId)?.collapsed) continue;
        if (selectedSet.has(entryId)) continue;
        selectedSet.add(entryId);
        changedIds.push(entryId);
      }
      selectedRange = true;
    }
  }
  if (!selectedRange) {
    if (selectedSet.has(id)) selectedSet.delete(id);
    else selectedSet.add(id);
    changedIds.push(id);
  }
  selectionState.lastSelectedId = id;
  syncVisibleSelectionState(changedIds);
}

export function syncVisibleSelectionState(changedIds: string[] | null = null): void {
  const nodeMap = entryCardNodes;
  const groupMap = entrySelectionGroups;
  const selectedSet = selectionState.selected;

  const cards: Iterable<HTMLElement> = changedIds
    ? changedIds.map((id) => nodeMap.get(id)).filter((card): card is HTMLElement => Boolean(card))
    : nodeMap.values();
  const changedGroups = new Set<EntrySelectionGroup>();
  for (const card of cards) {
    const entryId = card.dataset.entryId || '';
    const selected = selectedSet.has(entryId);
    if (card.classList.contains('selected') === selected) continue;
    card.classList.toggle('selected', selected);
    card.setAttribute('aria-selected', selected ? 'true' : 'false');
    const group = groupMap.get(entryId);
    if (group) {
      group.selectedCount += selected ? 1 : -1;
      changedGroups.add(group);
    }
  }
  for (const group of changedGroups) {
    const label = group.selectedCount === group.size ? '✓' : group.selectedCount ? '−' : '';
    if (group.button.textContent !== label) group.button.textContent = label;
    group.button.setAttribute('aria-checked', group.selectedCount === group.size ? 'true' : group.selectedCount ? 'mixed' : 'false');
  }
}

export async function selectAllVisible(): Promise<void> {
  const entries: WorkspaceEntry[] = entryState.entries;
  const selectedSet = selectionState.selected;
  const changedIds = entries.filter((entry) => !selectedSet.has(entry.id)).map((entry) => entry.id);
  entries.forEach((e) => selectedSet.add(e.id));
  selectionState.lastSelectedId = entries.length ? entries[entries.length - 1].id : null;
  syncVisibleSelectionState(changedIds);
}

// 同步更新当前卡片，即使随后的列表请求失败，也不会留下旧选中态。
export function replaceSelection(ids: readonly string[] = []): void {
  const { selected } = selectionState;
  const next = new Set(ids);
  const changed: string[] = [];
  for (const id of selected) {
    if (!next.has(id)) {
      selected.delete(id);
      changed.push(id);
    }
  }
  for (const id of next) {
    if (!selected.has(id)) {
      selected.add(id);
      changed.push(id);
    }
  }
  selectionState.lastSelectedId = null;
  syncVisibleSelectionState(changed);
}

export function removeFromSelection(id: string): void {
  if (selectionState.lastSelectedId === id) selectionState.lastSelectedId = null;
  if (selectionState.selected.delete(id)) syncVisibleSelectionState([id]);
}

export function clearEntrySelection(): void {
  const restoreCardFocus = document.activeElement === $('#clearSelBtn');
  replaceSelection();
  if (restoreCardFocus) focusEntryCard(selectionState.focusedEntryId, false);
}

export function toggleSelectAllVisible(): void {
  const entries: WorkspaceEntry[] = entryState.entries;
  const selectedSet = selectionState.selected;
  const allSelected = entries.length > 0 && entries.every((entry) => selectedSet.has(entry.id));
  if (allSelected) {
    const ids = entries.map((entry) => entry.id);
    ids.forEach((id) => selectedSet.delete(id));
    syncVisibleSelectionState(ids);
    return;
  }
  void selectAllVisible();
}
