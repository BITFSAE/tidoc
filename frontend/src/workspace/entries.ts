import { createVNode, render } from 'vue';
import { RailwayUI, type RailwayEntry } from '../railway-ui';
import { AdapterUI } from '../adapter-ui';
import type { ModalApi } from '../adapter/types';
import { Api, type EntryDetail, type Profile } from '../api';
import { HubUI } from '../hub-ui';
import type { TidocEntry } from '../hub/types';
import EntryListView from '../entries/EntryListView.vue';
import type {
  ArchivedMatchBarModel,
  ArchivedSearchMatches,
  AttachmentCardAction,
  EntryCardAction,
  EntryCardBatchBadge,
  EntryCardCheckBadge,
  EntryCardHandlers,
  EntryCardItem,
  EntryCardViewModel,
  EntryGroupHandlers,
  EntryGroupViewModel,
  EntrySelectionGroup,
  SortedCheckLine,
  WorkspaceBatch,
  WorkspaceEntry,
} from '../entries/types';
import { profileState, filterState, entryState, selectionState, batchState, preferenceState } from './state';
import {
  $,
  entryCardNodes,
  entryCardOrder,
  entryCardPositions,
  entrySelectionGroups,
  collapsedEntryGroups,
  toast,
  taskProgress,
  TITLE_CLASS,
  fmtMoney,
} from './common';
import { activeBatchId, refreshEntries } from './filters';
import { toggleSelect, selectEntryFromCard, syncVisibleSelectionState, selectAllVisible, clearEntrySelection } from './selection';
import { loadBatches, openEntryBatchFlow, changeSelectionProfile } from './batches';
import { quickPaidFlow, quickAddAttachment, onlineVerificationFlow, openEntryMenu, openCheckMenu } from './actions';
import { detailOpenSequence, openEntryDetail } from './detail';
import { addDroppedMaterialFiles } from './drop';
import { updateOcrSuggestBar } from './ocr';
import { listEntryFromDetail, entryHasManualChanges } from './entryRules';
import { jumpToArchivedMatches, buildArchivedMatchBarModel, updateListSummary, renderEmptyState } from './entrySummary';
import { buildEntryCardModel } from './cardModel';

export * from './entryRules';
export * from './entrySummary';
export * from './cardModel';
export * from './reviewChecks';
export * from './viewFilters';

export type {
  ArchivedSearchMatches,
  EntryCardBatchBadge,
  EntryCardCheckBadge,
  EntryCardHandlers,
  EntryCardViewModel,
  EntrySelectionGroup,
  SortedCheckLine,
  WorkspaceBatch,
  WorkspaceEntry,
};

interface CachedEntryCard {
  signature: string;
  model: EntryCardViewModel;
  handlers: EntryCardHandlers;
  entryRef: { current: WorkspaceEntry };
}

type EntryListViewProps = {
  empty: boolean;
  grouped: boolean;
  items: EntryCardItem[];
  groups: EntryGroupViewModel[];
  groupHandlers: EntryGroupHandlers;
  archivedMatch: ArchivedMatchBarModel | null;
  onJumpArchived: (mode: 'keep' | 'clear') => void;
}

// Vue 管理列表、分组与卡片生命周期；保留按条目 id 缓存的 model/handlers 以避免无关卡片重绘。
const entryCardCache = new Map<string, CachedEntryCard>();
const mountedGroupRecords = new Map<string, EntrySelectionGroup>();
let mountedListHost: HTMLElement | null = null;
let activeListProps: EntryListViewProps | null = null;

const groupHandlers: EntryGroupHandlers = {
  onSelectGroup(group: EntrySelectionGroup): void {
    const selectedSet = selectionState.selected;
    if (group.selectedCount === group.size) group.items.forEach((entry) => selectedSet.delete(entry.id));
    else group.items.forEach((entry) => selectedSet.add(entry.id));
    syncVisibleSelectionState(group.items.map((entry) => entry.id));
  },
  onToggleGroup(group: EntrySelectionGroup): void {
    toggleEntryGroup(group);
  },
  onRegisterGroup(group: EntrySelectionGroup): void {
    mountedGroupRecords.set(group.collapseKey, group);
    group.items.forEach((entry) => entrySelectionGroups.set(entry.id, group));
  },
  onUnregisterGroup(group: EntrySelectionGroup): void {
    if (mountedGroupRecords.get(group.collapseKey) === group) {
      mountedGroupRecords.delete(group.collapseKey);
    }
    group.items.forEach((entry) => {
      if (entrySelectionGroups.get(entry.id) === group) entrySelectionGroups.delete(entry.id);
    });
  },
};

