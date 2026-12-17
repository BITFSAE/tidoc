import { createVNode, render } from 'vue';
import { RailwayUI, type RailwayEntry } from '../railway-ui';
import { AdapterUI } from '../adapter-ui';
import type { ModalApi } from '../adapter/types';
import { Api, type EntryDetail, type Profile, type ReimbursementStage } from '../api';
import { HubUI } from '../hub-ui';
import type { TidocBatch, TidocEntry } from '../hub/types';
import EntryCard from '../entries/EntryCard.vue';
import type {
  ArchivedSearchMatches,
  AttachmentCardAction,
  CheckLine,
  EntryAttachment,
  EntryCardAction,
  EntryCardBatchBadge,
  EntryCardCheckBadge,
  EntryCardHandlers,
  EntryCardViewModel,
  EntrySelectionGroup,
  MaterialRole,
  SortedCheckLine,
  WorkspaceBatch,
  WorkspaceEntry,
  WorkspaceEntryBatch,
} from '../entries/types';
import { State } from './state';
import {
  entryCardNodes,
  entryCardOrder,
  entryCardPositions,
  entrySelectionGroups,
  collapsedEntryGroups,
  $,
  $$,
  el,
  esc,
  uiIcon,
  toast,
  taskProgress,
  TITLE_CLASS,
  MOD_KEY,
  CHECK_LABEL,
  CHECK_CATEGORIES,
  CHECK_CATEGORY_LABEL,
  VIEW_GROUP_BY_KEY,
  VIEW_GROUP_BY_EXPLICIT_KEY,
  VIEW_GROUP_BY_MODES,
  historyFieldLabel,
  fmtMoney,
  dateShort,
  fmtCreatedMinute,
  iconPencil,
  iconNote,
} from './common';
import { syncHorizontalScrollers, persistViewPreference, setProfileChipHidden } from './startup';
import {
  ARCHIVED_BATCH_ID,
  activeBatchId,
  actualBatchId,
  inArchivedShelf,
  dateRangeOf,
  refreshEntries,
  renderCheckCategoryBar,
} from './filters';
import { toggleSelect, selectEntryFromCard, syncVisibleSelectionState, selectAllVisible, clearEntrySelection } from './selection';
import { loadBatches, focusBatch, openBatchReimbursementDialog, batchSharedInfo, openEntryBatchFlow, changeSelectionProfile } from './batches';
import { quickPaidFlow, quickAddAttachment, inspectionCardBadge, onlineVerificationFlow, openEntryMenu, openCheckMenu } from './actions';
import { clearAllFilters } from './events';
import { openNewEntry } from './create';
import { detailOpenSequence, openEntryDetail } from './detail';
import { addDroppedMaterialFiles } from './drop';
import { updateOcrSuggestBar } from './ocr';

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

interface CheckCategoryCounts {
  reviewed?: number;
  [key: string]: number | undefined;
}

// 卡片移入列表后，保留 Vue 挂载容器，便于移除时释放组件。
// model 包含原条目以及批次、筛选、锁定状态等派生信息。只在整表重绘时复用完全相同的卡片。
const mountedCardHosts = new WeakMap<HTMLElement, { host: HTMLElement; signature: string }>();

function unmountEntryCardNode(card: HTMLElement | null | undefined): void {
  if (!card) return;
  const mounted = mountedCardHosts.get(card);
  if (!mounted) return;
  mountedCardHosts.delete(card);
  render(null, mounted.host);
}

// ------------------------------------------------------------------ 渲染列表
export let focusedEntryCard: HTMLElement | null = null;

export function renderEntries(): void {
  const list = $('#entryList') as HTMLElement;
  const activeCard = document.activeElement?.closest?.('.entry-card') as HTMLElement | null | undefined;
  const restoreFocusId = activeCard?.dataset.entryId || null;
  const restoreDetailFocus = activeCard?.classList.contains('detail-return-focus') ?? false;
  list.dataset.density = State.density;
  const nodeMap = entryCardNodes;
  const previous = new Map(nodeMap);
  nodeMap.clear();
  entryCardOrder.length = 0;
  entryCardPositions.clear();
  entrySelectionGroups.clear();
  focusedEntryCard = null;
  const fragment = document.createDocumentFragment();
  const empty = $('#emptyState') as HTMLElement;
  const entries: WorkspaceEntry[] = State.entries;
  const emptyAll = entries.length === 0;

  if (State.groupBy !== 'none' && !emptyAll) {
    renderGroupedEntries(fragment, previous);
  } else {
    entries.forEach((e) => fragment.appendChild(entryCard(e, previous)));
  }
  if (!emptyAll) {
    const archivedBar = buildArchivedMatchBar(State.archivedSearchMatches as ArchivedSearchMatches | null);
    if (archivedBar) fragment.appendChild(archivedBar);
  }
  list.replaceChildren(fragment);
  for (const oldCard of previous.values()) unmountEntryCardNode(oldCard);

  updateListSummary();
  updateOcrSuggestBar();
  renderCheckCategoryBar();

  list.hidden = emptyAll;
  empty.hidden = !emptyAll;
  if (emptyAll) renderEmptyState();
  updateSelectionBar();
  const visibleCards = entryCards();
  if (!visibleCards.some((card) => card.dataset.entryId === State.focusedEntryId)) {
    State.focusedEntryId = visibleCards[0]?.dataset.entryId || null;
  }
  syncEntryCardFocus(State.focusedEntryId ? nodeMap.get(State.focusedEntryId) : undefined);
  if (restoreFocusId) {
    if (restoreDetailFocus) restoreEntryDetailFocus(restoreFocusId, false);
    else focusEntryCard(restoreFocusId, false);
  }
}

export function updateSelectionBar(): void {
  const entries: WorkspaceEntry[] = State.entries;
  const selectedSet = State.selected;
  const hasSelection = selectedSet.size > 0;
  const allSelected = entries.length > 0 && selectedSet.size >= entries.length
    && entries.every((entry) => selectedSet.has(entry.id));
  const reparseBtn = $('#batchReparseBtn') as HTMLButtonElement | null;
  if (reparseBtn?.classList.contains('hidden')) reparseBtn.classList.remove('hidden');
  const bar = $('#selectionBar') as HTMLElement;
  if (bar.classList.contains('empty') === hasSelection) bar.classList.toggle('empty', !hasSelection);
  const count = $('#selCount') as HTMLElement;
  const visibleIds = new Set(entries.map((entry) => entry.id));
  const hiddenSelected = [...selectedSet].filter((id) => !visibleIds.has(id)).length;
  const countText = hasSelection ? `已选 ${selectedSet.size}${hiddenSelected ? `（筛选外 ${hiddenSelected}）` : ''}` : '选择条目';
  if (count.textContent !== countText) count.textContent = countText;
  const countHint = hasSelection ? 'Shift + 点击卡片可连续选择，Esc 取消选择' : '点击卡片选择，Shift + 点击连续选择';
  if (count.dataset.tooltip !== countHint) count.dataset.tooltip = countHint;
  const selectAllBtn = $('#selectAllBtn') as HTMLButtonElement | null;
  if (selectAllBtn) {
    const disabled = !entries.length;
    if (selectAllBtn.disabled !== disabled) selectAllBtn.disabled = disabled;
    const hint = allSelected ? '取消选择当前列表' : '选择当前列表';
    const tooltip = `${hint}（${allSelected ? 'Esc' : `${MOD_KEY}A`}）`;
    if (selectAllBtn.dataset.tooltip !== tooltip) selectAllBtn.dataset.tooltip = tooltip;
    if (selectAllBtn.getAttribute('aria-label') !== hint) selectAllBtn.setAttribute('aria-label', hint);
    const label = selectAllBtn.querySelector('span');
    const labelText = allSelected ? '取消全选' : '全选';
    if (label && label.textContent !== labelText) label.textContent = labelText;
  }
  const reviewBtn = $('#batchReviewBtn') as HTMLButtonElement | null;
  const hideReview = State.quickView !== 'warning' || State.checkCategory === 'reviewed';
  if (reviewBtn && reviewBtn.classList.contains('hidden') !== hideReview) reviewBtn.classList.toggle('hidden', hideReview);
  const clearBtn = $('#clearSelBtn') as HTMLButtonElement | null;
  const hideClear = !hasSelection || (allSelected && !hiddenSelected);
  if (clearBtn && clearBtn.classList.contains('hidden') !== hideClear) clearBtn.classList.toggle('hidden', hideClear);
  [
    'clearSelBtn',
    'addToBatchBtn',
    'tagBtn',
    'changeProfileBtn',
    'batchReviewBtn',
    'batchReparseBtn',
    'batchOcrBtn',
    'batchVerificationBtn',
    'batchSummaryBtn',
    'batchExportBtn',
    'batchHubReviewBtn',
    'batchPrintBtn',
    'batchDeleteBtn',
  ].forEach((id) => {
    const btn = $('#' + id) as HTMLButtonElement | null;
    if (btn && btn.disabled === hasSelection) btn.disabled = !hasSelection;
  });
  // 批量审核只对管理员且当前在共享批次内有效；未进批次或本地批次未共享时隐藏。
  if (typeof HubUI !== 'undefined' && typeof HubUI.syncBatchReviewVisibility === 'function') {
    HubUI.syncBatchReviewVisibility();
  }
}

