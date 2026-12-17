import type { EntrySelectionGroup, WorkspaceEntry } from '../entries/types';
import { State } from './state';
import { entryCardNodes, entryCardOrder, entryCardPositions, entrySelectionGroups, $ } from './common';
import { updateSelectionBar, focusEntryCard } from './entries';

// ------------------------------------------------------------------ 选择 / 批量
export function toggleSelect(id: string, range = false): void {
  selectEntryFromCard(id, range);
}

export function selectEntryFromCard(id: string, range = false): void {
  const selectedSet = State.selected;
  const cardOrder = entryCardOrder;
  const cardPositions = entryCardPositions;
  const groupMap = entrySelectionGroups;

  const changedIds: string[] = [];
  let selectedRange = false;
  if (range && State.lastSelectedId) {
    // 范围按屏幕上的卡片顺序计算；分组浏览时与数据顺序不同。
    const start = cardPositions.get(State.lastSelectedId);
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
  State.lastSelectedId = id;
  syncVisibleSelectionState(changedIds);
}

export function syncVisibleSelectionState(changedIds: string[] | null = null): void {
  const nodeMap = entryCardNodes;
  const groupMap = entrySelectionGroups;
  const selectedSet = State.selected;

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
  updateSelectionBar();
}

export async function selectAllVisible(): Promise<void> {
  const entries: WorkspaceEntry[] = State.entries;
  const selectedSet = State.selected;
  const changedIds = entries.filter((entry) => !selectedSet.has(entry.id)).map((entry) => entry.id);
  entries.forEach((e) => selectedSet.add(e.id));
  State.lastSelectedId = entries.length ? entries[entries.length - 1].id : null;
  syncVisibleSelectionState(changedIds);
}

export function clearEntrySelection(): void {
  const restoreCardFocus = document.activeElement === $('#clearSelBtn');
  const selectedSet = State.selected;
  const changedIds = [...selectedSet];
  selectedSet.clear();
  State.lastSelectedId = null;
  syncVisibleSelectionState(changedIds);
  if (restoreCardFocus) focusEntryCard(State.focusedEntryId, false);
}

export function toggleSelectAllVisible(): void {
  const entries: WorkspaceEntry[] = State.entries;
  const selectedSet = State.selected;
  const allSelected = entries.length > 0 && entries.every((entry) => selectedSet.has(entry.id));
  if (allSelected) {
    const ids = entries.map((entry) => entry.id);
    ids.forEach((id) => selectedSet.delete(id));
    syncVisibleSelectionState(ids);
    return;
  }
  void selectAllVisible();
}