function syncRenderedListIndices(orderedIds: string[], groups: EntryGroupViewModel[] | null): void {
  const liveNodes = new Map<string, HTMLElement>();
  entryCardOrder.length = 0;
  entryCardPositions.clear();
  const selectedSet = selectionState.selected;
  for (const id of orderedIds) {
    const card = entryCardNodes.get(id);
    if (!card) continue;
    liveNodes.set(id, card);
    entryCardPositions.set(id, entryCardOrder.length);
    entryCardOrder.push(card);
    card.tabIndex = -1;
    card.classList.remove('card-dragging', 'detail-return-focus');
    const isSelected = selectedSet.has(id);
    if (card.classList.contains('selected') !== isSelected) {
      card.classList.toggle('selected', isSelected);
    }
    const ariaSel = isSelected ? 'true' : 'false';
    if (card.getAttribute('aria-selected') !== ariaSel) {
      card.setAttribute('aria-selected', ariaSel);
    }
  }
  entryCardNodes.clear();
  for (const [id, card] of liveNodes) {
    entryCardNodes.set(id, card);
  }

  entrySelectionGroups.clear();
  if (groups) {
    for (const group of groups) {
      const record = mountedGroupRecords.get(group.collapseKey);
      if (!record) continue;
      record.items = group.entries;
      record.size = group.size;
      record.selectedCount = group.selectedCount;
      record.collapsed = group.collapsed;
      record.content.hidden = group.collapsed;
      record.toggle.setAttribute('aria-expanded', String(!group.collapsed));
      const label = group.selectedCount === group.size ? '✓' : group.selectedCount ? '−' : '';
      if (record.button.textContent !== label) record.button.textContent = label;
      record.button.setAttribute('aria-checked', group.selectedCount === group.size ? 'true' : group.selectedCount ? 'mixed' : 'false');
      for (const entry of group.entries) {
        entrySelectionGroups.set(entry.id, record);
      }
    }
  }
}

// ------------------------------------------------------------------ 渲染列表
export let focusedEntryCard: HTMLElement | null = null;

export function renderEntries(): void {
  const list = $('#entryList') as HTMLElement;
  const activeCard = document.activeElement?.closest?.('.entry-card') as HTMLElement | null | undefined;
  const restoreFocusId = activeCard?.dataset.entryId || null;
  const restoreDetailFocus = activeCard?.classList.contains('detail-return-focus') ?? false;
  list.dataset.density = preferenceState.density;
  if (focusedEntryCard) focusedEntryCard.tabIndex = -1;
  focusedEntryCard = null;
  const empty = $('#emptyState') as HTMLElement;
  const entries: WorkspaceEntry[] = entryState.entries;
  const emptyAll = entries.length === 0;

  const liveIds = new Set(entries.map((entry) => entry.id));
  for (const cachedId of entryCardCache.keys()) {
    if (!liveIds.has(cachedId)) entryCardCache.delete(cachedId);
  }

  const grouped = !emptyAll && filterState.groupBy !== 'none';
  const groups = grouped ? buildEntryGroupViewModels(entries) : [];
  const items = grouped ? [] : entries.map(buildEntryCardItem);
  const nextProps = {
    empty: emptyAll, grouped, items, groups, groupHandlers,
    archivedMatch: emptyAll ? null : buildArchivedMatchBarModel(entryState.archivedSearchMatches),
    onJumpArchived: jumpToArchivedMatches,
  };
  render(createVNode(EntryListView, nextProps), list);
  mountedListHost = list;
  activeListProps = nextProps;
  const orderedIds = grouped ? groups.flatMap(group => group.entries.map(entry => entry.id)) : entries.map(entry => entry.id);
  syncRenderedListIndices(orderedIds, groups);

  updateListSummary();
  updateOcrSuggestBar();

  list.hidden = emptyAll;
  empty.hidden = !emptyAll;
  if (emptyAll) renderEmptyState();
  const visibleCards = entryCards();
  if (!visibleCards.some((card) => card.dataset.entryId === selectionState.focusedEntryId)) {
    selectionState.focusedEntryId = visibleCards[0]?.dataset.entryId || null;
  }
  syncEntryCardFocus(selectionState.focusedEntryId ? entryCardNodes.get(selectionState.focusedEntryId) : undefined);
  if (restoreFocusId) {
    if (restoreDetailFocus) restoreEntryDetailFocus(restoreFocusId, false);
    else focusEntryCard(restoreFocusId, false);
  }
}