export const REIMB_STAGE_LABELS: Record<string, string> = {
  organizing: '整理中',
  reimbursed: '已报销',
};

export const REIMB_HISTORY_STAGE_LABELS: Record<string, string> = {
  organizing: '整理中',
  submitted_finance: '已交财务',
  reimbursed: '已报销',
};

export function batchReimbStage(batch?: { reimbursement_stage?: string } | null): ReimbursementStage {
  return batch?.reimbursement_stage === 'reimbursed' ? 'reimbursed' : 'organizing';
}

export function isBatchReimbursed(batch?: { reimbursement_stage?: string } | null): boolean {
  return batchReimbStage(batch) === 'reimbursed';
}

export function entryReimbursedBatch(entry?: WorkspaceEntry | TidocEntry | null): WorkspaceBatch | WorkspaceEntryBatch | null {
  if (!entry) return null;
  const entries: WorkspaceEntry[] = State.entries;
  const batchesCache: WorkspaceBatch[] = State.batches || [];
  const currentBatch = State.currentBatch as WorkspaceBatch | null;
  const batches = (Array.isArray(entry.batches)
    ? entry.batches
    : (entries.find((item) => item.id === entry.id)?.batches || null)) as WorkspaceEntryBatch[] | null;
  if (Array.isArray(batches)) {
    for (const b of batches) {
      if (!b?.id) continue;
      const cached = batchesCache.find((item) => item.id === b.id);
      if (b.reimbursement_stage === 'reimbursed' || (cached && isBatchReimbursed(cached))) {
        return {
          ...(cached || {}),
          ...b,
          reimbursement_stage: 'reimbursed',
          reimbursement_date: b.reimbursement_date || cached?.reimbursement_date || '',
          reimbursement_note: b.reimbursement_note || cached?.reimbursement_note || '',
        };
      }
    }
    return null;
  }
  const batchId = entry.batch_id || '';
  if (batchId) {
    const cached = (currentBatch?.id === batchId ? currentBatch : null)
      || batchesCache.find((item) => item.id === batchId);
    if (cached && isBatchReimbursed(cached)) return cached;
  }
  return null;
}

export function isEntryReimbursed(entry?: WorkspaceEntry | TidocEntry | null): boolean {
  return !!entryReimbursedBatch(entry);
}

export function selectionHasReimbursed(ids?: string[] | null): boolean {
  const entries: WorkspaceEntry[] = State.entries || [];
  const scopeEntries: WorkspaceEntry[] = (State.hubScopeEntries as WorkspaceEntry[] | null) || [];
  return (ids || []).some((id) => {
    const entry = entries.find((item) => item.id === id)
      || scopeEntries.find((item) => item.id === id);
    return entry ? isEntryReimbursed(entry) : false;
  });
}

export function buildArchivedMatchBar(
  matches: ArchivedSearchMatches | null | undefined,
  { inEmpty = false }: { inEmpty?: boolean } = {},
): HTMLElement | null {
  if (!matches || inArchivedShelf()) return null;
  const kw = (matches.keyword || (($('#filterKeyword') as HTMLInputElement | null)?.value || '')).trim();
  if (!kw) return null;
  const withFilters = Number(matches.matched_with_filters || 0);
  const keywordOnly = Number(matches.matched_keyword_only || 0);
  if (withFilters <= 0 && keywordOnly <= 0) return null;
  const bar = el('div', `archived-match-bar${inEmpty ? ' in-empty' : ''}`) as HTMLElement;
  if (withFilters > 0) {
    bar.innerHTML = `<span>已归档中还有 <b>${withFilters}</b> 条匹配</span><button type="button" class="link-btn" data-jump-archived="keep">查看已归档</button>`;
    const btn = bar.querySelector('[data-jump-archived]') as HTMLButtonElement | null;
    if (btn) {
      btn.onclick = () => {
        State.selected.clear();
        State.lastSelectedId = null;
        focusBatch(ARCHIVED_BATCH_ID);
      };
    }
  } else {
    bar.innerHTML = `<span>已归档中有 <b>${keywordOnly}</b> 条匹配「${esc(kw)}」（被当前筛选隐藏）</span><button type="button" class="link-btn" data-jump-archived="clear">清空筛选并查看已归档</button>`;
    const btn = bar.querySelector('[data-jump-archived]') as HTMLButtonElement | null;
    if (btn) {
      btn.onclick = () => {
        State.selected.clear();
        State.lastSelectedId = null;
        resetNonBatchFilters({ keepKeyword: true });
        focusBatch(ARCHIVED_BATCH_ID);
      };
    }
  }
  return bar;
}

export function updateListSummary(): void {
  const entries: WorkspaceEntry[] = State.entries;
  const batches: WorkspaceBatch[] = State.batches;
  const currentBatch = State.currentBatch as WorkspaceBatch | null;
  let sum = 0;
  let paidSum = 0;
  let modifiedCount = 0;
  entries.forEach((entry) => {
    sum += Math.round((Number(entry.total) || 0) * 100);
    const paid = Number(entry.fields?.paid_amount?.current);
    paidSum += isNaN(paid) ? 0 : Math.round(paid * 100);
    if (entryHasManualChanges(entry)) modifiedCount++;
  });
  const activeBatch = actualBatchId();
  const batch = activeBatch ? (currentBatch || batches.find((item) => item.id === activeBatch) || null) : null;
  const parts: string[] = [];
  if (batch) {
    const stage = batchReimbStage(batch);
    const reimbursed = stage === 'reimbursed';
    const datePart = reimbursed && batch.reimbursement_date ? ` · ${batch.reimbursement_date}` : '';
    const shared = typeof HubUI !== 'undefined' && HubUI.isConnected()
      ? HubUI.batchInfo(batch as unknown as TidocBatch)
      : null;
    const tipParts = reimbursed
      ? ['整批已报销（点击查看或撤回）']
      : ['点击标为已报销或查看记录'];
    if (reimbursed && batch.reimbursement_date) tipParts.push(`日期 ${batch.reimbursement_date}`);
    if (reimbursed && batch.reimbursement_note) tipParts.push(batch.reimbursement_note);
    if (shared?.state === 'error') tipParts.push('最近同步失败，显示上次已同步进度');
    if (shared?.reimbursement_needs_upgrade) tipParts.push('当前服务端较旧，未支持共享进度同步');
    const pillBody = reimbursed
      ? `${uiIcon('checkCircle', 12)}<span>已报销${esc(datePart)}</span>`
      : '<span>整理中</span>';
    parts.push(`<button type="button" class="batch-stage-pill is-${esc(stage)}" id="batchStageBtn" title="${esc(tipParts.join(' · '))}">${pillBody}</button>`);
  }
  if (entries.length) {
    parts.push(`<span><b>${entries.length}</b> 条</span>`);
    parts.push(`<span class="sep">·</span><span>合计 <b class="stats-sum">${fmtMoney(sum / 100)}</b></span>`);
    if (paidSum) parts.push(`<span class="sep">·</span><span>实付 <b style="color:var(--pass)">${fmtMoney(paidSum / 100)}</b></span>`);
    if (modifiedCount) parts.push(`<span class="sep">·</span><span>已改 <b>${modifiedCount}</b></span>`);
  }
  const refundFees = typeof RailwayUI !== 'undefined' ? RailwayUI.feeTotal(entries as unknown as RailwayEntry[]) : 0;
  if (refundFees) parts.push(`<span class="sep">·</span><span>含退票费 <b>${fmtMoney(refundFees)}</b></span>`);
  if (batch?.note) {
    if (parts.length) parts.push(`<span class="sep">·</span>`);
    parts.push(`<span class="batch-stats-note" data-tooltip="批次备注：${esc(batch.note)}">${iconNote(11)}${esc(batch.note)}</span>`);
  }
  if (batch?.stats?.by_person?.length) {
    const profileValue = ($('#filterProfile') as HTMLSelectElement | null)?.value || '';
    const byPerson = batch.stats.by_person;
    byPerson.forEach((person) => {
      if (parts.length) parts.push(`<span class="sep">·</span>`);
      const active = profileValue === person.profile_id;
      const duplicate = byPerson.some((other) => other !== person && other.name === person.name);
      const label = duplicate && person.reviewer ? `${person.name} · ${person.reviewer}` : person.name;
      parts.push(`<button type="button" class="stats-person" data-stats-profile="${esc(person.profile_id)}" aria-pressed="${active}" title="${active ? '取消报账人筛选' : `只看${esc(label)}的条目`}"><b>${esc(label)}</b> ${person.count} 条 · ${fmtMoney(person.total)}${person.incomplete ? ` · <i class="stats-person-missing">缺 ${person.incomplete}</i>` : ''}</button>`);
    });
  }
  const stats = $('#stats') as HTMLElement;
  stats.innerHTML = parts.join('');
  const stageBtn = $('#batchStageBtn') as HTMLButtonElement | null;
  if (stageBtn && batch) stageBtn.onclick = () => openBatchReimbursementDialog(batch);
  stats.querySelectorAll<HTMLButtonElement>('[data-stats-profile]').forEach((button) => {
    button.onclick = () => toggleStatsProfile(button.dataset.statsProfile || '');
  });
  if (typeof HubUI !== 'undefined' && typeof HubUI.renderBatchBar === 'function') HubUI.renderBatchBar();
  syncHorizontalScrollers();
}

