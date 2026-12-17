import { createApp, type App as VueApp } from 'vue';
import { Api } from '../api';
import {
  $,
  actualBatchId,
  esc,
  focusBatch,
  isBatchReimbursed,
  loadBatches,
  loadProfiles,
  mkBtn,
  openEntryDetail,
  refreshEntries,
  setHubReviewFilter,
  setQuickView,
  taskProgress,
  toast,
  uiIcon,
} from '../app';
import { batchState, filterState } from '../workspace/state';
import HubBatchBar from './HubBatchBar.vue';
import HubBatchSharingModal from './HubBatchSharingModal.vue';
import {
  activeBatchObject,
  batchInfo,
  canSyncBatch,
  captureHubSession,
  createEmptyBatchBarSnapshot,
  formatSyncTime,
  hubHandlers,
  hubRuntime,
  hubStore,
  isAdmin,
  isHubSessionCurrent,
  matchesCurrentHub,
  mountVueModal,
} from './state';
import {
  SYNC_LABELS,
  type ApiError,
  type HubBatchLink,
  type HubSettingsState,
  type HubSpace,
  type ModalHandle,
  type TidocBatch,
  type TidocEntry,
} from './types';

let batchBarApp: VueApp<Element> | null = null;
let mountedBarEl: HTMLElement | null = null;

export function applyVisibility(): void {
  if (!hubStore.state.connected && typeof filterState !== 'undefined') filterState.reviewFilter = '';
}

function resetSyncSession(): void {
  hubRuntime.sessionEpoch++;
  hubRuntime.syncGeneration = 0;
  hubStore.batchLinks = {};
  hubStore.cachedReports.clear();
  hubStore.expandedReportBatchId = '';
  hubRuntime.manualSyncPending = false;
  if (hubRuntime.syncTimer !== null) clearTimeout(hubRuntime.syncTimer);
  hubRuntime.syncTimer = null;
}

export async function refreshState(): Promise<HubSettingsState> {
  try {
    const next = await Api.hubSettings();
    if (next && typeof next === 'object') {
      hubStore.state = { ...hubStore.state, ...(next as Partial<HubSettingsState>) };
    }
  } catch {
    // 读取本地配置失败时按未连接处理，不干扰启动。
  }
  applyVisibility();
  const identity = hubStore.state.connected
    ? `${hubStore.state.server_url}|${hubStore.state.user_id}`
    : '';
  if (identity !== hubRuntime.syncIdentity) {
    hubRuntime.syncIdentity = identity;
    resetSyncSession();
  }
  if (!hubStore.state.connected) {
    resetSyncSession();
  } else if (typeof Api.hubBatchLinks === 'function') {
    try {
      const result = await Api.hubBatchLinks();
      hubStore.batchLinks = result.batches || {};
      scheduleSync();
    } catch {
      hubStore.batchLinks = {};
      if (hubRuntime.syncTimer !== null) clearTimeout(hubRuntime.syncTimer);
      hubRuntime.syncTimer = null;
    }
  }
  renderBatchBar();
  return hubStore.state;
}

export async function validateBatchDestination(batchId: string): Promise<boolean> {
  const batches = (batchState.batches || []) as TidocBatch[];
  const batch = batches.find((item) => item.id === batchId);
  if (batch && typeof isBatchReimbursed === 'function' && isBatchReimbursed(batch)) {
    toast('目标批次已报销锁定，不可移入条目', 'err');
    return false;
  }
  if (!batch || !canSyncBatch(batch)) return true;
  const shared = batchInfo(batch);
  if (!shared) return true;
  const session = captureHubSession();
  try {
    const spaces = ((await Api.hubListSpaces(true)).spaces || []) as HubSpace[];
    if (!isHubSessionCurrent(session)) {
      toast('共享区账号已切换，请重新选择目标批次', 'err');
      return false;
    }
    const space = spaces.find((item) => item.id === shared.space_id);
    if (!space || space.status === 'archived' || (space.status === 'closed' && !isAdmin())) {
      toast(
        !space
          ? '目标共享批次已不可用，请重新选择'
          : `目标共享批次${space.status === 'archived' ? '已归档' : '已截止'}，请选择其他批次`,
        'err',
      );
      return false;
    }
    return true;
  } catch (e) {
    toast(`无法核对目标共享批次，条目尚未移动：${(e as ApiError).message}`, 'err');
    return false;
  }
}