export async function refreshEntryCard(
  entryId: string,
  currentDetail: EntryDetail | WorkspaceEntry | null = null,
): Promise<void> {
  const detail = currentDetail || await Api.getEntry(entryId);
  if (!detail) return;
  const entry = listEntryFromDetail(detail);
  const entries: WorkspaceEntry[] = entryState.entries;
  const index = entries.findIndex((item) => item.id === entryId);
  if (index < 0) return;
  const removedByView = (filterState.quickView === 'incomplete' && (entry.completeness?.status || entry.status) === 'complete')
    || (filterState.quickView === 'modified' && !entryHasManualChanges(entry))
    || (filterState.quickView === 'ocr_pending' && !entry.ocr_pending);
  const hubScopeEntries = batchState.hubScopeEntries as WorkspaceEntry[] | null;
  if (Array.isArray(hubScopeEntries) && hubScopeEntries !== entries) {
    const scopeIdx = hubScopeEntries.findIndex((item) => item.id === entryId);
    if (scopeIdx >= 0) {
      if (removedByView) hubScopeEntries.splice(scopeIdx, 1);
      else hubScopeEntries[scopeIdx] = entry;
    }
  }
  entries[index] = entry;

  if (removedByView) {
    entries.splice(index, 1);
    entryState.entries = entryState.entries.slice();
    renderEntries();
    return;
  }
  if (filterState.groupBy !== 'none') {
    // 换了报账人或抬头才需要重新分组；否则就地替换卡片，只更新所在组的合计。
    const group = entrySelectionGroups.get(entryId);
    const position = group ? group.items.findIndex((item) => item.id === entryId) : -1;
    if (!group || position < 0 || group.key !== entryGroupKey(entry)) {
      renderEntries();
      return;
    }
    group.items[position] = entry;
  }

  const current = entryCardNodes.get(entryId);
  if (!current) return;
  const hadFocus = current.contains(document.activeElement);
  const hadDetailFocus = hadFocus && current.classList.contains('detail-return-focus');
  const updatedItem = buildEntryCardItem(entry);

  if (!mountedListHost || !activeListProps) {
    renderEntries();
    return;
  }
  let nextProps: EntryListViewProps;
  if (activeListProps.grouped) {
    const groupIdx = activeListProps.groups.findIndex((g) => g.items.some((item) => item.id === entryId));
    if (groupIdx < 0) {
      renderEntries();
      return;
    }
    const targetGroup = activeListProps.groups[groupIdx];
    const itemPos = targetGroup.items.findIndex((item) => item.id === entryId);
    if (itemPos < 0) {
      renderEntries();
      return;
    }
    const nextGroupItems = targetGroup.items.slice();
    nextGroupItems[itemPos] = updatedItem;
    const nextGroupEntries = targetGroup.entries.slice();
    nextGroupEntries[itemPos] = entry;
    const nextGroup = createEntryGroupViewModel(
      targetGroup.key,
      targetGroup.contentId,
      nextGroupEntries,
      nextGroupItems,
    );
    const nextGroups = activeListProps.groups.slice();
    nextGroups[groupIdx] = nextGroup;
    nextProps = { ...activeListProps, groups: nextGroups };
  } else {
    const itemIdx = activeListProps.items.findIndex((item) => item.id === entryId);
    if (itemIdx < 0) {
      renderEntries();
      return;
    }
    const nextItems = activeListProps.items.slice();
    nextItems[itemIdx] = updatedItem;
    nextProps = { ...activeListProps, items: nextItems };
  }
  render(createVNode(EntryListView, nextProps), mountedListHost);
  activeListProps = nextProps;
  const replacement = entryCardNodes.get(entryId) || current;
  replacement.tabIndex = entryId === selectionState.focusedEntryId ? 0 : -1;
  const isSelected = selectionState.selected.has(entryId);
  if (replacement.classList.contains('selected') !== isSelected) {
    replacement.classList.toggle('selected', isSelected);
  }
  replacement.setAttribute('aria-selected', isSelected ? 'true' : 'false');
  const pos = entryCardPositions.get(entryId);
  if (pos !== undefined) entryCardOrder[pos] = replacement;
  if (focusedEntryCard === current) syncEntryCardFocus(replacement);

  updateListSummary();
  if (hadDetailFocus) restoreEntryDetailFocus(entryId, false);
  else if (hadFocus) focusEntryCard(entryId, false);
}

