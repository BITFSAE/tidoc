import { nextTick, shallowReactive } from 'vue';
import { AdapterUI } from '../adapter-ui';
import {
  Api,
  type ApiError,
  type ApiRecord,
  type Batch,
  type BatchListResponse,
  type Entry,
  type EntryBatchMembership,
} from '../api';
import type { HubBatchLink, TidocBatch } from '../hub/types';
import { HubUI } from '../hub-ui';
import BatchArchiveModal from '../batches/BatchArchiveModal.vue';
import BatchCreateModal from '../batches/BatchCreateModal.vue';
import BatchDeleteModal from '../batches/BatchDeleteModal.vue';
import BatchDestinationModal from '../batches/BatchDestinationModal.vue';
import BatchEditModal from '../batches/BatchEditModal.vue';
import BatchFoldersBar from '../batches/BatchFoldersBar.vue';
import BatchProfileModal from '../batches/BatchProfileModal.vue';
import BatchReimbursementModal from '../batches/BatchReimbursementModal.vue';
import TagManageModal from '../batches/TagManageModal.vue';
import TagRenameModal from '../batches/TagRenameModal.vue';
import TagSelectionModal from '../batches/TagSelectionModal.vue';
import { mountVue, type MountedVue } from '../mount';
import type {
  BatchCreateValues,
  BatchDeleteResult,
  BatchDestinationItem,
  BatchEntrySummary,
  BatchFolderBarState,
  BatchFormValues,
  BatchMenuOptions,
  BatchReimbFormValues,
  BatchReimbHistoryResponse,
  BatchSelectionArg,
  BatchShareMeta,
  TagChoiceItem,
} from '../batches/types';
import { State } from './state';
import {
  $,
  el,
  esc,
  uiIcon,
  toast,
  VIEW_BATCH_FILTER_KEY,
  iconCheck,
} from './common';
import {
  syncHorizontalScrollers,
  persistViewPreference,
  refreshTagOptions,
  applyTitleOptions,
} from './startup';
import {
  UNBATCHED_BATCH_ID,
  ARCHIVED_BATCH_ID,
  actualBatchId,
  inArchivedShelf,
  refreshEntries,
} from './filters';
import {
  batchReimbStage,
  isBatchReimbursed,
  selectionHasReimbursed,
  syncFilterControlStates,
} from './entries';
import { showContextMenu, closeEntryMenu } from './actions';
import { modal, confirmDialog, mkBtn } from './modal';
import { doExport, openPrintDialog } from './export';

export type BatchLike = Partial<Batch> & { id: string; name: string };

function asHubBatch(batch: BatchLike): TidocBatch {
  return batch as unknown as TidocBatch;
}

function asHubBatches(batches: Batch[]): TidocBatch[] {
  return batches as unknown as TidocBatch[];
}

export interface BatchModalHandle {
  mask: HTMLElement;
  body: HTMLElement;
  foot: HTMLElement;
  close: () => void;
  requestClose?: () => Promise<void>;
}

function asErrMessage(error: unknown): string {
  return (error as ApiError)?.message || String(error);
}

// ------------------------------------------------------------------ 批次（运营组）
// 启动时先取一次批次列表用于校验恢复的批次视图，首次拉条目时直接复用。
export async function loadBatches(): Promise<BatchListResponse | Batch[] | null> {
  try {
    const result = await Api.listBatches(true);
    applyBatchListing(result);
    return result;
  } catch (e) {
    toast(`批次统计刷新失败：${asErrMessage(e)}`, 'err');
    return null;
  }
}

// 上次查看的批次可能已被删除；只保留仍存在的批次和「未进批次」「已归档」两个范围。
export function validateRestoredBatchFilter(): boolean {
  const id = State.batchFilter;
  if (!id || id === UNBATCHED_BATCH_ID || id === ARCHIVED_BATCH_ID) return false;
  if (State.batches.some((batch) => batch.id === id)) return false;
  State.batchFilter = '';
  State.currentBatch = null;
  persistViewPreference(VIEW_BATCH_FILTER_KEY, '');
  renderBatchFolders();
  return true;
}

export function applyBatchListing(result: BatchListResponse | Batch[] | null | undefined): void {
  State.batches = Array.isArray(result) ? result : (result?.batches || []);
  State.unbatchedCount = Array.isArray(result) ? 0 : Number(result?.unbatched_count || 0);
  const current = State.batches.find((batch) => batch.id === State.currentBatch?.id);
  if (current) State.currentBatch = { ...State.currentBatch, ...current };
  if (typeof HubUI !== 'undefined' && typeof HubUI.syncFromBatches === 'function') {
    HubUI.syncFromBatches(asHubBatches(State.batches));
  }
  renderBatchFolders();
}

export let renderedBatchShelf: boolean | null = null;
export let renderedBatchFilter: string | null = null;

let mountedFolderBar: MountedVue | null = null;
let mountedFolderHost: HTMLElement | null = null;
let needsTrackReset = false;
const folderBarState: BatchFolderBarState = shallowReactive({
  trackEpoch: 0,
  syncSeq: 0,
});

function syncFolderTrackScroll(
  wrap: HTMLElement,
  keepScroll: number,
  revealActive: boolean,
): void {
  const trackNode = wrap.querySelector('.batch-folder-track') as HTMLElement | null;
  if (trackNode) {
    trackNode.scrollLeft = keepScroll;
    const active = revealActive
      ? (trackNode.querySelector('.batch-folder.active') as HTMLElement | null)
      : null;
    if (active) {
      const t = trackNode.getBoundingClientRect();
      const c = active.getBoundingClientRect();
      if (c.left < t.left) trackNode.scrollLeft -= t.left - c.left + 8;
      else if (c.right > t.right) trackNode.scrollLeft += c.right - t.right + 8;
    }
  }
  syncHorizontalScrollers();
}