export function batchIndicatorHtml(batch: TidocBatch): string {
  const shared = batchInfo(batch);
  if (!shared) return '';
  const status = shared.state || (shared.auto_sync ? 'idle' : 'manual');
  const label = SYNC_LABELS[status] || '待同步';
  const attention = ['syncing', 'stopped', 'conflict', 'partial', 'error', 'offline', 'paused'].includes(status);
  const countSuffix = status === 'conflict' && Number(shared.conflict_count || 0) > 0
    ? ` ${Number(shared.conflict_count)}`
    : (status === 'partial' && Number(shared.other_space_count || 0) > 0 ? ` ${Number(shared.other_space_count)}` : '');
  const returned = Number(shared.needs_fix_count || 0);
  const updated = Number(shared.updated_count || 0);
  const reviewHint = [
    returned ? `待修改 ${returned}` : '',
    updated ? `待复核 ${updated}` : '',
  ].filter(Boolean).join(' · ');
  const title = [
    `共享批次 · ${shared.space_name || batch.name} · ${label}`,
    reviewHint,
    shared.message || '',
  ].filter(Boolean).join(' · ');
  return `<span class="batch-shared-mark is-${esc(status)}" data-hub-batch-mark="${esc(batch.id)}" title="${esc(title)}" aria-label="${esc(title)}">${uiIcon('cloud', 12)}${attention ? `<span>${esc(label)}${esc(countSuffix)}</span>` : ''}</span>`;
}

export async function loadBatchReport(batchId: string): Promise<void> {
  if (!batchId || typeof Api.hubBatchSyncReport !== 'function' || hubStore.reportLoading.has(batchId)) return;
  hubStore.reportLoading.add(batchId);
  try {
    const res = await Api.hubBatchSyncReport(batchId);
    if (res && res.report) {
      hubStore.cachedReports.set(batchId, res.report);
      if (res.shared && hubStore.batchLinks[batchId]) {
        hubStore.batchLinks[batchId] = res.shared;
      }
    }
  } catch (e) {
    hubStore.cachedReports.set(batchId, {
      error: true,
      message: (e as ApiError)?.message || '读取同步明细失败',
    });
  } finally {
    hubStore.reportLoading.delete(batchId);
    renderBatchBar();
  }
}

function activeHubReviewFilter(): string {
  if (typeof filterState === 'undefined') return '';
  if (filterState.reviewFilter) return filterState.reviewFilter;
  if (filterState.quickView === 'hub_needs_fix') return 'needs_fix';
  if (filterState.quickView === 'hub_updated') return 'updated';
  return '';
}

function toggleHubReviewFilter(targetState: 'needs_fix' | 'updated'): void {
  const next = activeHubReviewFilter() === targetState ? '' : targetState;
  if (typeof setHubReviewFilter === 'function') {
    setHubReviewFilter(next);
    return;
  }
  if (typeof setQuickView === 'function') {
    const view = next === 'needs_fix' ? 'hub_needs_fix' : (next === 'updated' ? 'hub_updated' : 'all');
    setQuickView(view);
  }
}