export async function syncEntryAfterChange(
  entryId: string,
  {
    searchable = false,
    notes = false,
    affectsStatus = false,
    relist = false,
  }: {
    searchable?: boolean;
    notes?: boolean;
    affectsStatus?: boolean;
    relist?: boolean;
  } = {},
  detail: EntryDetail | WorkspaceEntry | null = null,
): Promise<void> {
  const keywordActive = !!filterState.keyword;
  const derivedViewActive = ['incomplete', 'warning', 'hub_needs_fix', 'hub_updated'].includes(filterState.quickView);
  const hubReviewActive = !!filterState.reviewFilter;
  if (
    relist
    || (typeof RailwayUI !== 'undefined' && RailwayUI.active())
    || (searchable && keywordActive)
    || (notes && filterState.notesFilter)
    || (affectsStatus && (filterState.checkFilter || derivedViewActive || hubReviewActive || filterState.paymentCountFilter))
  ) {
    await refreshEntries();
    return;
  }
  if (affectsStatus) await loadBatches();
  await refreshEntryCard(entryId, detail);
}

export async function openCardAttachment(entry: Pick<WorkspaceEntry, 'id'>, action: AttachmentCardAction | string): Promise<void> {
  const typeGroups: Record<string, string[]> = {
    invoice: ['invoice_pdf', 'invoice_xml'],
    pay: ['payment_screenshot'],
    physical: ['physical_image'],
    inspect: ['inspection_pdf'],
  };
  const types = typeGroups[action] || [];
  try {
    const detail = await Api.getEntry(entry.id);
    const attachments = detail?.attachments || [];
    const matches = attachments.filter((item) => types.includes(item.type));
    const attachment = action === 'invoice'
      ? (matches.find((item) => item.type === 'invoice_pdf') || matches[matches.length - 1])
      : matches[matches.length - 1];
    if (!attachment) {
      const labels: Record<string, string> = { invoice: '发票材料', pay: '付款截图', physical: '实物图', inspect: '查验单' };
      toast(`当前条目还没有${labels[action] || '该材料'}`, 'err');
      return;
    }
    await Api.openAttachment(attachment.id);
  } catch (err) {
    toast((err as Error).message, 'err');
  }
}

export async function reopenEntryDetail(
  modalRef: ModalApi,
  entryId: string,
  options: { searchable?: boolean; notes?: boolean; affectsStatus?: boolean; relist?: boolean } = {},
): Promise<void> {
  const sequence = detailOpenSequence;
  const detail = await Api.getEntry(entryId);
  await syncEntryAfterChange(entryId, options, detail);
  // 保存完成前，用户可能已经关窗或翻到别的条目；只刷新数据，不抢回详情。
  if (sequence !== detailOpenSequence || !modalRef.mask?.isConnected || entryState.activeDetailModal !== modalRef) return;
  await openEntryDetail(entryId, detail, { replaceModal: modalRef });
}