export function toggleStatsProfile(profileId: string): Promise<void> {
  const select = $('#filterProfile') as HTMLSelectElement;
  select.value = select.value === profileId ? '' : profileId;
  syncFilterControlStates();
  return refreshEntries();
}

// 附件归属的方案材料角色；内置类型的角色标识与附件类型一致。
export function attachmentRoleId(attachment: Pick<EntryAttachment, 'role_id' | 'type'>): string {
  return attachment.role_id || (['invoice_pdf', 'invoice_xml'].includes(attachment.type) ? 'invoice' : attachment.type);
}

// 条目冻结的方案里的材料角色；旧数据没有方案时返回 null。
export function entryMaterialRole(entry: Pick<WorkspaceEntry, 'material_roles'>, roleId: string): MaterialRole | null {
  return (entry.material_roles || []).find((role) => role.id === roleId) || null;
}

// 方案可关闭发票查验入口；关闭后"查验"只负责补充查验单 PDF。
export function verificationVisible(entry?: Pick<WorkspaceEntry, 'verification_visible'> | null): boolean {
  if (entry && typeof entry.verification_visible === 'boolean') return entry.verification_visible;
  return AdapterUI.settings()['assist.verification_visible'] !== false;
}

export function listEntryFromDetail(entry: EntryDetail | WorkspaceEntry): WorkspaceEntry {
  const fields = entry.fields || {};
  const attachmentTypes: Record<string, number> = {};
  const roleCounts: Record<string, number> = {};
  (entry.attachments || []).forEach((attachment) => {
    attachmentTypes[attachment.type] = (attachmentTypes[attachment.type] || 0) + 1;
    if (attachment.role_definition_revision_id && attachment.role_definition_revision_id !== entry.scheme_revision_id) return;
    const role = attachmentRoleId(attachment);
    roleCounts[role] = (roleCounts[role] || 0) + 1;
  });
  return {
    ...entry,
    role_counts: roleCounts,
    fields,
    modified_fields: entry.modified_fields || [],
    attachment_count: Object.values(attachmentTypes).reduce((sum, count) => sum + count, 0),
    attachment_types: attachmentTypes,
    has_invoice: !!(attachmentTypes.invoice_pdf || attachmentTypes.invoice_xml),
    has_payment: !!attachmentTypes.payment_screenshot,
    has_physical: !!attachmentTypes.physical_image,
    has_inspection: !!attachmentTypes.inspection_pdf,
  };
}

export async function refreshEntryCard(
  entryId: string,
  currentDetail: EntryDetail | WorkspaceEntry | null = null,
): Promise<void> {
  const detail = currentDetail || await Api.getEntry(entryId);
  if (!detail) return;
  const entry = listEntryFromDetail(detail);
  const entries: WorkspaceEntry[] = State.entries;
  const index = entries.findIndex((item) => item.id === entryId);
  if (index < 0) return;
  const removedByView = (State.quickView === 'incomplete' && (entry.completeness?.status || entry.status) === 'complete')
    || (State.quickView === 'modified' && !entryHasManualChanges(entry))
    || (State.quickView === 'ocr_pending' && !entry.ocr_pending);
  const hubScopeEntries = State.hubScopeEntries as WorkspaceEntry[] | null;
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
    renderEntries();
    return;
  }
  if (State.groupBy !== 'none') {
    // 换了报账人或抬头才需要重新分组；否则就地替换卡片，只更新所在组的合计。
    const group = entrySelectionGroups.get(entryId);
    const position = group ? group.items.findIndex((item) => item.id === entryId) : -1;
    if (!group || position < 0 || group.key !== entryGroupKey(entry)) {
      renderEntries();
      return;
    }
    group.items[position] = entry;
    group.meta.innerHTML = entryGroupMeta(group.items);
  }

  const current = entryCardNodes.get(entryId);
  if (!current) return;
  const hadFocus = current.contains(document.activeElement);
  const hadDetailFocus = hadFocus && current.classList.contains('detail-return-focus');
  const replacement = entryCard(entry);
  replacement.tabIndex = entryId === State.focusedEntryId ? 0 : -1;
  current.replaceWith(replacement);
  unmountEntryCardNode(current);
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
  const keywordActive = !!($('#filterKeyword') as HTMLInputElement | null)?.value;
  const derivedViewActive = ['incomplete', 'warning', 'hub_needs_fix', 'hub_updated'].includes(State.quickView);
  const hubReviewActive = !!($('#filterHubReview') as HTMLSelectElement | null)?.value;
  if (
    relist
    || (typeof RailwayUI !== 'undefined' && RailwayUI.active())
    || (searchable && keywordActive)
    || (notes && State.notesFilter)
    || (affectsStatus && (($('#filterCheck') as HTMLSelectElement | null)?.value || derivedViewActive || hubReviewActive || State.paymentCountFilter))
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
  if (sequence !== detailOpenSequence || !modalRef.mask?.isConnected || State.activeDetailModal !== modalRef) return;
  await openEntryDetail(entryId, detail, { replaceModal: modalRef });
}