function scopedReviewCounts(batch: TidocBatch, shared: HubBatchLink): {
  submittedCount: number;
  needsFixCount: number;
  updatedCount: number;
  lockedCount: number;
} {
  const fallback = {
    submittedCount: Number(shared.submitted_count || 0),
    needsFixCount: Number(shared.needs_fix_count || 0),
    updatedCount: Number(shared.updated_count || 0),
    lockedCount: Number(shared.locked_count || 0),
  };
  if (
    typeof batchState === 'undefined'
    || !batch?.id
    || batchState.hubScopeBatchId !== batch.id
    || !Array.isArray(batchState.hubScopeEntries)
  ) {
    return fallback;
  }
  const counts = { submittedCount: 0, needsFixCount: 0, updatedCount: 0, lockedCount: 0 };
  for (const entry of batchState.hubScopeEntries as TidocEntry[]) {
    const hub = entry?.hub;
    if (!matchesCurrentHub(hub)) continue;
    if (shared.space_id && hub?.space_id && hub.space_id !== shared.space_id) continue;
    if (!isAdmin() && hubStore.state.user_id && hub?.owner_user_id && hub.owner_user_id !== hubStore.state.user_id) {
      continue;
    }
    if (hub?.review_state === 'submitted') counts.submittedCount++;
    else if (hub?.review_state === 'needs_fix') counts.needsFixCount++;
    else if (hub?.review_state === 'updated') counts.updatedCount++;
    else if (hub?.review_state === 'locked') counts.lockedCount++;
  }
  return counts;
}

function unmountBatchBar(): void {
  if (batchBarApp) {
    batchBarApp.unmount();
    batchBarApp = null;
  }
  mountedBarEl = null;
}

const batchBarCallbacks = {
  onStop: (b: TidocBatch): void => void stopBatchSync(b),
  onSync: (b: TidocBatch): void => void syncBatch(b),
  onChanges: (b: TidocBatch): void => void openBatchChanges(b),
  onSettings: (b: TidocBatch): void => void openBatchSharing(b),
  onToggleFilter: (targetState: 'needs_fix' | 'updated'): void => toggleHubReviewFilter(targetState),
  onToggleDetail: (b: TidocBatch): void => {
    hubStore.expandedReportBatchId = hubStore.expandedReportBatchId === b.id ? '' : b.id;
    renderBatchBar();
    if (hubStore.expandedReportBatchId === b.id) void loadBatchReport(b.id);
  },
  onRetryReport: (b: TidocBatch): void => {
    hubStore.cachedReports.delete(b.id);
    renderBatchBar();
    void loadBatchReport(b.id);
  },
  onRepush: (entryId: string, b: TidocBatch, button: HTMLButtonElement): void => {
    const curShared = batchInfo(b);
    void hubHandlers.pushSingleEntryToSpace(
      entryId,
      curShared?.space_id || '',
      curShared?.space_name || b.name || '',
      {
        button,
        onDone: async () => {
          await refreshState();
          await loadBatchReport(b.id);
        },
      },
    );
  },
};

function normalizeBarMessage(rawMessage: string | undefined, status: string, label: string): string {
  let rawMsg = (rawMessage || '').trim();
  if (status === 'stopped' && rawMsg.startsWith('已停止')) {
    const inner = rawMsg.match(/^已停止（(.+)）$/);
    rawMsg = inner ? inner[1] : rawMsg.replace(/^已停止[，,：:\s]*/, '');
  } else if (status === 'paused' && rawMsg === '批次已归档，同步已暂停') {
    rawMsg = '批次已归档';
  }
  return (status === 'synced' && rawMsg === '已是最新') || rawMsg === label ? '' : rawMsg;
}