function buildEntryCardHandlers(
  entryRef: { current: WorkspaceEntry },
  model: EntryCardViewModel,
): EntryCardHandlers {
  const lockedMessage = '已报销锁定，如需调整请先撤回已报销';
  const currentEntry = () => entryRef.current;
  function registerCard(card: HTMLElement): void {
    entryCardNodes.set(currentEntry().id, card);
    if (model.hubBadgeHtml) card.querySelectorAll('button').forEach(button => { button.tabIndex = -1; });
  }
  return {
    onCardClick(card, shiftKey) {
      syncEntryCardFocus(card);
      card.focus({ preventScroll: true });
      selectEntryFromCard(currentEntry().id, shiftKey);
    },
    onCardFocus(card) {
      syncEntryCardFocus(card);
    },
    onCardKeydown(ev) {
      handleEntryCardKeydown(ev, currentEntry());
    },
    onCardContextMenu(ev) {
      openEntryMenu(ev.clientX, ev.clientY, currentEntry(), {});
    },
    async onCardDrop(ev) {
      // 不拦截冒泡：原生层的拖放监听挂在 document 上，靠它拿到文件的真实路径；
      // 全局的 drop 处理对卡片内的落点会自行跳过。
      if (model.reimbLocked) {
        toast('该条目所属批次已报销锁定，如需补充材料请先撤回已报销', 'err');
        return;
      }
      const progress = taskProgress('正在读取拖入材料…');
      try {
        const added = await addDroppedMaterialFiles(currentEntry().id, [...(ev.dataTransfer?.files || [])], progress);
        if (added) {
          progress.update('正在刷新条目状态…');
          await refreshEntries();
          toast('材料已添加', 'ok');
        }
      } catch (err) {
        toast((err as Error).message, 'err');
      } finally {
        progress.close();
      }
    },
    onOwnerClick() {
      if (model.reimbLocked) {
        toast(lockedMessage, 'err');
        return;
      }
      const entry = currentEntry();
      changeSelectionProfile([entry.id], entry.profile_id || '');
    },
    onOcrClick() {
      void openEntryDetail(currentEntry().id);
    },
    onCheckClick(ev) {
      const target = ev.currentTarget as HTMLElement | null;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      openCheckMenu(rect.left, rect.bottom + 4, currentEntry());
    },
    onBatchClick() {
      if (model.reimbLocked) {
        toast(lockedMessage, 'err');
        return;
      }
      void openEntryBatchFlow(currentEntry());
    },
    async onCardAction(action: EntryCardAction, button: HTMLElement | null) {
      const entry = currentEntry();
      if (action === 'detail') {
        await openEntryDetail(entry.id);
        return;
      }
      if (model.reimbLocked) {
        toast(lockedMessage, 'err');
        return;
      }
      if (action === 'hub-approve') await HubUI.quickApproveEntry(entry as unknown as TidocEntry, { button: button as HTMLButtonElement | undefined });
      else if (action === 'hub-return') await HubUI.openReturnDialog(entry as unknown as TidocEntry);
      else if (action === 'invoice') await quickAddAttachment(entry.id, 'invoice_pdf');
      else if (action === 'paid') await quickPaidFlow(entry);
      else if (action === 'pay') await quickAddAttachment(entry.id, 'payment_screenshot');
      else if (action === 'physical') await quickAddAttachment(entry.id, 'physical_image');
      else if (action === 'inspect') await (model.onlineVerify ? onlineVerificationFlow(entry.id) : quickAddAttachment(entry.id, 'inspection_pdf'));
    },
    async onAttachmentContextMenu(action: AttachmentCardAction) {
      await openCardAttachment(currentEntry(), action);
    },
    onLockedAction() {
      toast(lockedMessage, 'err');
    },
    async onCustomMaterial(roleId, action) {
      if (action === 'add' && model.reimbLocked) {
        toast(lockedMessage, 'err');
        return;
      }
      try {
        const detail = await Api.getEntry(currentEntry().id);
        if (action === 'open') {
          const latest = AdapterUI.roleAttachments(detail, roleId).at(-1);
          if (!latest) return void toast('当前条目还没有该材料', 'err');
          await Api.openAttachment(latest.id);
          return;
        }
        const role = detail.material_roles?.find(item => item.id === roleId);
        if (role) await AdapterUI.attachRole(detail, role, () => syncEntryAfterChange(detail.id, { affectsStatus: true }));
      } catch (err) {
        toast((err as Error).message, 'err');
      }
    },
    onMount: registerCard,
    onUpdate: registerCard,
    onUnmount(card, id) {
      if (entryCardNodes.get(id) === card) entryCardNodes.delete(id);
      if (focusedEntryCard === card) focusedEntryCard = null;
    },
  };
}