export function renderBatchFolders(): void {
  const wrap = $('#batchFolders') as HTMLElement | null;
  if (!wrap) return;
  const folders = State.batches.filter((b) => !b.archived);
  const archived = State.batches.filter((b) => b.archived);
  const shelf = inArchivedShelf();
  if (!folders.length && !archived.length && !State.batchFilter && !State.unbatchedCount) {
    if (mountedFolderBar) {
      mountedFolderBar.unmount();
      mountedFolderBar = null;
      mountedFolderHost = null;
    }
    wrap.innerHTML = '';
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');

  // 重绘会换掉整条批次栏：同一范围内保留横向滚动位置，切换到别的批次时再把它滚进视野。
  const previousTrack = wrap.querySelector('.batch-folder-track') as HTMLElement | null;
  const keepScroll = previousTrack && renderedBatchShelf === shelf ? previousTrack.scrollLeft : 0;
  const revealActive = renderedBatchFilter !== State.batchFilter;
  renderedBatchShelf = shelf;
  renderedBatchFilter = State.batchFilter;

  if (needsTrackReset) {
    folderBarState.trackEpoch += 1;
    needsTrackReset = false;
  }
  folderBarState.syncSeq += 1;
  const seq = folderBarState.syncSeq;

  const applyAfterPatch = () => {
    if (seq !== folderBarState.syncSeq || !wrap.isConnected) return;
    syncFolderTrackScroll(wrap, keepScroll, revealActive);
  };

  if (!mountedFolderBar || mountedFolderHost !== wrap) {
    if (mountedFolderBar) mountedFolderBar.unmount();
    mountedFolderHost = wrap;
    mountedFolderBar = mountVue(wrap, BatchFoldersBar, {
      barState: folderBarState,
      onFocusBatch: (id: string) => { void focusBatch(id); },
      onOpenMenu: (x: number, y: number, b: Batch, options?: BatchMenuOptions) => {
        openBatchMenu(x, y, b, options);
      },
      onNewBatch: () => { void newBatchFlow(); },
      onStartDrag: (ev: PointerEvent, track: HTMLElement, chip: HTMLElement) => {
        startBatchDrag(ev, track, chip);
      },
      getHubIndicatorHtml: (batch: Batch) => (
        typeof HubUI !== 'undefined' && typeof HubUI.batchIndicatorHtml === 'function'
          ? HubUI.batchIndicatorHtml(asHubBatch(batch))
          : ''
      ),
      onAfterUpdate: () => syncHorizontalScrollers(),
    });
    applyAfterPatch();
  } else {
    void nextTick(applyAfterPatch);
  }
}

// 按住批次左右拖动调整顺序（只在当前的「在办」或「已归档」范围内）；移动不到 5 像素仍算单击。
// 用指针事件而非 HTML 拖放，免得和拖入文件的处理互相干扰。
export function startBatchDrag(downEvent: PointerEvent, track: HTMLElement, chip: HTMLElement): void {
  if (downEvent.button !== 0 || downEvent.pointerType === 'touch') return;
  if (downEvent.target instanceof Element && downEvent.target.closest('[data-folder-menu]')) return;
  const chips = (): HTMLElement[] => (
    [...track.querySelectorAll('.batch-folder[data-folder]:not(.unbatched)')] as HTMLElement[]
  );
  const before = chips().map((node) => node.dataset.folder || '');
  const grabOffset = downEvent.clientX - chip.getBoundingClientRect().left;
  let dragging = false;
  let lastX = downEvent.clientX;
  let frame = 0;

  const place = () => {
    chip.style.transform = '';
    const width = chip.getBoundingClientRect().width;
    const center = lastX - grabOffset + width / 2;
    const others = chips().filter((node) => node !== chip);
    const next = others.find((node) => {
      const r = node.getBoundingClientRect();
      return center < r.left + r.width / 2;
    });
    if (next) {
      if (chip.nextElementSibling !== next) track.insertBefore(chip, next);
    } else if (others.length && others[others.length - 1].nextElementSibling !== chip) {
      others[others.length - 1].after(chip);
    }
    chip.style.transform = `translateX(${lastX - grabOffset - chip.getBoundingClientRect().left}px)`;
  };
  // 指针停在批次栏两端附近时持续滚动，拖到看不见的位置也不必松手。
  const autoScroll = () => {
    const r = track.getBoundingClientRect();
    const step = lastX < r.left + 36 ? -10 : lastX > r.right - 36 ? 10 : 0;
    if (step) {
      const from = track.scrollLeft;
      track.scrollLeft += step;
      if (track.scrollLeft !== from) place();
    }
    frame = requestAnimationFrame(autoScroll);
  };
  const onMove = (ev: PointerEvent) => {
    if (ev.pointerId !== downEvent.pointerId) return;
    lastX = ev.clientX;
    if (!dragging) {
      if (Math.abs(lastX - downEvent.clientX) < 5) return;
      dragging = true;
      try { chip.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
      chip.classList.add('dragging');
      document.documentElement.classList.add('batch-dragging');
      frame = requestAnimationFrame(autoScroll);
    }
    place();
  };
  const finish = (ev: PointerEvent) => {
    if (ev.pointerId !== downEvent.pointerId) return;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
    if (!dragging) return;
    cancelAnimationFrame(frame);
    chip.style.transform = '';
    chip.classList.remove('dragging');
    document.documentElement.classList.remove('batch-dragging');
    // 松手后浏览器还会补发一次单击，吞掉它，免得拖完顺手打开了这个批次。
    const swallow = (click: MouseEvent) => { click.stopPropagation(); click.preventDefault(); };
    track.addEventListener('click', swallow, true);
    setTimeout(() => track.removeEventListener('click', swallow, true), 0);
    const after = chips().map((node) => node.dataset.folder || '');
    if (after.join('\n') !== before.join('\n')) {
      needsTrackReset = true;
      void saveBatchOrder(after);
    }
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
}

export async function saveBatchOrder(visibleIds: string[]): Promise<void> {
  const visible = new Set(visibleIds);
  const byId = new Map(State.batches.map((batch) => [batch.id, batch]));
  const order = [
    ...visibleIds,
    ...State.batches.filter((batch) => !visible.has(batch.id)).map((batch) => batch.id),
  ];
  State.batches = order.map((id) => byId.get(id)).filter((b): b is Batch => Boolean(b));
  try {
    const result = await Api.reorderBatches(order);
    State.batches = result.batches || State.batches;
    State.unbatchedCount = Number(result.unbatched_count || 0);
  } catch (e) {
    toast(asErrMessage(e), 'err');
    await loadBatches();
    return;
  }
  renderBatchFolders();
}

export function focusBatch(batchId?: string | null): Promise<unknown> {
  const requested = batchId || '';
  if (requested && requested === State.batchFilter) {
    State.batchFilter = inArchivedShelf() ? ARCHIVED_BATCH_ID : '';
  } else {
    State.batchFilter = requested;
  }
  persistViewPreference(VIEW_BATCH_FILTER_KEY, State.batchFilter);
  State.currentBatch = null;
  State.hubScopeBatchId = '';
  State.hubScopeEntries = null;
  applyTitleOptions(State.batches.find((batch) => batch.id === actualBatchId()));
  syncFilterControlStates();
  State.selected.clear();
  State.lastSelectedId = null;
  renderBatchFolders();
  return refreshEntries();
}

export function hasArchivedBatches(): boolean {
  return State.batches.some((batch) => batch.archived);
}

export function openBatchMenu(
  x: number,
  y: number,
  b: BatchLike,
  options?: BatchMenuOptions,
): void {
  const menu = el('div', 'entry-context-menu') as HTMLElement;
  const item = (
    label: string,
    fn: () => unknown,
    {
      danger = false,
      icon = '',
      disabled = false,
      title = '',
    }: { danger?: boolean; icon?: string; disabled?: boolean; title?: string } = {},
  ) => {
    const ico = icon ? uiIcon(icon, 14) : '';
    const cls = [danger ? 'danger' : '', disabled ? 'is-disabled' : ''].filter(Boolean).join(' ');
    const btn = el('button', cls, `${ico}<span>${esc(label)}</span>`) as HTMLButtonElement;
    if (title) btn.title = title;
    if (disabled) btn.setAttribute('aria-disabled', 'true');
    btn.onclick = async () => { closeEntryMenu({ restoreFocus: true }); await fn(); };
    menu.appendChild(btn);
  };
  const sep = () => {
    const d = el('div', 'menu-sep') as HTMLElement;
    d.setAttribute('role', 'separator');
    menu.appendChild(d);
  };
  const reimbursed = isBatchReimbursed(b);
  const batchEntryIds = async (): Promise<string[]> => {
    const detail = await Api.getBatch(b.id);
    const ids = detail?.entry_ids || [];
    if (!ids.length) toast('该批次中没有条目', 'err');
    return ids;
  };
  item('打开这批', () => focusBatch(b.id), { icon: 'folder' });
  item('编辑批次', () => renameBatchFlow(b), { icon: 'pencil' });
  item(
    reimbursed ? '报销状态 / 撤回…' : '标为已报销…',
    () => openBatchReimbursementDialog(b),
    { icon: reimbursed ? 'checkCircle' : 'wallet' },
  );
  item('导出', async () => {
    try { const ids = await batchEntryIds(); if (ids.length) await doExport(ids); }
    catch (err) { toast(asErrMessage(err), 'err'); }
  }, { icon: 'upload' });
  item('打印', async () => {
    try { const ids = await batchEntryIds(); if (ids.length) await openPrintDialog(ids); }
    catch (err) { toast(asErrMessage(err), 'err'); }
  }, { icon: 'doc' });
  if (typeof HubUI !== 'undefined' && HubUI.isConnected()) {
    const hubBatch = asHubBatch(b);
    const shared = HubUI.batchInfo(hubBatch);
    if (shared) {
      if (shared.can_stop && typeof HubUI.stopBatchSync === 'function') {
        item(shared.stopping ? '正在停止…' : '停止同步', () => HubUI.stopBatchSync(hubBatch), { icon: 'stop' });
      } else if (shared.can_resume) {
        item('继续同步', () => HubUI.syncBatch(hubBatch), { icon: 'rotateCcw' });
      } else {
        item('立即同步', () => HubUI.syncBatch(hubBatch), { icon: 'rotateCcw' });
      }
      if (typeof HubUI.openBatchReport === 'function') {
        item('同步明细', () => HubUI.openBatchReport(hubBatch), { icon: 'list' });
      }
      item('核对共享变化', () => HubUI.openBatchChanges(hubBatch), { icon: 'cloud' });
      item('共享设置', () => HubUI.openBatchSharing(hubBatch), { icon: 'pencil' });
    } else {
      item('共享此批次', () => HubUI.openBatchSharing(hubBatch), { icon: 'cloud' });
    }
  }
  item(b.archived ? '恢复到在办' : '归档批次', () => archiveBatchFlow(b), {
    icon: b.archived ? 'rotateCcw' : 'archive',
  });
  sep();
  if (reimbursed) {
    item('删除批次', () => toast('请先撤回已报销再删除', 'err'), {
      danger: true,
      icon: 'trash',
      disabled: true,
      title: '请先撤回已报销再删除',
    });
  } else {
    item('删除批次', () => deleteBatchFlow(b), { danger: true, icon: 'trash' });
  }
  showContextMenu(menu, x, y, options);
}

export async function deleteBatchFlow(batchSummary: BatchLike): Promise<void> {
  let batch: Batch | null = null;
  try {
    batch = await Api.getBatch(batchSummary.id);
  } catch (e) {
    toast(asErrMessage(e), 'err');
    return;
  }
  if (!batch) {
    toast('批次不存在或已经删除', 'err');
    await loadBatches();
    return;
  }
  if (isBatchReimbursed(batch)) {
    toast('请先撤回已报销再删除', 'err');
    return;
  }
  const count = Number(batch.count || batch.entry_ids?.length || 0);
  const body = el('div', 'batch-delete-confirm') as HTMLElement;
  let m: BatchModalHandle;
  let deleteBtn: HTMLButtonElement;

  const mounted = mountVue<{ isDeleteEntries: () => boolean }>(body, BatchDeleteModal, {
    batch,
    count,
    onToggle: (deleteEntries: boolean) => {
      if (deleteBtn) deleteBtn.textContent = deleteEntries ? '永久删除批次和条目' : '删除批次';
    },
  });

  deleteBtn = mkBtn('删除批次', 'danger', async () => {
    const deleteEntries = mounted.instance.isDeleteEntries();
    deleteBtn.disabled = true;
    try {
      const wasFocused = State.batchFilter === batch!.id;
      const result = (await Api.deleteBatch(batch!.id, deleteEntries)) as BatchDeleteResult;
      m.close();
      State.selected.clear();
      await loadBatches();
      if (wasFocused) focusBatch(batch!.archived && hasArchivedBatches() ? ARCHIVED_BATCH_ID : '');
      else await refreshEntries();
      const message = deleteEntries
        ? `批次及 ${result.deleted_entries || 0} 个条目已删除`
        : '批次已删除，条目已保留';
      toast(result.cleanup_warning || message, result.cleanup_warning ? 'err' : 'ok');
    } catch (e) {
      deleteBtn.disabled = false;
      toast(asErrMessage(e), 'err');
    }
  }) as HTMLButtonElement;

  m = modal({
    title: '删除批次',
    compact: true,
    body,
    onClose: () => mounted.unmount(),
    footer: [mkBtn('取消', 'ghost', () => m.close()), deleteBtn],
  }) as BatchModalHandle;
}

export async function archiveBatchFlow(batch: BatchLike): Promise<void> {
  if (batch.archived) {
    try {
      await Api.archiveBatch(batch.id, false);
      await loadBatches();
      void focusBatch(batch.id);
      toast(`「${batch.name || ''}」已恢复到在办`, 'ok');
    } catch (e) { toast(asErrMessage(e), 'err'); }
    return;
  }

  const body = el('div') as HTMLElement;
  const mounted = mountVue(body, BatchArchiveModal, { batch });
  const m = modal({
    title: '确认归档批次',
    compact: true,
    body,
    onClose: () => mounted.unmount(),
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      mkBtn('确认归档', 'primary', async () => {
        try {
          await Api.archiveBatch(batch.id, true);
          m.close();
          await loadBatches();
          if (State.batchFilter === batch.id) void focusBatch(batch.id);
          else await refreshEntries();
          toast(`已归档「${batch.name || ''}」`, 'ok');
        } catch (e) { toast(asErrMessage(e), 'err'); }
      }),
    ],
  }) as BatchModalHandle;
}

export async function renameBatchFlow(b: BatchLike): Promise<void> {
  const body = el('div') as HTMLElement;
  const mounted = mountVue<{ getValues: () => BatchFormValues }>(body, BatchEditModal, {
    batch: b,
    reimbursed: isBatchReimbursed(b),
    onOpenBatchFields: () => { void AdapterUI.batchFields(b.id); },
  });
  const m = modal({
    title: '编辑批次',
    body,
    onClose: () => mounted.unmount(),
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      mkBtn('保存', 'primary', async () => {
        const values = mounted.instance.getValues();
        const name = values.name.trim();
        if (!name) { toast('名称不能为空', 'err'); return; }
        try {
          await Api.updateBatch(b.id, { name, note: values.note });
          m.close();
          await refreshEntries();
          toast('已保存', 'ok');
        } catch (e) { toast(asErrMessage(e), 'err'); }
      }),
    ],
  }) as BatchModalHandle;
  setTimeout(() => (body.querySelector('#bName') as HTMLElement | null)?.focus(), 20);
}

export let batchReimbursementOpening = false;
export let batchReimbursementDialog: BatchModalHandle | null = null;

export async function openBatchReimbursementDialog(batchSummary: BatchLike): Promise<void> {
  if (batchReimbursementOpening || batchReimbursementDialog?.mask?.isConnected) return;
  batchReimbursementOpening = true;
  let batch: BatchLike = batchSummary;
  try {
    const fresh = await Api.getBatch(batchSummary.id);
    if (fresh) batch = fresh;
  } catch {
    // 保留传入摘要作为兜底，不阻断查看历史或状态。
  } finally {
    batchReimbursementOpening = false;
  }

  const shared = typeof HubUI !== 'undefined' && HubUI.isConnected()
    ? HubUI.batchInfo(asHubBatch(batch))
    : null;
  const isAdmin = typeof HubUI !== 'undefined' && HubUI.isAdmin();
  const isArchived = !!batch.archived;
  const isMemberReadOnly = !!(shared && !isAdmin);
  const needsUpgrade = !!(shared && shared.reimbursement_needs_upgrade);
  const curStage = batchReimbStage(batch);
  const isReimbursed = curStage === 'reimbursed';
  const canManage = !isMemberReadOnly && !needsUpgrade;
  const canMark = !isReimbursed && canManage && !isArchived;

  const curDate = batch.reimbursement_date || '';
  const curNote = batch.reimbursement_note || '';
  const todayStr = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();

  let statusReason = '';
  if (!isReimbursed && isArchived) {
    statusReason = '已归档批次默认只读，请恢复到在办后再标为已报销。';
  } else if (isMemberReadOnly) {
    statusReason = '共享批次的报销状态由管理员统一更新，队员只读。';
  } else if (needsUpgrade) {
    statusReason = '当前共享区服务端版本较旧，暂不支持共享报销状态同步；未共享的本地批次仍可正常记录。';
  }

  const syncError = !!(shared && shared.state === 'error');
  const entryCount = Number(batch.entry_ids?.length || batch.stats?.count || batch.count || 0);
  const isEmptyBatch = entryCount === 0;
  let precheckWarnText = '';
  if (canMark) {
    if (isEmptyBatch) {
      precheckWarnText = '空批次不能标记为已报销，请先添加条目。';
    } else {
      const warnParts: string[] = [];
      const incomplete = Number(batch.stats?.incomplete || 0);
      const needsFix = Number(shared?.needs_fix_count || 0);
      const updated = Number(shared?.updated_count || 0);
      const pendingSync = !!(shared && (
        shared.state === 'syncing'
        || Number((shared as HubBatchLink & { pending_count?: number }).pending_count || 0) > 0
        || Number(shared.conflict_count || 0) > 0
      ));
      const loadedScope = (
        State.hubScopeBatchId === batch.id && Array.isArray(State.hubScopeEntries)
          ? State.hubScopeEntries
          : (actualBatchId() === batch.id ? State.entries : [])
      ) as Entry[];
      const unapproved = shared
        ? loadedScope.filter(
            (entry) => entry.hub?.review_state && !['locked', 'withdrawn'].includes(entry.hub.review_state),
          ).length
        : 0;
      if (incomplete > 0) warnParts.push(`${incomplete} 条缺材料`);
      if (needsFix > 0) warnParts.push(`${needsFix} 条待修改`);
      if (updated > 0) warnParts.push(`${updated} 条待复核`);
      if (!needsFix && !updated && unapproved > 0) warnParts.push(`${unapproved} 条未审核锁定`);
      if (pendingSync) warnParts.push('共享同步尚未完成');
      if (warnParts.length) {
        precheckWarnText = `当前有 ${warnParts.join('、')}，仍可直接标为已报销。`;
      }
    }
  }

  const alsoArchiveLabel = shared
    ? '同时归档（同步后所有成员端也会自动收进已归档）'
    : '同时归档';

  const body = el('div', 'reimb-dialog') as HTMLElement;
  const mounted = mountVue<{ getFormValues: () => BatchReimbFormValues }>(
    body,
    BatchReimbursementModal,
    {
      batch,
      isReimbursed,
      isArchived,
      canManage,
      canMark,
      curDate,
      curNote,
      defaultDate: todayStr,
      statusReason,
      syncError,
      precheckWarnText,
      alsoArchiveLabel,
      loadHistory: async (): Promise<BatchReimbHistoryResponse> => (
        shared && typeof Api.hubBatchReimbursementHistory === 'function'
          ? await Api.hubBatchReimbursementHistory(batch.id)
          : await Api.batchReimbursementHistory(batch.id)
      ) as BatchReimbHistoryResponse,
    },
  );

  let busy = false;
  let m: BatchModalHandle;
  const submitReimbUpdate = async (
    btn: HTMLButtonElement,
    busyText: string,
    nextStage: string,
    nextDate: string,
    nextNote: string,
    alsoArchive: boolean,
    unarchiveIfNeeded: boolean,
    successMsg: string,
  ): Promise<void> => {
    if (busy) return;
    busy = true;
    window.TidocUI?.setBusy(btn, true, busyText);
    try {
      if (shared) {
        await Api.hubUpdateBatchReimbursement(
          batch.id,
          nextStage,
          nextDate,
          nextNote,
          shared.reimbursement_revision ?? 0,
          !!alsoArchive,
          !!unarchiveIfNeeded,
        );
        if (typeof HubUI.refreshState === 'function') await HubUI.refreshState();
      } else {
        await Api.updateBatchReimbursement(
          batch.id,
          nextStage,
          nextDate,
          nextNote,
          !!alsoArchive,
          !!unarchiveIfNeeded,
        );
      }
      m.close();
      await loadBatches();
      await refreshEntries();
      toast(successMsg, 'ok');
    } catch (e) {
      toast(asErrMessage(e), 'err');
    } finally {
      busy = false;
      if (m.mask?.isConnected) window.TidocUI?.setBusy(btn, false);
    }
  };

  const footer: HTMLElement[] = [];
  if (!isReimbursed && canMark) {
    const markBtn = mkBtn('标为已报销', 'primary', async () => {
      const { date: nextDate, note: nextNote, alsoArchive } = mounted.instance.getFormValues();
      await submitReimbUpdate(
        markBtn,
        '保存中…',
        'reimbursed',
        nextDate,
        nextNote,
        alsoArchive,
        false,
        alsoArchive ? `已将「${batch.name || ''}」标为已报销并归档` : `已将「${batch.name || ''}」标为已报销`,
      );
    }) as HTMLButtonElement;
    if (isEmptyBatch) markBtn.disabled = true;
    footer.push(mkBtn('取消', 'ghost', () => { if (!busy) m.close(); }), markBtn);
  } else if (isReimbursed && canManage) {
    const revokeBtn = mkBtn('撤回已报销', 'ghost', async () => {
      if (busy) return;
      const confirmed = await confirmDialog({
        title: '撤回已报销',
        message: isArchived
          ? `确定撤回「${batch.name || ''}」的已报销状态？撤回后将自动恢复到「在办」并解除锁定。`
          : `确定撤回「${batch.name || ''}」的已报销状态？撤回后将解除锁定，允许继续修改条目与材料。`,
        confirmText: '确认撤回',
        cancelText: '取消',
      });
      if (!confirmed) return;
      const { note: nextNote } = mounted.instance.getFormValues();
      await submitReimbUpdate(
        revokeBtn,
        '撤回中…',
        'organizing',
        '',
        nextNote,
        false,
        isArchived,
        isArchived
          ? `已撤回「${batch.name || ''}」的已报销状态并恢复到「在办」`
          : `已撤回「${batch.name || ''}」的已报销状态`,
      );
    }) as HTMLButtonElement;
    if (!isArchived) {
      revokeBtn.classList.add('push-left');
      const saveBtn = mkBtn('保存更改', 'primary', async () => {
        const { date: nextDate, note: nextNote } = mounted.instance.getFormValues();
        await submitReimbUpdate(
          saveBtn,
          '保存中…',
          'reimbursed',
          nextDate,
          nextNote,
          false,
          false,
          '已更新报销信息',
        );
      }) as HTMLButtonElement;
      footer.push(revokeBtn, mkBtn('取消', 'ghost', () => { if (!busy) m.close(); }), saveBtn);
    } else {
      footer.push(mkBtn('关闭', 'ghost', () => { if (!busy) m.close(); }), revokeBtn);
    }
  } else {
    footer.push(mkBtn('关闭', 'ghost', () => { if (!busy) m.close(); }));
  }

  m = modal({
    title: `${isReimbursed ? '报销状态' : '标为已报销'} · ${batch.name || ''}`,
    compact: true,
    guard: () => !busy,
    onClose: () => {
      mounted.unmount();
      if (batchReimbursementDialog === m) batchReimbursementDialog = null;
    },
    body,
    footer,
  }) as BatchModalHandle;
  batchReimbursementDialog = m;
}

export async function newBatchFlow(presetIds?: string[]): Promise<void> {
  const ids = presetIds || [...State.selected];
  if (ids.length && selectionHasReimbursed(ids)) {
    toast('所选条目包含已报销条目，如需移动请先撤回已报销', 'err');
    return;
  }
  const canShare = typeof HubUI !== 'undefined' && HubUI.isConnected() && HubUI.isAdmin();
  const body = el('div') as HTMLElement;
  const mounted = mountVue<{ getValues: () => BatchCreateValues }>(body, BatchCreateModal, {
    canShare,
  });
  let busy = false;
  const m = modal({
    title: ids.length ? `新建批次 · ${ids.length} 条` : '新建批次',
    body,
    guard: () => !busy,
    onClose: () => mounted.unmount(),
    footer: [
      mkBtn('取消', 'ghost', () => { if (!busy) m.close(); }),
      mkBtn('创建', 'primary', async () => {
        if (busy) return;
        const { name: rawName, note, shared } = mounted.instance.getValues();
        const name = rawName.trim();
        if (!name) { toast('请填批次名称', 'err'); return; }
        busy = true;
        let created: Batch | undefined;
        try {
          if (ids.length && typeof HubUI !== 'undefined' && typeof HubUI.confirmAndWithdrawBeforeBatchLeave === 'function') {
            const ok = await HubUI.confirmAndWithdrawBeforeBatchLeave(
              ids,
              '',
              { actionLabel: '移到新建批次', confirmLabel: '撤回并创建' },
            );
            if (!ok) return;
          }
          const b = await Api.createBatch(name, note, ids);
          created = b;
          busy = false;
          m.close();
          if (canShare && shared) {
            await Api.hubLinkBatch(b.id, '', false);
            await HubUI.refreshState();
          }
          await loadBatches();
          await focusBatch(b.id);
          toast(`批次「${name}」已创建`, 'ok');
          if (canShare && shared) await HubUI.syncBatch(asHubBatch(b));
        } catch (e) {
          if (created) {
            await loadBatches();
            await focusBatch(created.id);
            toast(`本地批次已创建，共享未完成：${asErrMessage(e)}。可右键该批次打开共享设置继续。`, 'err');
          } else {
            toast(asErrMessage(e), 'err');
          }
        } finally {
          busy = false;
        }
      }),
    ],
  }) as BatchModalHandle;
  setTimeout(() => (body.querySelector('#bName') as HTMLElement | null)?.focus(), 20);
}

export function batchSharedInfo(batch?: BatchLike | null): BatchShareMeta | null {
  if (!batch) return null;
  const full = batch.shared_batch
    ? batch
    : ((State.batches || []).find((item) => item.id === batch.id) || batch);
  return (typeof HubUI !== 'undefined' && typeof HubUI.batchInfo === 'function'
    ? HubUI.batchInfo(asHubBatch(full))
    : null) || full?.shared_batch || null;
}

export function batchSharedMarkHtml(batch?: BatchLike | null): string {
  const shared = batchSharedInfo(batch);
  if (!shared) return '';
  if (batch && typeof HubUI !== 'undefined' && typeof HubUI.batchIndicatorHtml === 'function') {
    const html = HubUI.batchIndicatorHtml(asHubBatch(batch));
    if (html) return html;
  }
  const title = `共享批次${shared.space_name ? ` · ${shared.space_name}` : ''}`;
  return `<span class="batch-shared-mark" title="${esc(title)}" aria-label="${esc(title)}">${uiIcon('cloud', 12)}</span>`;
}

export function batchDestinationOption(
  id: string,
  name: string,
  meta: string,
  currentCount: number,
  total: number,
  batch: BatchLike | null = null,
): string {
  const current = currentCount === total;
  const partial = currentCount > 0 && !current;
  const sharedMark = batchSharedMarkHtml(batch);
  return `<button type="button" class="batch-destination${current ? ' current is-selected' : ''}" data-batch-destination="${esc(id)}" role="radio" aria-checked="${current ? 'true' : 'false'}">
    <span class="batch-destination-copy"><span class="batch-destination-title"><b>${esc(name)}</b>${sharedMark}</span><small>${esc(meta)}</small></span>
    <span class="batch-destination-state">${current ? '当前' : partial ? `${currentCount}/${total} 条在这里` : ''}</span>
    <span class="batch-destination-check" aria-hidden="true">${iconCheck(14)}</span>
  </button>`;
}

// 调整所选条目的唯一批次归属：移动到一个批次，或移到“未进批次”。
export async function addSelectionToBatch(idsArg?: BatchSelectionArg): Promise<void> {
  const fromSelection = !Array.isArray(idsArg);
  const ids = fromSelection ? [...State.selected] : idsArg;
  if (!ids.length) { toast('请先选择条目', 'err'); return; }
  if (selectionHasReimbursed(ids)) {
    toast('所选条目包含已报销条目，如需移动请先撤回已报销', 'err');
    return;
  }
  await loadBatches();
  let memberships: EntryBatchMembership[][] = [];
  try {
    memberships = await Promise.all(ids.map((id) => Api.batchesOfEntry(id)));
  } catch (e) {
    toast(asErrMessage(e), 'err');
    return;
  }
  if (memberships.some((rows) => rows.some((batch) => isBatchReimbursed(batch)))) {
    toast('所选条目包含已报销条目，如需移动请先撤回已报销', 'err');
    return;
  }
  const memberCounts = new Map<string, number>();
  let unbatchedCount = 0;
  memberships.forEach((rows) => {
    const batch = rows[0];
    if (batch) memberCounts.set(batch.id, (memberCounts.get(batch.id) || 0) + 1);
    else unbatchedCount += 1;
  });

  const moving = memberships.some((rows) => rows.length);
  const activeBatches = State.batches.filter((batch) => !batch.archived && !isBatchReimbursed(batch));
  const options: BatchDestinationItem[] = [
    {
      id: '',
      name: '未进批次',
      meta: '不放入任何批次',
      currentCount: unbatchedCount,
      total: ids.length,
      batch: null,
      sharedMarkHtml: '',
      canSync: false,
      isShared: false,
    },
    ...activeBatches.map((batch): BatchDestinationItem => {
      const shared = batchSharedInfo(batch);
      const canSync = !!(shared && typeof HubUI !== 'undefined' && HubUI.canSyncBatch(asHubBatch(batch)));
      return {
        id: batch.id,
        name: batch.name,
        meta: `${shared ? '共享批次' : '本地批次'} · ${batch.stats?.count || 0} 条${batch.stats?.incomplete ? ` · 缺 ${batch.stats.incomplete}` : ''}`,
        currentCount: memberCounts.get(batch.id) || 0,
        total: ids.length,
        batch,
        sharedMarkHtml: batchSharedMarkHtml(batch),
        canSync,
        isShared: !!shared,
      };
    }),
  ];

  const body = el('div') as HTMLElement;
  let busy = false;
  let m: BatchModalHandle;
  let applyBtn: HTMLButtonElement;

  const mounted = mountVue<{
    getSelection: () => { targetId: string | null; syncAfterMove: boolean };
  }>(body, BatchDestinationModal, {
    options,
    total: ids.length,
    isBusy: () => busy,
    onSelect: (option: BatchDestinationItem) => {
      const unchanged = option.id
        ? (memberCounts.get(option.id) || 0) === ids.length
        : unbatchedCount === ids.length;
      applyBtn.disabled = unchanged;
      applyBtn.textContent = moving ? '确认移动' : '确认加入';
    },
  });

  const createBtn = mkBtn('新建批次', 'ghost', () => {
    if (!busy) { m.close(); void newBatchFlow(ids); }
  }) as HTMLButtonElement;
  createBtn.classList.add('push-left');

  applyBtn = mkBtn(moving ? '移动' : '加入', 'primary', async () => {
    if (busy) return;
    const { targetId, syncAfterMove } = mounted.instance.getSelection();
    if (targetId === null) return;
    const target = activeBatches.find((batch) => batch.id === targetId);
    const previousLabel = applyBtn.textContent || '';
    busy = true;
    applyBtn.disabled = true;
    createBtn.disabled = true;
    applyBtn.textContent = '正在移动…';
    try {
      if (typeof HubUI !== 'undefined' && typeof HubUI.validateBatchDestination === 'function') {
        if (!(await HubUI.validateBatchDestination(targetId))) {
          applyBtn.disabled = false;
          return;
        }
      }
      if (typeof HubUI !== 'undefined' && typeof HubUI.confirmAndWithdrawBeforeBatchLeave === 'function') {
        const ok = await HubUI.confirmAndWithdrawBeforeBatchLeave(ids, targetId);
        if (!ok) {
          applyBtn.disabled = false;
          return;
        }
      }
      const sourceView = actualBatchId();
      await Api.setEntriesBatch(ids, targetId);
      m.close();
      if (fromSelection) State.selected.clear();
      await loadBatches();
      if (sourceView && sourceView !== targetId) await focusBatch(targetId || UNBATCHED_BATCH_ID);
      else await refreshEntries();
      const verb = moving ? '移动' : '加入';
      toast(target ? `已${verb} ${ids.length} 条到「${target.name}」` : `已移动 ${ids.length} 条到“未进批次”`, 'ok');
      if (target && batchSharedInfo(target) && syncAfterMove && typeof HubUI !== 'undefined' && HubUI.canSyncBatch(asHubBatch(target))) {
        await HubUI.syncBatch(asHubBatch(target));
      }
    } catch (e) {
      applyBtn.disabled = false;
      toast(asErrMessage(e), 'err');
    } finally {
      busy = false;
      createBtn.disabled = false;
      applyBtn.textContent = previousLabel;
    }
  }) as HTMLButtonElement;
  applyBtn.disabled = true;

  m = modal({
    title: `${moving ? '移动到批次' : '加入批次'} · ${ids.length} 条`,
    body,
    guard: () => !busy,
    onClose: () => mounted.unmount(),
    footer: [createBtn, mkBtn('取消', 'ghost', () => { if (!busy) m.close(); }), applyBtn],
  }) as BatchModalHandle;
}

export async function openEntryBatchFlow(entry: BatchEntrySummary): Promise<void> {
  await addSelectionToBatch([entry.id]);
}

// 批量打标签
export async function tagSelectionFlow(idsArg?: BatchSelectionArg): Promise<void> {
  const ids = Array.isArray(idsArg) ? idsArg : [...State.selected];
  if (!ids.length) { toast('请先选择条目', 'err'); return; }
  try { State.allTags = await Api.listTags(); } catch { State.allTags = []; }

  const selectedEntries = State.entries.filter((entry) => ids.includes(entry.id));
  const tagCounts = new Map<string, number>();
  selectedEntries.forEach((entry) => (
    (entry.tags || []).forEach((tag) => tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1))
  ));
  const choices: TagChoiceItem[] = State.allTags.map((tag) => ({
    tag,
    count: tagCounts.get(tag) || 0,
  }));

  const body = el('div') as HTMLElement;
  let m: BatchModalHandle;
  const mounted = mountVue(body, TagSelectionModal, {
    choices,
    total: ids.length,
    onApply: async (rawTag: string, mode: 'add' | 'remove') => {
      const tag = (rawTag || '').trim();
      if (!tag) return;
      try {
        const r = (mode === 'remove' ? await Api.removeTag(ids, tag) : await Api.addTag(ids, tag)) as ApiRecord;
        await refreshTagOptions();
        await refreshEntries();
        await loadBatches();
        toast(
          mode === 'remove' ? `已从 ${r.changed} 条移除「${tag}」` : `已给 ${r.changed} 条打上「${tag}」`,
          'ok',
        );
        m.close();
      } catch (e) {
        toast(asErrMessage(e), 'err');
      }
    },
  });

  m = modal({
    title: `标签 · ${ids.length} 条`,
    body,
    onClose: () => mounted.unmount(),
    footer: [
      ...(State.allTags.length ? [mkBtn('管理标签', 'ghost', () => { m.close(); void manageTagsFlow(); })] : []),
      mkBtn('关闭', 'ghost', () => m.close()),
    ],
  }) as BatchModalHandle;
  setTimeout(() => (body.querySelector('#tagInput') as HTMLElement | null)?.focus(), 20);
}