export function renderBatchBar(): void {
  const bar = typeof $ === 'function' ? ($('#hubBatchBar') as HTMLElement | null) : null;
  if (!bar) return;
  const batch = activeBatchObject();
  const shared = batch ? batchInfo(batch) : null;
  if (!batch || !shared) {
    if (hubStore.batchBar.visible) {
      hubStore.batchBar = createEmptyBatchBarSnapshot();
    }
    if (!bar.classList.contains('hidden')) {
      bar.className = 'hub-batch-bar hidden';
    }
    return;
  }

  const status = shared.state || (shared.auto_sync ? 'idle' : 'manual');
  const label = SYNC_LABELS[status] || '待同步';
  const toneClass = status === 'syncing'
    ? 'is-syncing'
    : (status === 'error' ? 'is-error' : (['conflict', 'partial', 'stopped'].includes(status) ? 'is-warn' : 'is-calm'));
  const nextClass = `hub-batch-bar ${toneClass}`;
  if (bar.className !== nextClass) {
    bar.className = nextClass;
  }

  const modeText = (status === 'paused' || status === 'manual') ? '' : (shared.auto_sync ? '自动同步' : '手动同步');
  const timeText = status === 'syncing' ? '' : formatSyncTime(shared.last_sync);
  const spaceLabel = shared.space_name && shared.space_name !== batch.name ? `共享「${shared.space_name}」` : '';
  const upgradePart = shared.reimbursement_needs_upgrade ? '共享进度需升级服务端' : '';
  const { needsFixCount, updatedCount, submittedCount, lockedCount } = scopedReviewCounts(batch, shared);
  const activeFilter = activeHubReviewFilter();
  const metaParts = [
    spaceLabel,
    modeText,
    timeText ? `上次 ${timeText}` : '',
    submittedCount ? `待审核 ${submittedCount}` : '',
    lockedCount ? `已审核 ${lockedCount}` : '',
    upgradePart,
  ].filter(Boolean);
  const metaTitle = lockedCount
    ? `${metaParts.join(' · ')}（已审核条目材料已锁定，管理员可在详情或右键恢复待审核）`
    : metaParts.join(' · ');
  const msgText = normalizeBarMessage(shared.message, status, label);
  const isExpanded = hubStore.expandedReportBatchId === batch.id;
  const issueCount = Number(shared.issue_count || 0)
    || (Number(shared.conflict_count || 0) + Number(shared.other_space_count || 0));
  const showDetailBtn = issueCount > 0 || !!shared.last_sync || ['syncing', 'stopped', 'error'].includes(status);
  const cachedReport = isExpanded ? (hubStore.cachedReports.get(batch.id) || null) : null;
  const isLoadingReport = isExpanded && !cachedReport && hubStore.reportLoading.has(batch.id);

  if (isExpanded && !cachedReport && typeof Api.hubBatchSyncReport === 'function' && !hubStore.reportLoading.has(batch.id)) {
    void loadBatchReport(batch.id);
  }

  hubStore.batchBar = {
    visible: true,
    batch,
    shared,
    status,
    label,
    toneClass,
    msgText,
    metaParts,
    metaTitle,
    needsFixCount,
    updatedCount,
    submittedCount,
    lockedCount,
    activeFilter,
    issueCount,
    showDetailBtn,
    isExpanded,
    cachedReport,
    isLoadingReport,
    canOpenEntry: typeof openEntryDetail === 'function',
  };

  if (mountedBarEl !== bar) {
    unmountBatchBar();
    bar.innerHTML = '';
    batchBarApp = createApp(HubBatchBar, batchBarCallbacks);
    batchBarApp.mount(bar);
    mountedBarEl = bar;
  }
}

export function syncFromBatches(batches: TidocBatch[]): void {
  if (!hubStore.state.connected || !Array.isArray(batches)) return;
  batches.forEach((batch) => {
    if (!batch?.id) return;
    if (batch.shared_batch) {
      if (!hubStore.batchLinks[batch.id]?.checking) {
        hubStore.batchLinks[batch.id] = batch.shared_batch;
      }
    } else {
      delete hubStore.batchLinks[batch.id];
    }
  });
  renderBatchBar();
}

export function paintBatchStates(): void {
  if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
    const batches = (typeof batchState !== 'undefined' ? batchState.batches || [] : []) as TidocBatch[];
    document.querySelectorAll('[data-hub-batch-mark]').forEach((node) => {
      const elNode = node as HTMLElement;
      const batch = batches.find((item) => item.id === elNode.dataset.hubBatchMark);
      if (!batch) return;
      const html = batchIndicatorHtml(batch);
      if (elNode.outerHTML !== html) elNode.outerHTML = html;
    });
  }
  renderBatchBar();
}

export function scheduleSync(delay = 2000): void {
  if (hubRuntime.syncTimer !== null || !hubStore.state.connected) return;
  const needed = hubStore.state.auto_receive_batches
    || hubRuntime.manualSyncPending
    || Object.values(hubStore.batchLinks).some((link) => link.auto_sync || link.state === 'syncing');
  if (!needed) return;
  hubRuntime.syncTimer = setTimeout(() => {
    hubRuntime.syncTimer = null;
    void pollSync();
  }, delay);
}