function buildEntryCardModel(e: WorkspaceEntry): EntryCardViewModel {
  const railway = typeof RailwayUI !== 'undefined' && RailwayUI.isRailway(e as unknown as RailwayEntry);
  const titleMap = TITLE_CLASS as Record<string, string>;
  const tcls = titleMap[e.title || ''] || '';
  const selectedSet = State.selected;
  const selected = selectedSet.has(e.id);
  const fields = e.fields || {};
  const notesCur = fields.notes ? (fields.notes.current || '') : '';
  const actualCur = fields.actual_item_name ? (fields.actual_item_name.current || '') : '';
  const paidCur = fields.paid_amount ? String(fields.paid_amount.current ?? '') : '';
  const paidDiff = entryHasPaidDifference(e);
  const hasManualChanges = entryHasManualChanges(e);
  const modifiedTooltip = hasManualChanges ? entryModifiedTooltip(e) : '';

  const profiles = State.profiles as Profile[];
  const profileById = State.profileById as Record<string, Profile | undefined>;
  const filterProfileVal = ($('#filterProfile') as HTMLSelectElement | null)?.value || '';
  const ownerProfile = (profiles.length > 1 && !filterProfileVal) ? profileById[e.profile_id || ''] : undefined;
  const owner = ownerProfile
    ? {
      id: e.profile_id || '',
      name: ownerProfile.name,
      tooltip: ownerProfile.reviewer ? `审核人：${ownerProfile.reviewer} · 点击编辑` : '点击编辑报账人',
    }
    : null;

  const reimbLocked = isEntryReimbursed(e);
  const focusedBatchId = actualBatchId();
  const allBatches = e.batches || [];
  const cachedBatches: WorkspaceBatch[] = State.batches || [];
  const otherBatches = allBatches.filter((batch) => batch.id !== focusedBatchId);
  const batchBadges: EntryCardBatchBadge[] = otherBatches.map((batch) => {
    const shared = !!batchSharedInfo(batch);
    const cachedBatch = cachedBatches.find((item) => item.id === batch.id);
    const reimbursed = batch.reimbursement_stage === 'reimbursed' || (!!cachedBatch && isBatchReimbursed(cachedBatch));
    const reimbDate = batch.reimbursement_date || cachedBatch?.reimbursement_date || '';
    const labelPrefix = `${batch.archived ? '已归档' : ''}${shared ? '共享批次' : '报账批次'}`;
    const tooltip = reimbursed
      ? `已报销批次：${batch.name}${reimbDate ? `（${reimbDate}）` : ''}`
      : `${labelPrefix}：${batch.name}`;
    return {
      id: batch.id,
      name: batch.name,
      archived: !!batch.archived,
      shared,
      reimbursed,
      tooltip,
      sharedIcon: shared ? uiIcon('cloud', 11) : '',
      reimbIcon: reimbursed ? uiIcon('checkCircle', 11, 'badge-reimb-ico') : '',
    };
  });

  const itemTitle = actualCur || (e.items && e.items[0] && (e.items[0].actual_name || e.items[0].name)) || '未填物资名称';
  const currentBatch = State.currentBatch as WorkspaceBatch | null;
  const batchNote = currentBatch?.entry_notes?.[e.id] || '';

  const hasRoles = !!e.material_roles?.length;
  const quickRole = (roleId: string): boolean => {
    if (!hasRoles) return true;
    const role = entryMaterialRole(e, roleId);
    return !!role && role.presentation !== 'hidden' && !!role.quick_action;
  };
  const roleRequired = (roleId: string): boolean => {
    const role = entryMaterialRole(e, roleId);
    if (!role) return false;
    return typeof role.required === 'boolean'
      ? role.required
      : ((role.min_count || 0) > 0 || (e.diagnostics || []).some((d) => ['MATERIAL_REQUIRED', 'RULE_MATERIAL_REQUIRED'].includes(d.code || '') && d.target === roleId));
  };
  const paidRequired = typeof e.paid_required === 'boolean'
    ? e.paid_required
    : (e.diagnostics || []).some((d) => d.code === 'RULE_FIELD_REQUIRED' && ['entry.paid_amount', 'invoice.paid_amount'].includes(d.target || ''));
  const physicalRole = entryMaterialRole(e, 'physical_image');
  const materialReqs = State.materialRequirements as Record<string, boolean | undefined>;
  const showPhysicalAction = hasRoles
    ? !!physicalRole && physicalRole.presentation !== 'hidden'
      && (!!e.has_physical || !!physicalRole.quick_action || (typeof physicalRole.required === 'boolean' ? physicalRole.required : (physicalRole.min_count || 0) > 0))
    : !!(materialReqs.physical_image || e.has_physical);

  const paymentCount = Number(e.attachment_types?.payment_screenshot || 0);
  const onlineVerify = verificationVisible(e) && !railway;
  const inspectionBadge = inspectionCardBadge(e);
  const inspectTooltip = (inspectionBadge.tip ? `${inspectionBadge.tip}。` : '') + (onlineVerify
    ? (e.has_inspection ? '左键重新查验或补充；右键打开已有查验单' : '打开官网查验并自动归档 PDF')
    : (e.has_inspection ? '左键补充查验单 PDF；右键打开已有查验单' : '添加查验单 PDF'));

  return {
    id: e.id,
    railway,
    railwayEntry: e as unknown as RailwayEntry,
    titleClass: tcls,
    selected,
    ariaLabel: `${itemCardLabel(e)}，${e.title ? `${e.title}，` : ''}${fmtMoney(e.total)}`,
    titleTooltip: entryTitleTooltip(e),
    showTitleDot: State.groupBy !== 'title' && !($('#filterTitle') as HTMLSelectElement | null)?.value,
    hasTitle: !!e.title,
    itemTitle,
    owner,
    hasBatches: allBatches.length > 0,
    batchBadges,
    hubBadgeHtml: typeof HubUI !== 'undefined' && typeof HubUI.badgeHtml === 'function'
      ? HubUI.badgeHtml(e as unknown as TidocEntry)
      : '',
    checkBadge: entryCheckBadgeData(e),
    hasManualChanges,
    modifiedTooltip,
    ocrPending: !!e.ocr_pending,
    sellerText: e.seller || '未识别销售方',
    sellerTooltip: e.seller || '',
    invoiceNoText: e.invoice_no || '无发票号',
    invoiceDateText: dateShort(e.invoice_date),
    createdAtText: State.showCreatedAt && e.created_at ? fmtCreatedMinute(e.created_at) : '',
    notesCur,
    tags: Array.isArray(e.tags) ? e.tags : [],
    batchNote,
    hubCardNoteHtml: typeof HubUI !== 'undefined' && typeof HubUI.cardNoteHtml === 'function'
      ? HubUI.cardNoteHtml(e as unknown as TidocEntry)
      : '',
    totalText: String(fmtMoney(e.total)),
    paidDiff,
    paidCur,
    paidText: String(fmtMoney(paidCur)),
    reimbLocked,
    hasInvoice: !!e.has_invoice,
    invoiceTooltip: e.has_invoice ? '左键补充发票 PDF；右键打开已有材料' : '添加发票 PDF',
    showPaidAction: !railway || paidRequired || paidDiff,
    paidTooltip: paidCur ? '已填写实付金额；点击修改' : '填写实付金额',
    showPayAction: quickRole('payment_screenshot') && (!railway || roleRequired('payment_screenshot') || !!e.has_payment),
    hasPayment: !!e.has_payment,
    paymentCount,
    payTooltip: e.has_payment ? `已有 ${paymentCount} 张付款截图；左键继续添加，右键打开最近一张` : '添加付款截图',
    showInspectAction: quickRole('inspection_pdf') && (!railway || roleRequired('inspection_pdf') || !!e.has_inspection),
    hasInspection: !!e.has_inspection,
    inspectTooltip,
    inspectionBadgeHtml: inspectionBadge.html || '',
    onlineVerify,
    adapterActionsHtml: AdapterUI.cardActions(e as unknown as Parameters<typeof AdapterUI.cardActions>[0]),
    showPhysicalAction,
    hasPhysical: !!e.has_physical,
    physicalTooltip: e.has_physical ? '左键继续添加实物图；右键打开已有实物图' : '添加实物图',
    showHubApprove: typeof HubUI !== 'undefined' && typeof HubUI.canQuickApprove === 'function' && HubUI.canQuickApprove(e as unknown as TidocEntry),
    showHubReturn: typeof HubUI !== 'undefined' && typeof HubUI.canQuickReturn === 'function' && HubUI.canQuickReturn(e as unknown as TidocEntry),
    pencilIconHtml: iconPencil(11),
    noteIconHtml: iconNote(12),
  };
}