export async function changeSelectionProfile(
  idsArg?: BatchSelectionArg,
  selectedProfileId = '',
): Promise<void> {
  const fromSelection = !Array.isArray(idsArg);
  const ids = fromSelection ? [...State.selected] : idsArg;
  if (!ids.length) { toast('请先选择条目', 'err'); return; }
  if (selectionHasReimbursed(ids)) {
    toast('所选条目包含已报销条目，不可修改报账人；如需调整请先撤回已报销', 'err');
    return;
  }
  if (!State.profiles.length) { toast('还没有可选择的报账人', 'err'); return; }

  const initialSelectedId = selectedProfileId || State.currentProfileId || State.profiles[0]?.id || '';
  const body = el('div') as HTMLElement;
  const mounted = mountVue<{ getProfileId: () => string }>(body, BatchProfileModal, {
    profiles: [...State.profiles],
    selectedId: initialSelectedId,
  });

  const m = modal({
    title: `修改报账人 · ${ids.length} 条`,
    body,
    onClose: () => mounted.unmount(),
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      mkBtn('确认修改', 'primary', async () => {
        const profileId = mounted.instance.getProfileId();
        try {
          const result = (await Api.updateEntryProfiles(ids, profileId, State.currentProfileId)) as ApiRecord;
          m.close();
          if (fromSelection) {
            State.selected.clear();
            State.lastSelectedId = null;
          }
          await refreshEntries();
          await loadBatches();
          toast(result.changed ? `已修改 ${result.changed} 个条目的报账人` : '所选条目已经属于该报账人', 'ok');
        } catch (e) { toast(asErrMessage(e), 'err'); }
      }),
    ],
  }) as BatchModalHandle;
}