function buildEntryCardItem(e: WorkspaceEntry): EntryCardItem {
  const model = buildEntryCardModel(e);
  const signature = JSON.stringify(model);
  const cached = entryCardCache.get(e.id);
  if (cached && cached.signature === signature) {
    cached.entryRef.current = e;
    return {
      id: e.id,
      entry: e,
      model: cached.model,
      handlers: cached.handlers,
    };
  }
  const entryRef = cached?.entryRef || { current: e };
  entryRef.current = e;
  const handlers = buildEntryCardHandlers(entryRef, model);
  entryCardCache.set(e.id, { signature, model, handlers, entryRef });
  return {
    id: e.id,
    entry: e,
    model,
    handlers,
  };
}

export function entryCards(): HTMLElement[] {
  const cardOrder = entryCardOrder;
  const groupMap = entrySelectionGroups;
  return filterState.groupBy === 'none'
    ? cardOrder
    : cardOrder.filter((card) => !groupMap.get(card.dataset.entryId || '')?.collapsed);
}

export function syncEntryCardFocus(card: HTMLElement | null | undefined): void {
  const groupMap = entrySelectionGroups;
  if (!card || groupMap.get(card.dataset.entryId || '')?.collapsed || card === focusedEntryCard) return;
  if (focusedEntryCard) focusedEntryCard.tabIndex = -1;
  focusedEntryCard = card;
  selectionState.focusedEntryId = card.dataset.entryId || null;
  card.tabIndex = 0;
}

export function focusEntryCard(entryId: string | null | undefined, scroll = true): void {
  if (!entryId) return;
  const card = entryCardNodes.get(entryId);
  const groupMap = entrySelectionGroups;
  if (!card || groupMap.get(entryId)?.collapsed) return;
  syncEntryCardFocus(card);
  card.focus({ preventScroll: true });
  if (scroll) card.scrollIntoView({ block: 'nearest' });
}

export function restoreEntryDetailFocus(entryId: string | null | undefined, scroll = true): void {
  if (!entryId) return;
  const card = entryCardNodes.get(entryId);
  const groupMap = entrySelectionGroups;
  if (!card?.isConnected || ($('#modalRoot') as HTMLElement | null)?.lastChild || groupMap.get(entryId)?.collapsed) return;
  // 鼠标关闭弹窗时 :focus-visible 不一定生效，明确标记最后查看的卡片。
  card.classList.add('detail-return-focus');
  focusEntryCard(entryId, scroll);
}

export function moveEntryFocus(currentId: string, targetIndex: number, extendSelection: boolean): void {
  const cards = entryCards();
  if (!cards.length) return;
  const bounded = Math.max(0, Math.min(cards.length - 1, targetIndex));
  const targetId = cards[bounded].dataset.entryId || '';
  if (extendSelection) {
    if (!selectionState.lastSelectedId) selectionState.lastSelectedId = currentId;
    toggleSelect(targetId, true);
  }
  focusEntryCard(targetId);
}