function buildEntryCardHandlers(e: WorkspaceEntry, model: EntryCardViewModel): EntryCardHandlers {
  const lockedMessage = '已报销锁定，如需调整请先撤回已报销';
  return {
    onCardClick(card, shiftKey) {
      syncEntryCardFocus(card);
      card.focus({ preventScroll: true });
      selectEntryFromCard(e.id, shiftKey);
    },
    onCardFocus(card) {
      syncEntryCardFocus(card);
    },
    onCardKeydown(ev) {
      handleEntryCardKeydown(ev, e);
    },
    onCardContextMenu(ev) {
      openEntryMenu(ev.clientX, ev.clientY, e, {});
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
        const added = await addDroppedMaterialFiles(e.id, [...(ev.dataTransfer?.files || [])], progress);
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
      changeSelectionProfile([e.id], e.profile_id || '');
    },
    onOcrClick() {
      void openEntryDetail(e.id);
    },
    onCheckClick(ev) {
      const target = ev.currentTarget as HTMLElement | null;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      openCheckMenu(rect.left, rect.bottom + 4, e);
    },
    onBatchClick() {
      if (model.reimbLocked) {
        toast(lockedMessage, 'err');
        return;
      }
      void openEntryBatchFlow(e);
    },
    async onCardAction(action: EntryCardAction, button: HTMLElement | null) {
      if (action === 'detail') {
        await openEntryDetail(e.id);
        return;
      }
      if (model.reimbLocked) {
        toast(lockedMessage, 'err');
        return;
      }
      if (action === 'hub-approve') await HubUI.quickApproveEntry(e as unknown as TidocEntry, { button: button as HTMLButtonElement | undefined });
      else if (action === 'hub-return') await HubUI.openReturnDialog(e as unknown as TidocEntry);
      else if (action === 'invoice') await quickAddAttachment(e.id, 'invoice_pdf');
      else if (action === 'paid') await quickPaidFlow(e);
      else if (action === 'pay') await quickAddAttachment(e.id, 'payment_screenshot');
      else if (action === 'physical') await quickAddAttachment(e.id, 'physical_image');
      else if (action === 'inspect') await (model.onlineVerify ? onlineVerificationFlow(e.id) : quickAddAttachment(e.id, 'inspection_pdf'));
    },
    async onAttachmentContextMenu(action: AttachmentCardAction) {
      await openCardAttachment(e, action);
    },
    onLockedAction() {
      toast(lockedMessage, 'err');
    },
    onMount(card, right) {
      if (model.adapterActionsHtml) {
        AdapterUI.bindCardActions(right, e as unknown as Parameters<typeof AdapterUI.bindCardActions>[1]);
      }
      // Tab 在卡片之间移动（见 stepEntryTab），卡片里的按钮不进 Tab 顺序；
      // 键盘操作这些按钮的功能走 Enter 打开的详情，或菜单键打开的条目菜单。
      if (model.adapterActionsHtml || model.hubBadgeHtml) {
        card.querySelectorAll('button').forEach((button) => {
          button.tabIndex = -1;
        });
      }
    },
  };
}

export function entryCard(e: WorkspaceEntry, previous?: Map<string, HTMLElement>): HTMLElement {
  const model = buildEntryCardModel(e);
  const signature = JSON.stringify(model);
  const oldCard = previous?.get(e.id);
  let card: HTMLElement;
  if (oldCard && mountedCardHosts.get(oldCard)?.signature === signature) {
    previous.delete(e.id);
    card = oldCard;
    card.tabIndex = -1;
    card.classList.remove('card-dragging', 'detail-return-focus');
    // 选中态会在点击时直接写入 DOM，可能与上次渲染的值不同。
    card.classList.toggle('selected', model.selected);
    card.setAttribute('aria-selected', String(model.selected));
  } else {
    const host = document.createElement('div');
    const handlers = buildEntryCardHandlers(e, model);
    render(createVNode(EntryCard, { model, handlers }), host);
    card = host.firstElementChild as HTMLElement;
    mountedCardHosts.set(card, { host, signature });
  }

  const cardPositions = entryCardPositions;
  const cardOrder = entryCardOrder;
  const cardNodes = entryCardNodes;
  const position = cardPositions.get(e.id);
  if (position === undefined) {
    cardPositions.set(e.id, cardOrder.length);
    cardOrder.push(card);
  } else {
    cardOrder[position] = card;
  }
  cardNodes.set(e.id, card);
  return card;
}

// 卡片的抬头提示；不在方案抬头列表里时注明（工具栏筛选也有对应的提示点）。
export function entryTitleTooltip(entry: Pick<WorkspaceEntry, 'title' | 'title_profile'>): string {
  const name = entry.title || '';
  if (!name) return '抬头：未填写';
  const titleProfiles = State.titleProfiles as Array<{ name?: string }>;
  const configured = !!entry.title_profile || titleProfiles.some((title) => title.name === name);
  return configured ? `抬头：${name}` : `抬头：${name}（方案里没有这个抬头）`;
}

export function itemCardLabel(entry: WorkspaceEntry): string {
  if (typeof RailwayUI !== 'undefined' && RailwayUI.isRailway(entry as unknown as RailwayEntry)) {
    const rail = entry as unknown as RailwayEntry;
    return `${RailwayUI.route(rail)}，乘车人 ${RailwayUI.facts(rail).passenger_name || '未识别'}，发票号 ${entry.invoice_no || '无'}`;
  }
  const fields = entry.fields || {};
  const actual = fields.actual_item_name?.current;
  const item = actual || entry.items?.[0]?.actual_name || entry.items?.[0]?.name || '未填物资名称';
  return `${item}，${entry.seller || '未识别销售方'}，发票号 ${entry.invoice_no || '无'}`;
}

export function entryCards(): HTMLElement[] {
  const cardOrder = entryCardOrder;
  const groupMap = entrySelectionGroups;
  return State.groupBy === 'none'
    ? cardOrder
    : cardOrder.filter((card) => !groupMap.get(card.dataset.entryId || '')?.collapsed);
}