export async function manageTagsFlow(): Promise<void> {
  try { State.allTags = await Api.listTags(); } catch { State.allTags = []; }
  const body = el('div') as HTMLElement;
  let m: BatchModalHandle;
  const mounted = mountVue(body, TagManageModal, {
    tags: [...State.allTags],
    onRename: (tag: string) => {
      m.close();
      renameTagFlow(tag);
    },
    onDelete: async (tag: string) => {
      if (!confirm(`从所有条目删除标签「${tag}」？`)) return;
      try {
        const r = (await Api.deleteTag(tag)) as ApiRecord;
        if (State.tagFilter === tag) State.tagFilter = '';
        m.close();
        await refreshTagOptions();
        await refreshEntries();
        await loadBatches();
        toast(`已从 ${r.changed} 条删除「${tag}」`, 'ok');
        void manageTagsFlow();
      } catch (e) {
        toast(asErrMessage(e), 'err');
      }
    },
  });
  m = modal({
    title: '管理标签',
    body,
    onClose: () => mounted.unmount(),
    footer: [mkBtn('关闭', 'ghost', () => m.close())],
  }) as BatchModalHandle;
}

export function renameTagFlow(oldTag: string): void {
  const body = el('div') as HTMLElement;
  const mounted = mountVue<{ getValue: () => string }>(body, TagRenameModal, { oldTag });
  const m = modal({
    title: '重命名标签',
    body,
    onClose: () => mounted.unmount(),
    footer: [
      mkBtn('取消', 'ghost', () => { m.close(); void manageTagsFlow(); }),
      mkBtn('保存', 'primary', async () => {
        const newTag = mounted.instance.getValue().trim();
        if (!newTag || newTag === oldTag) return;
        try {
          const r = (await Api.renameTag(oldTag, newTag)) as ApiRecord;
          if (State.tagFilter === oldTag) State.tagFilter = newTag;
          m.close();
          await refreshTagOptions();
          await refreshEntries();
          await loadBatches();
          toast(`已更新 ${r.changed} 条`, 'ok');
          void manageTagsFlow();
        } catch (e) { toast(asErrMessage(e), 'err'); }
      }),
    ],
  }) as BatchModalHandle;
  setTimeout(() => {
    const input = body.querySelector('#renameTagInput') as HTMLInputElement | null;
    if (input) {
      input.focus();
      input.select();
    }
  }, 20);
}