// Tab / Shift+Tab 跳过折叠卡片，分组标题的选择和展开按钮也各算一站；
// 走到头就交给浏览器，焦点离开列表。
export function stepEntryTab(ev: KeyboardEvent): void {
  if (ev.key !== 'Tab' || ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const target = ev.target as Element | null;
  const from = target?.closest?.('.entry-card, .group-sel, .group-toggle') as HTMLElement | null | undefined;
  if (!from) return;
  const list = $('#entryList') as HTMLElement | null;
  if (!list) return;
  const groupMap = entrySelectionGroups;
  const stops = [...list.querySelectorAll('.entry-card, .group-sel, .group-toggle')].filter(
    (node): node is HTMLElement => !groupMap.get((node as HTMLElement).dataset.entryId || '')?.collapsed,
  );
  const next = stops[stops.indexOf(from) + (ev.shiftKey ? -1 : 1)];
  if (!next) return;
  ev.preventDefault();
  if (next.classList.contains('entry-card')) focusEntryCard(next.dataset.entryId);
  else next.focus();
}

export function handleEntryCardKeydown(ev: KeyboardEvent, entry: WorkspaceEntry): void {
  if (ev.target !== ev.currentTarget) return;
  const cards = entryCards();
  const cardPositions = entryCardPositions;
  const index = filterState.groupBy === 'none'
    ? (cardPositions.get(entry.id) ?? -1)
    : cards.indexOf(ev.currentTarget as HTMLElement);
  const key = ev.key;
  let targetIndex: number | null = null;
  if (key === 'ArrowDown' || key === 'ArrowRight') targetIndex = index + 1;
  else if (key === 'ArrowUp' || key === 'ArrowLeft') targetIndex = index - 1;
  else if (key === 'Home') targetIndex = 0;
  else if (key === 'End') targetIndex = cards.length - 1;
  else if (key === 'PageDown') targetIndex = index + 5;
  else if (key === 'PageUp') targetIndex = index - 5;

  if (targetIndex != null) {
    ev.preventDefault();
    moveEntryFocus(entry.id, targetIndex, ev.shiftKey);
    return;
  }
  if (key === ' ' || key === 'Spacebar') {
    ev.preventDefault();
    toggleSelect(entry.id, ev.shiftKey);
    focusEntryCard(entry.id, false);
  } else if (key === 'Enter') {
    ev.preventDefault();
    void openEntryDetail(entry.id);
  } else if ((ev.metaKey || ev.ctrlKey) && key.toLowerCase() === 'a') {
    ev.preventDefault();
    ev.stopPropagation();
    void selectAllVisible().then(() => focusEntryCard(entry.id, false));
  } else if (key === 'Escape' && selectionState.selected.size) {
    ev.preventDefault();
    ev.stopPropagation();
    clearEntrySelection();
    focusEntryCard(entry.id, false);
  } else if (key === 'ContextMenu' || (ev.shiftKey && key === 'F10')) {
    ev.preventDefault();
    const rect = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    openEntryMenu(rect.left + 24, rect.top + 24, entry, { keyboard: true });
  }
}

export function toggleEntryGroup(group: EntrySelectionGroup): void {
  const collapsedSet = collapsedEntryGroups;
  group.collapsed = !group.collapsed;
  if (group.collapsed) collapsedSet.add(group.collapseKey);
  else collapsedSet.delete(group.collapseKey);
  group.content.hidden = group.collapsed;
  group.toggle.setAttribute('aria-expanded', String(!group.collapsed));
  if (group.collapsed && group.items.some((entry) => entry.id === selectionState.lastSelectedId)) {
    selectionState.lastSelectedId = null;
  }
  if (group.collapsed && group.items.some((entry) => entry.id === selectionState.focusedEntryId)) {
    if (focusedEntryCard) focusedEntryCard.tabIndex = -1;
    focusedEntryCard = null;
    selectionState.focusedEntryId = null;
  }
  if (!focusedEntryCard) syncEntryCardFocus(entryCards()[0]);
}

// 每组独占整行的小标题，卡片放在各自的网格里，折叠不改变选择。
export function entryGroupKey(entry: WorkspaceEntry): string {
  if (filterState.groupBy === 'passenger') {
    const rail = entry as unknown as RailwayEntry;
    if (!RailwayUI.isRailway(rail)) return 'railway:nonrailway';
    // 与筛选、下拉选项同样去掉首尾空白，避免同名乘车人被拆成两组。
    const name = (RailwayUI.facts(rail).passenger_name || '').trim();
    return name ? 'passenger:' + JSON.stringify(name) : 'railway:missing';
  }
  if (filterState.groupBy === 'corridor') return RailwayUI.corridorKey(entry as unknown as RailwayEntry);
  if (filterState.groupBy === 'tag') {
    return JSON.stringify([...new Set<string>(entry.tags || [])].sort((a, b) => a.localeCompare(b, 'zh-CN')));
  }
  const profileById = profileState.profileById as Record<string, Profile | undefined>;
  return filterState.groupBy === 'profile'
    ? (profileById[entry.profile_id || '']?.name || '未知报账人')
    : (entry.title || '未标注抬头');
}

// 分组的显示名；铁路分组把未知项和普通发票单独成组。
export function entryGroupName(key: string): string {
  if (filterState.groupBy === 'passenger') {
    return key === 'railway:nonrailway' ? '非铁路发票'
      : key === 'railway:missing' ? '未识别乘车人' : String(JSON.parse(key.slice('passenger:'.length)));
  }
  if (filterState.groupBy === 'corridor') return RailwayUI.corridorLabel(key);
  if (filterState.groupBy === 'tag') return (JSON.parse(key) as string[]).join('、') || '未打标签';
  return key;
}

export function entryGroupRank(key: string): number {
  return key === 'railway:nonrailway' ? 2 : key === 'railway:missing' || key === 'railway:nocity' ? 1 : 0;
}

function createEntryGroupViewModel(
  key: string,
  contentId: string,
  groupEntries: WorkspaceEntry[],
  cardItems: EntryCardItem[],
): EntryGroupViewModel {
  const titleMap = TITLE_CLASS as Record<string, string>;
  const name = entryGroupName(key);
  const selectedCount = groupEntries.filter((entry) => selectionState.selected.has(entry.id)).length;
  const titleClass = filterState.groupBy === 'title' ? (titleMap[name] || '') : '';
  const collapseKey = JSON.stringify([activeBatchId(), filterState.groupBy, key]);
  const collapsed = collapsedEntryGroups.has(collapseKey);
  const total = groupEntries.reduce((s, entry) => s + Math.round((Number(entry.total) || 0) * 100), 0) / 100;
  const readyCount = groupEntries.filter((entry) => entry.completeness?.ready).length;
  const refundCount = typeof RailwayUI !== 'undefined'
    ? groupEntries.filter((entry) => RailwayUI.isRailway(entry as unknown as RailwayEntry) && RailwayUI.facts(entry as unknown as RailwayEntry).business_type === 'refund').length
    : 0;
  return {
    key,
    name,
    titleClass,
    collapseKey,
    collapsed,
    contentId,
    items: cardItems,
    entries: groupEntries,
    size: groupEntries.length,
    totalText: fmtMoney(total),
    readyCount,
    refundCount,
    selectedCount,
  };
}

function buildEntryGroupViewModels(entries: WorkspaceEntry[]): EntryGroupViewModel[] {
  const groups = new Map<string, WorkspaceEntry[]>();
  entries.forEach((entry) => {
    const key = entryGroupKey(entry);
    let bucket = groups.get(key);
    if (!bucket) {
      bucket = [];
      groups.set(key, bucket);
    }
    bucket.push(entry);
  });

  const railwayGrouping = filterState.groupBy === 'passenger' || filterState.groupBy === 'corridor';
  // 未知项排在方向组之后，普通发票最后；方向组之间按组名排序，去程与返程自然排在一起。
  const sorted = [...groups.entries()].sort(([a], [b]) => {
    if (!railwayGrouping) return 0;
    const byRank = entryGroupRank(a) - entryGroupRank(b);
    return byRank || (filterState.groupBy === 'corridor'
      ? entryGroupName(a).localeCompare(entryGroupName(b), 'zh-CN') : 0);
  });

  let runningCount = 0;
  return sorted.map(([key, groupEntries]) => {
    const contentId = `entryGroup${groups.size}-${runningCount}`;
    runningCount += groupEntries.length;
    const cardItems = groupEntries.map((entry) => buildEntryCardItem(entry));
    return createEntryGroupViewModel(key, contentId, groupEntries, cardItems);
  });
}