export function syncEntryCardFocus(card: HTMLElement | null | undefined): void {
  const groupMap = entrySelectionGroups;
  if (!card || groupMap.get(card.dataset.entryId || '')?.collapsed || card === focusedEntryCard) return;
  if (focusedEntryCard) focusedEntryCard.tabIndex = -1;
  focusedEntryCard = card;
  State.focusedEntryId = card.dataset.entryId || null;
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
    if (!State.lastSelectedId) State.lastSelectedId = currentId;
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
  const index = State.groupBy === 'none'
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
  } else if (key === 'Escape' && State.selected.size) {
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

export function sameMoney(a: unknown, b: unknown): boolean {
  const x = Number(a);
  const y = Number(b);
  if (!isFinite(x) || !isFinite(y)) return String(a || '') === String(b || '');
  return Math.round(x * 100) === Math.round(y * 100);
}

export function entryHasPaidDifference(entry?: WorkspaceEntry | null): boolean {
  const paid = entry?.fields?.paid_amount?.current;
  return !!String(paid ?? '').trim() && !sameMoney(paid, entry?.total);
}

export function entryHasManualChanges(entry?: WorkspaceEntry | null): boolean {
  return !!entry?.modified_fields?.length;
}

// 识别提醒在库里用「；」分隔；显示时逐条分行，去掉类别标记。条目上的提醒由后端拆好（check_lines），
// 这里只给导入预览这类还没落库的校验结果用。
export function checkMessageLines(message: unknown): string[] {
  return String(message || '').split('；').map((part) => part.trim()).filter(Boolean)
    .map((part) => part.replace(/^\[(?:发票金额|发票信息|抬头税号|付款截图识别|查验单)\]\s*/, ''));
}

function entryCheckBadgeData(e: WorkspaceEntry): EntryCardCheckBadge | null {
  if (!e.check_status || e.check_status === 'pass') return null;
  const lines = e.check_lines || [];
  const checkCategoryLabel = CHECK_CATEGORY_LABEL as Record<string, string | undefined>;
  if (e.check_status === 'warning') {
    const open = e.check_open || [];
    if (!open.length) return null;
    const describe = (line: CheckLine) => `${checkCategoryLabel[line.category] || '其他'}：${line.text}`;
    const labelOf = (id: string) => (id === 'other' ? '识别提醒' : (checkCategoryLabel[id] || '识别提醒'));
    const label = open.length === 1 ? labelOf(open[0]) : `${labelOf(open[0])}等 ${open.length} 类`;
    const pending = lines.filter((line) => !line.reviewed).map(describe);
    const tooltip = ['识别提醒', ...pending, lines.length ? '点击逐条核对' : ''].filter(Boolean).join('\n');
    return { kind: 'warning', status: 'warning', label, tooltip };
  }
  const checkLabelMap = CHECK_LABEL as Record<string, string | undefined>;
  const tooltip = lines.map((line) => line.text).join('\n');
  return {
    kind: 'other',
    status: e.check_status,
    label: checkLabelMap[e.check_status] || '',
    tooltip,
  };
}

// 卡片上的校验标记：识别提醒写出类别，点开可逐条核对；全部核对过后不占卡片视觉。
// 严重问题照旧，只显示不可点。
export function entryCheckBadge(e: WorkspaceEntry): string {
  const badge = entryCheckBadgeData(e);
  if (!badge) return '';
  if (badge.kind === 'warning') {
    return `<button type="button" class="badge warning badge-action" data-card-check data-tooltip="${esc(badge.tooltip)}">${esc(badge.label)}</button>`;
  }
  return `<span class="badge ${esc(badge.status)}"${badge.tooltip ? ` data-tooltip="${esc(badge.tooltip)}"` : ''}>${esc(badge.label)}</span>`;
}

// 待核对的按类别排在前面，已核对的排在后面；index 是在 check_lines 里的原位置。
export function sortedCheckLines(e: WorkspaceEntry): SortedCheckLine[] {
  const order: Record<string, number> = Object.fromEntries(CHECK_CATEGORIES.map(([id], index) => [id, index]));
  return (e.check_lines || [])
    .map((line, index) => ({ ...line, index }))
    .sort((a, b) => (Number(a.reviewed) - Number(b.reviewed)) || ((order[a.category] ?? 99) - (order[b.category] ?? 99)) || (a.index - b.index));
}

// 详情里的逐条提醒：待核对的在前，已核对的灰显在后，可撤销。严重问题的条目不能逐条核对。
export function checkLinesHtml(e: WorkspaceEntry): string {
  const lines = sortedCheckLines(e);
  if (!lines.length) return '';
  const checkCategoryLabel = CHECK_CATEGORY_LABEL as Record<string, string | undefined>;
  const reviewable = e.check_status === 'warning' && !isEntryReimbursed(e);
  const pending = lines.filter((line) => !line.reviewed);
  const rows = lines.map((line) => `
    <li class="check-line${line.reviewed ? ' reviewed' : ''}">
      <span class="check-line-cat">${esc(checkCategoryLabel[line.category] || '其他')}</span>
      <span class="check-line-text">${esc(line.text)}</span>
      ${reviewable ? (line.reviewed
        ? `<span class="check-line-state">已核对</span><button type="button" class="link-btn" data-check-review="${line.index}" data-reviewed="0">撤销</button>`
        : `<button type="button" class="link-btn" data-check-review="${line.index}" data-reviewed="1" title="核对过、没有问题时点这里，这条提醒不再列入「识别提醒」">标为已核对</button>`) : ''}
    </li>`).join('');
  const all = reviewable && pending.length > 1
    ? '<button type="button" class="link-btn check-review-all" data-check-review-all>全部标为已核对</button>' : '';
  return `<div class="hint warn compact-hint check-lines-block"><ul class="check-lines">${rows}</ul>${all}</div>`;
}

// 详情里核对或撤销提醒：就地刷新提醒块和标题标记，不重开详情，便于连续核对几条。
export function bindCheckLineActions(body: HTMLElement, entryId: string, lines: CheckLine[]): void {
  const run = async (texts: string[], reviewed: boolean) => {
    try {
      const detail = await Api.reviewCheckLines(entryId, texts, reviewed, State.currentProfileId || undefined);
      const block = body.querySelector('[data-check-block]') as HTMLElement | null;
      if (block) block.innerHTML = checkLinesHtml(detail);
      const badge = body.querySelector('[data-detail-check-badge]') as HTMLElement | null;
      if (badge) badge.innerHTML = detailCheckBadge(detail);
      bindCheckLineActions(body, entryId, detail.check_lines || []);
      await syncEntryAfterChange(entryId, { affectsStatus: true }, detail);
    } catch (err) {
      toast((err as Error).message, 'err');
    }
  };
  const block = body.querySelector('[data-check-block]');
  if (!block) return;
  block.querySelectorAll<HTMLButtonElement>('[data-check-review]').forEach((button) => {
    button.onclick = () => {
      const line = lines[Number(button.dataset.checkReview)];
      if (line) void run([line.text], button.dataset.reviewed === '1');
    };
  });
  const all = block.querySelector('[data-check-review-all]') as HTMLButtonElement | null;
  if (all) all.onclick = () => void run(lines.filter((line) => !line.reviewed).map((line) => line.text), true);
}

export function detailCheckBadge(e: WorkspaceEntry): string {
  if (!e.check_status || e.check_status === 'pass') return '';
  if (e.check_status === 'warning' && !(e.check_open || []).length) return '';
  const checkLabelMap = CHECK_LABEL as Record<string, string | undefined>;
  return `<span class="badge ${esc(e.check_status)}">${checkLabelMap[e.check_status] || ''}</span>`;
}

export function entryModifiedTooltip(entry?: WorkspaceEntry | null): string {
  const fields = entry?.fields || {};
  const changes: string[] = [];
  for (const key of entry?.modified_fields || []) {
    const row = fields[key];
    const label = historyFieldLabel(key);
    if (row) {
      const before = key === 'paid_amount' ? fmtMoney(row.origin) : String(row.origin || '空');
      const after = key === 'paid_amount' ? fmtMoney(row.current) : String(row.current || '空');
      changes.push(`${label}：“${before}”→“${after}”`);
    } else {
      const current = entry?.[key as keyof WorkspaceEntry];
      changes.push(current && typeof current !== 'object' ? `${label}人工修改，当前为“${String(current)}”` : `${label}人工修改`);
    }
  }
  return changes.length ? `已修改：${changes.join('\n')}` : '当前保留人工修改结果，详情中可查看修改记录';
}

export function toggleEntryGroup(group: EntrySelectionGroup): void {
  const collapsedSet = collapsedEntryGroups;
  group.collapsed = !group.collapsed;
  if (group.collapsed) collapsedSet.add(group.collapseKey);
  else collapsedSet.delete(group.collapseKey);
  group.content.hidden = group.collapsed;
  group.toggle.setAttribute('aria-expanded', String(!group.collapsed));
  if (group.collapsed && group.items.some((entry) => entry.id === State.lastSelectedId)) {
    State.lastSelectedId = null;
  }
  if (group.collapsed && group.items.some((entry) => entry.id === State.focusedEntryId)) {
    if (focusedEntryCard) focusedEntryCard.tabIndex = -1;
    focusedEntryCard = null;
    State.focusedEntryId = null;
  }
  if (!focusedEntryCard) syncEntryCardFocus(entryCards()[0]);
}

// 每组独占整行的小标题，卡片放在各自的网格里，折叠不改变选择。
export function entryGroupKey(entry: WorkspaceEntry): string {
  if (State.groupBy === 'passenger') {
    const rail = entry as unknown as RailwayEntry;
    if (!RailwayUI.isRailway(rail)) return 'railway:nonrailway';
    // 与筛选、下拉选项同样去掉首尾空白，避免同名乘车人被拆成两组。
    const name = (RailwayUI.facts(rail).passenger_name || '').trim();
    return name ? 'passenger:' + JSON.stringify(name) : 'railway:missing';
  }
  if (State.groupBy === 'corridor') return RailwayUI.corridorKey(entry as unknown as RailwayEntry);
  if (State.groupBy === 'tag') {
    return JSON.stringify([...new Set<string>(entry.tags || [])].sort((a, b) => a.localeCompare(b, 'zh-CN')));
  }
  const profileById = State.profileById as Record<string, Profile | undefined>;
  return State.groupBy === 'profile'
    ? (profileById[entry.profile_id || '']?.name || '未知报账人')
    : (entry.title || '未标注抬头');
}

// 分组的显示名；铁路分组把未知项和普通发票单独成组。
export function entryGroupName(key: string): string {
  if (State.groupBy === 'passenger') {
    return key === 'railway:nonrailway' ? '非铁路发票'
      : key === 'railway:missing' ? '未识别乘车人' : String(JSON.parse(key.slice('passenger:'.length)));
  }
  if (State.groupBy === 'corridor') return RailwayUI.corridorLabel(key);
  if (State.groupBy === 'tag') return (JSON.parse(key) as string[]).join('、') || '未打标签';
  return key;
}

export function entryGroupRank(key: string): number {
  return key === 'railway:nonrailway' ? 2 : key === 'railway:missing' || key === 'railway:nocity' ? 1 : 0;
}

export function entryGroupMeta(items: WorkspaceEntry[]): string {
  const total = items.reduce((s, e) => s + Math.round((Number(e.total) || 0) * 100), 0) / 100;
  const ready = items.filter((e) => e.completeness?.ready).length;
  const fees = typeof RailwayUI !== 'undefined'
    ? items.filter((e) => RailwayUI.isRailway(e as unknown as RailwayEntry) && RailwayUI.facts(e as unknown as RailwayEntry).business_type === 'refund')
    : [];
  return `<b>${items.length}</b> 条 · 合计 <b>${fmtMoney(total)}</b> · 齐备 ${ready}/${items.length}${fees.length ? ` · 含 ${fees.length} 笔退票费` : ''}`;
}

export function renderGroupedEntries(list: DocumentFragment | HTMLElement, previous?: Map<string, HTMLElement>): void {
  const entries: WorkspaceEntry[] = State.entries;
  const selectedSet = State.selected;
  const groupMap = entrySelectionGroups;
  const collapsedSet = collapsedEntryGroups;
  const titleMap = TITLE_CLASS as Record<string, string>;

  const groups = new Map<string, WorkspaceEntry[]>();
  entries.forEach((e) => {
    const k = entryGroupKey(e);
    let bucket = groups.get(k);
    if (!bucket) {
      bucket = [];
      groups.set(k, bucket);
    }
    bucket.push(e);
  });

  const railwayGrouping = State.groupBy === 'passenger' || State.groupBy === 'corridor';
  // 未知项排在方向组之后，普通发票最后；方向组之间按组名排序，去程与返程自然排在一起。
  [...groups.entries()].sort(([a], [b]) => {
    if (!railwayGrouping) return 0;
    const byRank = entryGroupRank(a) - entryGroupRank(b);
    return byRank || (State.groupBy === 'corridor'
      ? entryGroupName(a).localeCompare(entryGroupName(b), 'zh-CN') : 0);
  }).forEach(([key, items]) => {
    const name = entryGroupName(key);
    const selectedCount = items.filter((e) => selectedSet.has(e.id)).length;
    const tcls = State.groupBy === 'title' ? (titleMap[name] || '') : '';

    const section = el('section', 'entry-group') as HTMLElement;
    const content = el('div', 'entry-group-cards') as HTMLElement;
    content.id = `entryGroup${groups.size}-${groupMap.size}`;
    const collapseKey = JSON.stringify([activeBatchId(), State.groupBy, key]);
    const collapsed = collapsedSet.has(collapseKey);
    content.hidden = collapsed;
    const head = el('div', 'group-head' + (tcls ? ' ' + tcls : '')) as HTMLElement;
    head.innerHTML = `
      <button type="button" class="group-sel" role="checkbox" aria-checked="${selectedCount === items.length ? 'true' : selectedCount ? 'mixed' : 'false'}" aria-label="选择${esc(name)}这组" title="选中/取消这组">${selectedCount === items.length ? '✓' : selectedCount ? '−' : ''}</button>
      <button type="button" class="group-toggle" aria-expanded="${!collapsed}" aria-controls="${content.id}">
        <span class="group-name" title="${esc(name)}">${esc(name)}</span>
        <span class="group-meta">${entryGroupMeta(items)}</span>
      </button>`;
    // items 与单卡刷新共用：分组不变时只替换卡片并更新这一组的合计。
    const group: EntrySelectionGroup = {
      key,
      items,
      meta: head.querySelector('.group-meta') as HTMLElement,
      button: head.querySelector('.group-sel') as HTMLButtonElement,
      toggle: head.querySelector('.group-toggle') as HTMLButtonElement,
      content,
      collapseKey,
      collapsed,
      size: items.length,
      selectedCount,
    };
    items.forEach((e) => groupMap.set(e.id, group));
    group.button.onclick = () => {
      if (group.selectedCount === group.size) items.forEach((e) => selectedSet.delete(e.id));
      else items.forEach((e) => selectedSet.add(e.id));
      syncVisibleSelectionState(items.map((e) => e.id));
    };
    group.toggle.onclick = () => toggleEntryGroup(group);
    section.append(head, content);
    list.appendChild(section);
    items.forEach((e) => content.appendChild(entryCard(e, previous)));
  });
}

export function renderEmptyState(): void {
  const hasFilter = hasAnyFilter();
  const fieldVal = (id: string): string => ($('#' + id) as HTMLInputElement | HTMLSelectElement | null)?.value || '';
  // 批次栏聚焦（含「已归档」）本身不算普通筛选；只有搜索/状态/日期等条件才应显示“没有匹配”。
  const hasNonBatchFilter = !!(
    fieldVal('filterCheck') || fieldVal('filterProfile') ||
    fieldVal('filterTitle') || fieldVal('filterKeyword') || fieldVal('filterAmountMin') ||
    fieldVal('filterAmountMax') || fieldVal('filterDateFrom') || fieldVal('filterDateTo') ||
    State.tagFilter || State.notesFilter || State.paymentCountFilter || State.quickView !== 'all' ||
    (typeof RailwayUI !== 'undefined' && RailwayUI.active())
  );
    const batches: WorkspaceBatch[] = State.batches;
  const hasArchivedEntries = batches.some((batch) => batch.archived && (batch.stats?.count || 0) > 0);
  const illus = $('#emptyIllus') as HTMLElement;
  const emptyTitle = $('#emptyTitle') as HTMLElement;
  const emptySub = $('#emptySub') as HTMLElement;
  const emptyNew = $('#emptyNew') as HTMLButtonElement;
  const checkCategoryCounts = State.checkCategoryCounts as CheckCategoryCounts | null;
  if (inArchivedShelf()) {
    if (hasNonBatchFilter) {
      illus.innerHTML = '<svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="21" cy="21" r="13"/><path d="m31 31 7 7M16 21h10M21 16v10"/></svg>';
      emptyTitle.textContent = '没有匹配的条目';
      emptySub.textContent = '清掉一些筛选，或换个关键词、抬头。';
      emptyNew.textContent = '清空筛选';
      emptyNew.onclick = () => clearAllFilters();
    } else {
      illus.innerHTML = '<svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17h34v24H7z"/><path d="M5 11h38v6H5zM18 25h12"/></svg>';
      emptyTitle.textContent = '还没有归档条目';
      emptySub.textContent = '批次归档后，其中的条目会放在这里。';
      emptyNew.textContent = '返回在办';
      emptyNew.onclick = () => focusBatch('');
    }
  } else if (!hasFilter && hasArchivedEntries) {
    illus.innerHTML = '<svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17h34v24H7z"/><path d="M5 11h38v6H5zM18 25h12"/></svg>';
    emptyTitle.textContent = '在办没有条目';
    emptySub.textContent = '当前要处理的条目都已完成批次并归档；可到「已归档」查看或恢复。';
    emptyNew.textContent = '查看已归档';
    emptyNew.onclick = () => focusBatch(ARCHIVED_BATCH_ID);
  } else if (State.quickView === 'warning' && !State.checkCategory && checkCategoryCounts?.reviewed) {
    illus.innerHTML = '<svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="24" cy="24" r="16"/><path d="m16.5 24.5 5 5 10-11"/></svg>';
    emptyTitle.textContent = '提醒都已核对';
    emptySub.textContent = '核对过的条目在「已核对」里，可以随时撤销。';
    emptyNew.textContent = '查看已核对';
    emptyNew.onclick = () => setQuickView('warning', 'reviewed');
  } else if (hasFilter) {
    illus.innerHTML = '<svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="21" cy="21" r="13"/><path d="m31 31 7 7M16 21h10M21 16v10"/></svg>';
    emptyTitle.textContent = '没有匹配的条目';
    emptySub.textContent = '清掉一些筛选，或换个关键词、抬头。';
    emptyNew.textContent = '清空筛选';
    emptyNew.onclick = () => clearAllFilters();
  } else {
    illus.innerHTML = '<svg viewBox="0 0 48 48" width="42" height="42" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14h22l6 6v22a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V16a2 2 0 0 1 2-2z"/><path d="M31 14v6h6M14 26h16M14 32h12M14 38h8"/><path d="M9 14l3-5h18l3 5" opacity=".6"/></svg>';
    emptyTitle.textContent = '还没有报账条目';
    emptySub.textContent = '上传一张发票，开始整理报账凭证。';
    emptyNew.textContent = '新建第一条';
    emptyNew.onclick = () => openNewEntry();
  }
  const emptyBox = $('#emptyState') as HTMLElement;
  emptyBox.querySelector('.archived-match-bar')?.remove();
  const archivedBar = buildArchivedMatchBar(State.archivedSearchMatches as ArchivedSearchMatches | null, { inEmpty: true });
  if (archivedBar) emptyBox.appendChild(archivedBar);
}

export function syncGroupingControls(): void {
  const labels: Record<string, string> = { title: '抬头', profile: '报账人', tag: '标签' };
  ($$('[data-group-by]') as HTMLElement[]).forEach((button) => {
    const mode = button.dataset.groupBy || '';
    const active = State.groupBy === mode;
    const action = `${active ? '取消' : ''}按${labels[mode] || mode}分组`;
    button.setAttribute('aria-pressed', String(active));
    button.setAttribute('aria-label', action);
    button.dataset.tooltip = `点击${action}；右侧下拉框用于筛选`;
  });
}

export function setEntryGrouping(mode: string, { persist = true }: { persist?: boolean } = {}): void {
  if (!VIEW_GROUP_BY_MODES.includes(mode)) return;
  State.groupBy = mode;
  // 只有用户自己切换分组时才算显式选择，之后不再被默认规则覆盖。
  if (persist) {
    State.groupByExplicit = true;
    persistViewPreference(VIEW_GROUP_BY_KEY, mode);
    persistViewPreference(VIEW_GROUP_BY_EXPLICIT_KEY, '1');
  }
  syncGroupingControls();
  if (typeof RailwayUI !== 'undefined') RailwayUI.syncControls();
  // 只按报账人分组时即使只有一个报账人也保留筛选下拉，方便直接取消该分组。
  setProfileChipHidden(State.profiles);
  renderEntries();
}

export function toggleEntryGrouping(mode: string): void {
  setEntryGrouping(State.groupBy === mode ? 'none' : mode);
}

export function syncFilterControlStates(): void {
  const kw = $('#filterKeyword') as HTMLInputElement | null;
  kw?.closest('.search')?.classList.toggle('is-filtered', !!kw.value);

  ['filterTitle', 'filterProfile', 'filterTag', 'filterHubReview'].forEach((id) => {
    const control = $('#' + id) as HTMLSelectElement | null;
    control?.closest('.chip-select')?.classList.toggle('is-filtered', !!control.value);
  });
  syncGroupingControls();
  const dateRange = [
    ($('#filterDateFrom') as HTMLInputElement | null)?.value || '',
    ($('#filterDateTo') as HTMLInputElement | null)?.value || '',
  ].join();
  ($$('[data-date-range]') as HTMLElement[]).forEach((btn) => {
    btn.classList.toggle('active', dateRange === dateRangeOf(btn.dataset.dateRange).join());
  });

  const advancedGroups = [
    ['filterDateFrom', 'filterDateTo'],
    ['filterAmountMin', 'filterAmountMax'],
    ['filterCheck'],
    ['filterNotes'],
    ['filterPaymentCount'],
  ];
  let hasAdvancedFilter = !!($('#filterTrain') as HTMLInputElement | null)?.value;
  advancedGroups.forEach((ids) => {
    const filtered = ids.some((id) => !!($('#' + id) as HTMLInputElement | HTMLSelectElement | null)?.value);
    const field = $('#' + ids[0])?.closest('.adv-field');
    field?.classList.toggle('is-filtered', filtered);
    hasAdvancedFilter ||= filtered;
  });

  const toggle = $('#advancedToggle') as HTMLElement | null;
  toggle?.classList.toggle('is-filtered', hasAdvancedFilter);
  if (toggle) toggle.title = hasAdvancedFilter ? '已启用高级筛选' : '高级筛选';

  if (typeof RailwayUI !== 'undefined') RailwayUI.syncControls();
  const clearButton = $('#clearFilters') as HTMLButtonElement | null;
  if (clearButton) clearButton.disabled = !hasAnyFilter();
}

export function hasAnyFilter(): boolean {
  const fieldVal = (id: string): string => ($('#' + id) as HTMLInputElement | HTMLSelectElement | null)?.value || '';
  return !!(
    fieldVal('filterCheck') || fieldVal('filterProfile') || fieldVal('filterTitle') ||
    fieldVal('filterKeyword') || fieldVal('filterAmountMin') || fieldVal('filterAmountMax') ||
    fieldVal('filterDateFrom') || fieldVal('filterDateTo') || fieldVal('filterHubReview') ||
    State.tagFilter || State.notesFilter || State.paymentCountFilter || State.batchFilter ||
    State.quickView !== 'all' || (typeof RailwayUI !== 'undefined' && RailwayUI.active())
  );
}

export function updateQuickViewButtons(): void {
  ($$('[data-view]') as HTMLElement[]).forEach((b) => b.classList.toggle('active', b.dataset.view === State.quickView));
}

export function resetNonBatchFilters({ keepKeyword = false }: { keepKeyword?: boolean } = {}): void {
  [
    'filterCheck',
    'filterProfile',
    'filterTitle',
    ...(keepKeyword ? [] : ['filterKeyword']),
    'filterAmountMin',
    'filterAmountMax',
    'filterDateFrom',
    'filterDateTo',
    'filterTag',
    'filterHubReview',
    'filterNotes',
    'filterPaymentCount',
  ].forEach((id) => {
    const n = $('#' + id) as HTMLInputElement | HTMLSelectElement | null;
    if (n) n.value = '';
  });
  State.quickView = 'all';
  State.checkCategory = '';
  updateQuickViewButtons();
  State.activeTitle = '';
  if (typeof RailwayUI !== 'undefined') {
    const type = $('#filterInvoiceType') as HTMLSelectElement | null;
    if (type) type.value = '';
    RailwayUI.clearConditions();
  }
  State.tagFilter = '';
  State.notesFilter = '';
  State.paymentCountFilter = '';
  showSearchHintIfEmpty();
}

export function setHubReviewFilter(reviewState = ''): Promise<void> {
  const next = String(reviewState || '').trim();
  const select = $('#filterHubReview') as HTMLSelectElement | null;
  if (select) select.value = next;
  if (State.quickView === 'hub_needs_fix' || State.quickView === 'hub_updated') {
    State.quickView = 'all';
    updateQuickViewButtons();
  }
  syncFilterControlStates();
  if (typeof HubUI !== 'undefined' && typeof HubUI.renderBatchBar === 'function') HubUI.renderBatchBar();
  return refreshEntries();
}

export function setQuickView(v?: string, checkCategory = ''): Promise<void> {
  State.quickView = v || 'all';
  State.checkCategory = State.quickView === 'warning' ? checkCategory : '';
  // 「识别提醒」本身就是按校验结果筛选，再叠加高级里的校验条件只会互相覆盖。
  if (State.quickView === 'warning') {
    const check = $('#filterCheck') as HTMLSelectElement | null;
    if (check) check.value = '';
  }
  const select = $('#filterHubReview') as HTMLSelectElement | null;
  if (select) {
    if (State.quickView === 'hub_needs_fix') select.value = 'needs_fix';
    else if (State.quickView === 'hub_updated') select.value = 'updated';
    else if (State.quickView === 'all' && (select.value === 'needs_fix' || select.value === 'updated')) select.value = '';
  }
  updateQuickViewButtons();
  syncFilterControlStates();
  if (typeof HubUI !== 'undefined' && typeof HubUI.renderBatchBar === 'function') HubUI.renderBatchBar();
  return refreshEntries();
}

export function showSearchHintIfEmpty(): void {
  const hasText = !!($('#filterKeyword') as HTMLInputElement | null)?.value;
  const kb = $('#searchKbd') as HTMLElement | null;
  if (kb) kb.hidden = hasText;
  const clear = $('#searchClear') as HTMLElement | null;
  if (clear) clear.classList.toggle('hidden', !hasText);
}