export async function pollSync(): Promise<void> {
  if (!hubStore.state.connected || typeof Api.hubSyncTick !== 'function') return;
  if (hubRuntime.syncInFlight) {
    scheduleSync();
    return;
  }
  const session = captureHubSession();
  hubRuntime.syncInFlight = true;
  let delay = 2000;
  try {
    const prevExpanded = hubStore.expandedReportBatchId
      ? hubStore.batchLinks[hubStore.expandedReportBatchId]
      : null;
    const result = await Api.hubSyncTick();
    if (!isHubSessionCurrent(session)) return;
    if (result.role && result.role !== hubStore.state.role) {
      hubStore.state.role = result.role;
      applyVisibility();
      renderBatchBar();
    }
    hubStore.batchLinks = result.batches || {};
    hubStore.receiveStatusText = result.discovery_error || '';
    hubRuntime.manualSyncPending = Object.values(hubStore.batchLinks).some((link) => link.state === 'syncing');
    if (hubStore.expandedReportBatchId) {
      const curExpanded = hubStore.batchLinks[hubStore.expandedReportBatchId];
      if (!curExpanded) {
        hubStore.expandedReportBatchId = '';
      } else if (
        !prevExpanded
        || prevExpanded.state !== curExpanded.state
        || prevExpanded.last_sync !== curExpanded.last_sync
        || prevExpanded.message !== curExpanded.message
        || (prevExpanded.progress?.done ?? -1) !== (curExpanded.progress?.done ?? -1)
      ) {
        void loadBatchReport(hubStore.expandedReportBatchId);
      }
    }
    paintBatchStates();
    if (Number(result.generation || 0) !== hubRuntime.syncGeneration) {
      hubRuntime.syncGeneration = Number(result.generation || 0);
      if (typeof loadProfiles === 'function') await loadProfiles();
      await refreshEntries();
    }
  } catch {
    delay = 10000;
  } finally {
    hubRuntime.syncInFlight = false;
    if (session.epoch === hubRuntime.sessionEpoch) scheduleSync(delay);
  }
}

export async function syncBatch(batch: Pick<TidocBatch, 'id'> & Partial<TidocBatch>): Promise<void> {
  const session = captureHubSession();
  try {
    const res = await Api.hubSyncBatch(batch.id);
    if (!isHubSessionCurrent(session)) return;
    if (res && res.shared) hubStore.batchLinks[batch.id] = res.shared;
    else if (hubStore.batchLinks[batch.id]) {
      hubStore.batchLinks[batch.id] = {
        ...hubStore.batchLinks[batch.id],
        state: 'syncing',
        can_stop: true,
        can_resume: false,
      };
    }
    hubRuntime.manualSyncPending = true;
    paintBatchStates();
    await pollSync();
    scheduleSync(500);
  } catch (e) {
    toast((e as ApiError).message, 'err');
  }
}

export async function stopBatchSync(batch: TidocBatch): Promise<void> {
  if (typeof Api.hubStopBatchSync !== 'function') return;
  try {
    const res = await Api.hubStopBatchSync(batch.id);
    if (res && res.shared) hubStore.batchLinks[batch.id] = res.shared;
    hubRuntime.manualSyncPending = Object.values(hubStore.batchLinks).some((link) => link.state === 'syncing');
    paintBatchStates();
    if (hubStore.expandedReportBatchId === batch.id) await loadBatchReport(batch.id);
    await pollSync();
  } catch (e) {
    toast((e as ApiError).message, 'err');
  }
}

export async function openBatchReport(batch: TidocBatch): Promise<void> {
  if (!batch?.id) return;
  hubStore.expandedReportBatchId = batch.id;
  const curId = typeof actualBatchId === 'function' ? actualBatchId() : batchState.batchFilter;
  if (curId !== batch.id && typeof focusBatch === 'function') {
    await focusBatch(batch.id);
  } else {
    renderBatchBar();
  }
  await loadBatchReport(batch.id);
}

export async function openBatchChanges(batch: TidocBatch): Promise<void> {
  const shared = batchInfo(batch);
  if (!shared) return;
  if (
    Number(shared.report_counts?.remote_unavailable || 0) > 0
    && Number(shared.conflict_count || 0) === Number(shared.report_counts?.remote_unavailable)
  ) {
    await openBatchReport(batch);
    return;
  }
  if (!Number(shared.conflict_count || 0) && Number(shared.other_space_count || 0) > 0) {
    await openBatchSharing(batch);
    return;
  }
  await hubHandlers.openPullPreview(
    { id: shared.space_id, name: shared.space_name || batch.name, status: 'active' },
    {
      batchId: batch.id,
      onDone: async () => {
        await syncBatch(batch);
      },
    },
  );
}

export async function openBatchSharing(
  batch: TidocBatch | null = null,
  { space = null }: { space?: HubSpace | null } = {},
): Promise<void> {
  const shared = batch ? batchInfo(batch) : null;
  if (shared && batch) {
    let dialog: ModalHandle;
    const unlink = mkBtn('取消关联', 'ghost danger push-left', async () => {
      if (!confirm('取消关联后停止同步，本机和共享批次中的条目都会保留。继续吗？')) return;
      unlink.disabled = true;
      try {
        await Api.hubUnlinkBatch(batch.id);
        dialog.close();
        await refreshState();
        await refreshEntries();
      } catch (e) {
        unlink.disabled = false;
        toast((e as ApiError).message, 'err');
      }
    });
    const doneBtn = mkBtn('完成', 'primary', () => dialog.close());
    ({ modalHandle: dialog } = mountVueModal(
      HubBatchSharingModal,
      {
        batch,
        shared,
        choices: [],
        canCreateSpace: false,
        canDetachOtherSpace: typeof Api.hubDetachOtherSpaceEntries === 'function',
        onAutoSyncChanged: async () => {
          await refreshState();
          paintBatchStates();
        },
        onDetachSuccess: async () => {
          dialog.close();
          await refreshState();
          await syncBatch(batch);
        },
      },
      {
        title: '共享设置',
        compact: true,
        footer: [unlink, doneBtn],
      },
    ));
    return;
  }

  let spaces: HubSpace[];
  const progress = taskProgress('正在读取共享批次…');
  try {
    spaces = space ? [space] : ((await Api.hubListSpaces(false)).spaces || []);
  } catch (e) {
    toast((e as ApiError).message, 'err');
    return;
  } finally {
    progress.close();
  }
  const choices = spaces.filter((item) => item.status !== 'archived');
  const canCreateSpace = !!(batch && !space);
  const allowNewSpaceInitial = !!(isAdmin() && canCreateSpace);
  let dialog: ModalHandle;
  let vmRef: { getSelection: () => { spaceId: string; autoSync: boolean } } | null = null;
  const confirmBtn = mkBtn(batch ? '共享并同步' : '加入并同步', 'primary', async () => {
    if (!vmRef) return;
    confirmBtn.disabled = true;
    try {
      const { spaceId, autoSync } = vmRef.getSelection();
      const result = await Api.hubLinkBatch(batch?.id || '', spaceId, autoSync);
      dialog.close();
      await refreshState();
      await loadBatches();
      if (batchState.batchFilter !== result.batch_id) await focusBatch(result.batch_id);
      else await refreshEntries();
      await syncBatch({ id: result.batch_id });
    } catch (e) {
      confirmBtn.disabled = false;
      toast((e as ApiError).message, 'err');
    }
  });
  confirmBtn.disabled = !choices.length && !allowNewSpaceInitial;
  ({ modalHandle: dialog, vm: vmRef } = mountVueModal<{
    getSelection: () => { spaceId: string; autoSync: boolean };
  }>(
    HubBatchSharingModal,
    {
      batch,
      shared: null,
      choices,
      canCreateSpace,
      canDetachOtherSpace: false,
      onAutoSyncChanged: async () => {},
      onDetachSuccess: async () => {},
    },
    {
      title: batch ? `共享「${batch.name}」` : '加入共享批次',
      compact: true,
      footer: [mkBtn('取消', 'ghost', () => dialog.close()), confirmBtn],
    },
  ));
}
