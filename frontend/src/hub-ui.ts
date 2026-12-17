/* hub-ui.ts — 共享批次；自动同步按批次开启，默认手动同步。 */
import { createApp, reactive, type App as VueApp, type Component } from 'vue';
import { Api } from './api';
import { mountVue } from './mount';
import {
  $,
  State,
  actualBatchId,
  el,
  esc,
  focusBatch,
  isBatchReimbursed,
  isEntryReimbursed,
  loadBatches,
  loadProfiles,
  mkBtn,
  modal,
  openEntryDetail,
  refreshEntries,
  setHubReviewFilter,
  setQuickView,
  taskProgress,
  toast,
  uiIcon,
} from './app';
import { openBindleImportPreview, type BindleImportOptions } from './bindle-ui';
import HubBatchBar from './hub/HubBatchBar.vue';
import HubBatchReviewModal, {
  type BatchReviewIssueRow,
  type BatchReviewPlan,
} from './hub/HubBatchReviewModal.vue';
import HubBatchSharingModal from './hub/HubBatchSharingModal.vue';
import HubConflictPullModal from './hub/HubConflictPullModal.vue';
import HubDeleteUserModal from './hub/HubDeleteUserModal.vue';
import HubEditUserModal from './hub/HubEditUserModal.vue';
import HubExportAccountsModal from './hub/HubExportAccountsModal.vue';
import HubMemberSetupDoneModal from './hub/HubMemberSetupDoneModal.vue';
import HubMemberSetupModal from './hub/HubMemberSetupModal.vue';
import HubReturnDialogModal from './hub/HubReturnDialogModal.vue';
import HubReviewDialogModal from './hub/HubReviewDialogModal.vue';
import HubRosterSyncModal from './hub/HubRosterSyncModal.vue';
import HubSettingsModal from './hub/HubSettingsModal.vue';
import HubSpaceEntriesModal from './hub/HubSpaceEntriesModal.vue';
import HubWithdrawLeaveModal from './hub/HubWithdrawLeaveModal.vue';
import HubWithdrawnAckModal from './hub/HubWithdrawnAckModal.vue';
import HubWorkspaceModal from './hub/HubWorkspaceModal.vue';
import {
  formatSyncTime,
  hubRuntime,
  hubStore,
  nextSubmissionId,
  setButtonBusy,
} from './hub/state';
import {
  BATCH_REVIEW_ACTION_META,
  REVIEW_LABELS,
  SYNC_LABELS,
  type ActionOptions,
  type ApiError,
  type BatchReviewAction,
  type BatchReviewOutcome,
  type DetailBannerOptions,
  type HubBatchLink,
  type HubEntryMeta,
  type HubSettingsState,
  type HubSpace,
  type HubUser,
  type ModalHandle,
  type OnDoneCallback,
  type TidocBatch,
  type TidocEntry,
} from './hub/types';

interface ModalOptions {
  title: string;
  footer: HTMLElement[];
  wide?: boolean;
  compact?: boolean;
  key?: string;
  guard?: () => boolean | Promise<boolean>;
  onClose?: () => void;
}

function mountVueModal<TExpose = Record<string, unknown>>(
  component: Component,
  props: Record<string, unknown>,
  options: ModalOptions,
): { modalHandle: ModalHandle; vm: TExpose } {
  const host = el('div');
  const { instance: vm, unmount: cleanup } = mountVue<TExpose>(host, component, props);
  const modalHandle = modal({
    title: options.title,
    wide: options.wide,
    compact: options.compact,
    key: options.key,
    guard: options.guard,
    body: host,
    footer: options.footer,
    onClose: () => {
      cleanup();
      options.onClose?.();
    },
  }) as ModalHandle;
  if (modalHandle.body && !modalHandle.body.contains(host)) {
    cleanup();
  }
  return { modalHandle, vm };
}

let batchBarApp: VueApp<Element> | null = null;
let mountedBarEl: HTMLElement | null = null;

function isConnected(): boolean {
  return !!hubStore.state.connected;
}

function isAdmin(): boolean {
  return !!(hubStore.state.connected && hubStore.state.role === 'admin');
}

// 「未进批次」看板不是批次；聚焦本地批次但未共享时也没有可审核的条目。
function batchReviewAvailable(): boolean {
  if (!isAdmin()) return false;
  if (typeof State === 'undefined') return false;
  if (String(State.batchFilter || '') === 'unbatched') return false;
  const filter = String(State.batchFilter || '');
  // 没有 app.js 的 actualBatchId 时（例如单独加载 hub-ui.js）按批次筛选值判断。
  const batchId = typeof actualBatchId === 'function'
    ? actualBatchId()
    : (filter === 'archived' || filter.startsWith('__') ? '' : filter);
  if (!batchId) return true;
  const batches = (State.batches || []) as TidocBatch[];
  const currentBatch = State.currentBatch as TidocBatch | null;
  const batch = batches.find((item) => item.id === batchId)
    || (currentBatch?.id === batchId ? currentBatch : null);
  return !!batch && !!batchInfo(batch);
}

function syncBatchReviewVisibility(): void {
  const btn = typeof $ === 'function' ? ($('#batchHubReviewBtn') as HTMLElement | null) : null;
  if (!btn) return;
  btn.classList.toggle('hidden', !batchReviewAvailable());
}

function applyVisibility(): void {
  const topBtn = typeof $ === 'function' ? ($('#hubBtn') as HTMLElement | null) : null;
  const reviewChip = typeof $ === 'function' ? ($('#hubReviewChip') as HTMLElement | null) : null;
  if (topBtn) topBtn.classList.toggle('hidden', !hubStore.state.connected);
  syncBatchReviewVisibility();
  if (reviewChip) reviewChip.classList.toggle('hidden', !hubStore.state.connected);
  if (!hubStore.state.connected && typeof $ === 'function') {
    const reviewSelect = $('#filterHubReview') as HTMLSelectElement | null;
    if (reviewSelect && reviewSelect.value) reviewSelect.value = '';
  }
}

async function refreshState(): Promise<HubSettingsState> {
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
    hubRuntime.sessionEpoch++;
    hubRuntime.syncIdentity = identity;
    hubRuntime.syncGeneration = 0;
    hubStore.batchLinks = {};
    hubStore.cachedReports.clear();
    hubStore.expandedReportBatchId = '';
    hubRuntime.manualSyncPending = false;
    if (hubRuntime.syncTimer !== null) clearTimeout(hubRuntime.syncTimer);
    hubRuntime.syncTimer = null;
  }
  if (!hubStore.state.connected) {
    hubRuntime.sessionEpoch++;
    hubStore.batchLinks = {};
    hubStore.cachedReports.clear();
    hubStore.expandedReportBatchId = '';
    hubRuntime.manualSyncPending = false;
    if (hubRuntime.syncTimer !== null) clearTimeout(hubRuntime.syncTimer);
    hubRuntime.syncTimer = null;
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
  // 批次关联在上一步才取到，批量审核按钮需按最新的共享批次状态重新判断。
  syncBatchReviewVisibility();
  return hubStore.state;
}

function batchInfo(batch: TidocBatch | null | undefined): HubBatchLink | null {
  if (!hubStore.state.connected || !batch) return null;
  return hubStore.batchLinks[batch.id] || batch.shared_batch || null;
}

function canSyncBatch(batch: TidocBatch | null | undefined): boolean {
  const shared = batchInfo(batch);
  return !!(
    hubStore.state.connected
    && shared
    && (!shared.server_url || shared.server_url === hubStore.state.server_url)
    && (!shared.user_id || shared.user_id === hubStore.state.user_id)
  );
}

async function validateBatchDestination(batchId: string): Promise<boolean> {
  const batches = (State.batches || []) as TidocBatch[];
  const batch = batches.find((item) => item.id === batchId);
  if (batch && typeof isBatchReimbursed === 'function' && isBatchReimbursed(batch)) {
    toast('目标批次已报销锁定，不可移入条目', 'err');
    return false;
  }
  if (!batch || !canSyncBatch(batch)) return true;
  const shared = batchInfo(batch);
  if (!shared) return true;
  const epoch = hubRuntime.sessionEpoch;
  try {
    const spaces = ((await Api.hubListSpaces(true)).spaces || []) as HubSpace[];
    if (epoch !== hubRuntime.sessionEpoch) {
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

function batchIndicatorHtml(batch: TidocBatch): string {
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

function activeBatchObject(): TidocBatch | null {
  const filter = String(State.batchFilter || '');
  const bid = typeof actualBatchId === 'function'
    ? actualBatchId()
    : (filter && !filter.startsWith('__') ? filter : '');
  if (!bid) return null;
  const batches = (State.batches || []) as TidocBatch[];
  const currentBatch = State.currentBatch as TidocBatch | null;
  return batches.find((item) => item.id === bid)
    || (currentBatch?.id === bid ? currentBatch : null);
}

async function loadBatchReport(batchId: string): Promise<void> {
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
  const selectVal = typeof $ === 'function'
    ? (($('#filterHubReview') as HTMLSelectElement | null)?.value || '')
    : '';
  if (selectVal) return selectVal;
  if (State.quickView === 'hub_needs_fix') return 'needs_fix';
  if (State.quickView === 'hub_updated') return 'updated';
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
    typeof State === 'undefined'
    || !batch?.id
    || State.hubScopeBatchId !== batch.id
    || !Array.isArray(State.hubScopeEntries)
  ) {
    return fallback;
  }
  const counts = { submittedCount: 0, needsFixCount: 0, updatedCount: 0, lockedCount: 0 };
  for (const entry of State.hubScopeEntries as TidocEntry[]) {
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

function renderBatchBar(): void {
  const bar = typeof $ === 'function' ? ($('#hubBatchBar') as HTMLElement | null) : null;
  if (!bar) return;
  const ds = bar.dataset ?? ({} as DOMStringMap);
  const batch = activeBatchObject();
  const shared = batch ? batchInfo(batch) : null;
  if (!batch || !shared) {
    unmountBatchBar();
    hubStore.batchBar.visible = false;
    hubStore.batchBar.batch = null;
    hubStore.batchBar.shared = null;
    ds.renderKey = '';
    bar.classList.add('hidden');
    bar.innerHTML = '';
    return;
  }

  const status = shared.state || (shared.auto_sync ? 'idle' : 'manual');
  const label = SYNC_LABELS[status] || '待同步';
  const toneClass = status === 'syncing'
    ? 'is-syncing'
    : (status === 'error' ? 'is-error' : (['conflict', 'partial', 'stopped'].includes(status) ? 'is-warn' : 'is-calm'));
  bar.className = `hub-batch-bar ${toneClass}`;

  const modeText = (status === 'paused' || status === 'manual') ? '' : (shared.auto_sync ? '自动同步' : '手动同步');
  const timeText = status === 'syncing' ? '' : formatSyncTime(shared.last_sync);
  const spaceLabel = shared.space_name && shared.space_name !== batch.name ? `共享「${shared.space_name}」` : '';
  const upgradePart = shared.reimbursement_needs_upgrade ? '共享进度需升级服务端' : '';
  const {
    needsFixCount,
    updatedCount,
    submittedCount,
    lockedCount,
  } = scopedReviewCounts(batch, shared);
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
  let rawMsg = (shared.message || '').trim();
  if (status === 'stopped' && rawMsg.startsWith('已停止')) {
    const inner = rawMsg.match(/^已停止（(.+)）$/);
    rawMsg = inner ? inner[1] : rawMsg.replace(/^已停止[，,：:\s]*/, '');
  } else if (status === 'paused' && rawMsg === '批次已归档，同步已暂停') {
    rawMsg = '批次已归档';
  }
  const msgText = (status === 'synced' && rawMsg === '已是最新') || rawMsg === label ? '' : rawMsg;
  const isExpanded = hubStore.expandedReportBatchId === batch.id;
  const issueCount = Number(shared.issue_count || 0)
    || (Number(shared.conflict_count || 0) + Number(shared.other_space_count || 0));
  const showDetailBtn = issueCount > 0 || !!shared.last_sync || ['syncing', 'stopped', 'error'].includes(status);
  const cachedReport = isExpanded ? (hubStore.cachedReports.get(batch.id) || null) : null;
  const isLoadingReport = isExpanded && !cachedReport && hubStore.reportLoading.has(batch.id);
  const renderKey = JSON.stringify([
    batch.id, status, msgText, metaParts,
    !!shared.can_stop, !!shared.can_resume, !!shared.stopping,
    !!shared.reimbursement_needs_upgrade, Number(shared.reimbursement_revision || 0),
    needsFixCount, updatedCount, submittedCount, lockedCount, activeFilter,
    issueCount, isExpanded, isLoadingReport, cachedReport || null,
  ]);
  if (ds.renderKey === renderKey && bar.innerHTML && mountedBarEl === bar) return;
  ds.renderKey = renderKey;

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
    batchBarApp = createApp(HubBatchBar, {
      onStop: (b: TidocBatch): void => void stopBatchSync(b),
      onSync: (b: TidocBatch): void => void syncBatch(b),
      onChanges: (b: TidocBatch): void => void openBatchChanges(b),
      onSettings: (b: TidocBatch): void => void openBatchSharing(b),
      onToggleFilter: (targetState: 'needs_fix' | 'updated') => toggleHubReviewFilter(targetState),
      onToggleDetail: (b: TidocBatch) => {
        hubStore.expandedReportBatchId = hubStore.expandedReportBatchId === b.id ? '' : b.id;
        renderBatchBar();
        if (hubStore.expandedReportBatchId === b.id) void loadBatchReport(b.id);
      },
      onRetryReport: (b: TidocBatch) => {
        hubStore.cachedReports.delete(b.id);
        renderBatchBar();
        void loadBatchReport(b.id);
      },
      onRepush: (entryId: string, b: TidocBatch, button: HTMLButtonElement) => {
        const curShared = batchInfo(b);
        void pushSingleEntryToSpace(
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
    });
    batchBarApp.mount(bar);
    mountedBarEl = bar;
  }
}

function syncFromBatches(batches: TidocBatch[]): void {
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

function paintBatchStates(): void {
  if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
    const batches = (State.batches || []) as TidocBatch[];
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

function scheduleSync(delay = 2000): void {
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

async function pollSync(): Promise<void> {
  if (!hubStore.state.connected || typeof Api.hubSyncTick !== 'function') return;
  if (hubRuntime.syncInFlight) {
    scheduleSync();
    return;
  }
  const epoch = hubRuntime.sessionEpoch;
  hubRuntime.syncInFlight = true;
  let delay = 2000;
  try {
    const prevExpanded = hubStore.expandedReportBatchId
      ? hubStore.batchLinks[hubStore.expandedReportBatchId]
      : null;
    const result = await Api.hubSyncTick();
    if (epoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) return;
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
    if (epoch === hubRuntime.sessionEpoch) scheduleSync(delay);
  }
}

async function syncBatch(batch: Pick<TidocBatch, 'id'> & Partial<TidocBatch>): Promise<void> {
  const epoch = hubRuntime.sessionEpoch;
  try {
    const res = await Api.hubSyncBatch(batch.id);
    if (epoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) return;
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

async function stopBatchSync(batch: TidocBatch): Promise<void> {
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

async function openBatchReport(batch: TidocBatch): Promise<void> {
  if (!batch?.id) return;
  hubStore.expandedReportBatchId = batch.id;
  const curId = typeof actualBatchId === 'function' ? actualBatchId() : State.batchFilter;
  if (curId !== batch.id && typeof focusBatch === 'function') {
    await focusBatch(batch.id);
  } else {
    renderBatchBar();
  }
  await loadBatchReport(batch.id);
}

async function openBatchChanges(batch: TidocBatch): Promise<void> {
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
  await openPullPreview(
    { id: shared.space_id, name: shared.space_name || batch.name, status: 'active' },
    {
      batchId: batch.id,
      onDone: async () => {
        await syncBatch(batch);
      },
    },
  );
}

async function openBatchSharing(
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
        isAdmin: isAdmin(),
        allowNewSpace: false,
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
  const allowNewSpace = !!(isAdmin() && batch && !space);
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
      if (State.batchFilter !== result.batch_id) await focusBatch(result.batch_id);
      else await refreshEntries();
      await syncBatch({ id: result.batch_id });
    } catch (e) {
      confirmBtn.disabled = false;
      toast((e as ApiError).message, 'err');
    }
  });
  confirmBtn.disabled = !choices.length && !allowNewSpace;
  ({ modalHandle: dialog, vm: vmRef } = mountVueModal<{
    getSelection: () => { spaceId: string; autoSync: boolean };
  }>(
    HubBatchSharingModal,
    {
      batch,
      shared: null,
      choices,
      isAdmin: isAdmin(),
      allowNewSpace,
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

function summaryText(): string {
  if (!hubStore.state.connected) return '未连接（纯离线模式）';
  const roleLabel = hubStore.state.role === 'admin' ? '管理员' : '队员';
  return `已连接 · ${hubStore.state.name || '未命名'}（${roleLabel}）`;
}

function matchesCurrentHub(hub: HubEntryMeta | null | undefined): boolean {
  return !!(
    hubStore.state.connected
    && hub
    && hub.remote_entry_id
    && (!hub.server_url || hub.server_url === hubStore.state.server_url)
  );
}

function canQuickApprove(entry: TidocEntry | null | undefined): boolean {
  if (typeof isEntryReimbursed === 'function' && isEntryReimbursed(entry)) return false;
  const hub = entry?.hub;
  return !!(
    isAdmin()
    && matchesCurrentHub(hub)
    && ['submitted', 'needs_fix', 'updated'].includes(hub?.review_state || '')
  );
}

function canQuickReturn(entry: TidocEntry | null | undefined): boolean {
  if (typeof isEntryReimbursed === 'function' && isEntryReimbursed(entry)) return false;
  const hub = entry?.hub;
  return !!(
    isAdmin()
    && matchesCurrentHub(hub)
    && ['submitted', 'updated'].includes(hub?.review_state || '')
  );
}

function canRevertReview(entry: TidocEntry | null | undefined): boolean {
  if (typeof isEntryReimbursed === 'function' && isEntryReimbursed(entry)) return false;
  const hub = entry?.hub;
  return !!(isAdmin() && matchesCurrentHub(hub) && hub?.review_state === 'locked');
}

function badgeHtml(entry: TidocEntry | null | undefined): string {
  const hub = entry?.hub;
  if (!matchesCurrentHub(hub) || !hub) return '';
  const st = hub.review_state || '';
  const space = hub.space_name ? `「${hub.space_name}」` : '共享区';
  if (st === 'needs_fix') {
    const tip = hub.review_note ? `${space} 审核退回：${hub.review_note}` : `${space} 审核退回修改`;
    return `<span class="badge hub-needs-fix" data-tooltip="${esc(tip)}">待修改</span>`;
  }
  if (st === 'updated') {
    return `<span class="badge hub-updated" data-tooltip="${esc(`${space} 已重新提交，等待汇总人复核`)}">待复核</span>`;
  }
  if (st === 'locked') {
    return `<span class="badge hub-locked" data-tooltip="${esc(`${space} 已审核通过并锁定，队员不可修改；管理员可恢复待审核`)}">已审核</span>`;
  }
  if (st === 'withdrawn') {
    return `<span class="badge hub-withdrawn" data-tooltip="${esc(`${space} 已撤回`)}">已撤回</span>`;
  }
  return '';
}

function cardNoteHtml(entry: TidocEntry | null | undefined): string {
  const hub = entry?.hub;
  if (!matchesCurrentHub(hub) || hub?.review_state !== 'needs_fix' || !hub.review_note) return '';
  return `<div class="hub-review-note" data-tooltip-overflow="${esc(hub.review_note)}">审核意见：${esc(hub.review_note)}</div>`;
}

function detailBannerHtml(entry: TidocEntry | null | undefined): string {
  const hub = entry?.hub;
  if (!matchesCurrentHub(hub) || !hub || !entry) return '';
  const reimbLocked = typeof isEntryReimbursed === 'function' && isEntryReimbursed(entry);
  const label = REVIEW_LABELS[hub.review_state || ''] || hub.review_state || '已同步';
  const canApprove = !reimbLocked && canQuickApprove(entry);
  const canRevert = !reimbLocked && canRevertReview(entry);
  const canPush = !reimbLocked && hubStore.state.connected && hub.review_state !== 'withdrawn' && (hub.review_state !== 'locked' || isAdmin());
  const canReview = !reimbLocked && isAdmin() && hub.review_state !== 'withdrawn';
  const canWithdraw = !reimbLocked && hubStore.state.connected && hub.review_state !== 'withdrawn' && (hub.review_state !== 'locked' || isAdmin());
  const profiles = (State.profiles || []) as Array<{ id: string; name: string }>;
  const localName = entry.profile_name || profiles.find((p) => p.id === entry.profile_id)?.name || '';
  const badgeTip = hub.review_state === 'locked'
    ? '已审核通过并锁定，队员不可修改；管理员可恢复待审核'
    : '';
  const pushTitle = hub.space_name
    ? `将本条修改与新材料直接上传到共享区「${hub.space_name}」`
    : '将本条修改与新材料直接上传到当前共享区';
  return `<div class="hub-detail-bar is-${esc(hub.review_state || 'submitted')}">
      <div class="hub-detail-copy">
        <b>共享区 · ${esc(hub.space_name || '已关联')}</b>
        <span class="badge hub-${esc(hub.review_state || 'submitted')}"${badgeTip ? ` title="${esc(badgeTip)}"` : ''}>${esc(label)}</span>
        ${hub.owner_name && hub.owner_name !== localName ? `<span class="hub-detail-meta">共享报账人 ${esc(hub.owner_name)}</span>` : ''}
        ${hub.review_note ? `<div class="hub-detail-note">审核意见：${esc(hub.review_note)}</div>` : ''}
      </div>
      <div class="hub-detail-actions">
        ${canApprove ? '<button type="button" class="btn small primary" data-hub-detail-approve title="审核通过并锁定（通过后队员不可修改，管理员可恢复待审核）">审核通过</button>' : ''}
        ${canApprove ? '<button type="button" class="btn small ghost" data-hub-detail-return title="退回给队员修改并填写原因">退回修改</button>' : ''}
        ${canRevert ? '<button type="button" class="btn small ghost" data-hub-detail-revert title="解除锁定并恢复为待审核，允许队员修改或重新审查">恢复待审核</button>' : ''}
        ${canPush ? `<button type="button" class="btn small ghost" data-hub-detail-push title="${esc(pushTitle)}">上传更新</button>` : ''}
        ${canReview ? '<button type="button" class="btn small ghost" data-hub-detail-review>审核状态</button>' : ''}
        ${canWithdraw ? '<button type="button" class="btn small ghost" data-hub-detail-withdraw>撤回</button>' : ''}
      </div>
    </div>`;
}

function entrySharedBatch(entry: TidocEntry | null | undefined): {
  batch: TidocBatch;
  shared: HubBatchLink;
} | null {
  if (!hubStore.state.connected || !entry) return null;
  if (Array.isArray(entry.batches)) {
    for (const b of entry.batches) {
      if (!b?.id) continue;
      const shared = batchInfo(b);
      if (shared && shared.space_id && canSyncBatch(b)) return { batch: b, shared };
    }
    return null;
  }
  const active = activeBatchObject();
  if (active) {
    const shared = batchInfo(active);
    if (shared && shared.space_id && canSyncBatch(active)) return { batch: active, shared };
  }
  return null;
}

function detailHeaderAction(entry: TidocEntry, onChanged?: OnDoneCallback): HTMLButtonElement | null {
  if (typeof isEntryReimbursed === 'function' && isEntryReimbursed(entry)) return null;
  if (
    !hubStore.state.connected
    || (matchesCurrentHub(entry?.hub) && entry.hub?.review_state !== 'withdrawn')
    || typeof document === 'undefined'
    || !document.createElement
  ) {
    return null;
  }
  const target = entrySharedBatch(entry);
  if (!target) return null;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'modal-head-action';
  button.setAttribute('data-hub-detail-push', '');
  button.setAttribute('aria-label', '上传到当前共享区');
  button.dataset.tooltip = `直接上传到共享批次「${target.shared.space_name || target.batch.name}」`;
  button.innerHTML = uiIcon('cloudUpload', 15) || uiIcon('cloud', 15);
  button.onclick = () => {
    void pushSingleEntryToSpace(
      entry.id,
      target.shared.space_id,
      target.shared.space_name || target.batch.name || '',
      { button, onDone: onChanged, isUpdate: false },
    );
  };
  return button;
}

function bindDetailBanner(
  body: HTMLElement,
  entry: TidocEntry,
  onChanged?: OnDoneCallback,
  { beforeAction }: DetailBannerOptions = {},
): void {
  const runWithFlush = async (fn: () => unknown) => {
    if (typeof beforeAction === 'function') {
      const ok = await beforeAction();
      if (ok === false) return;
    }
    return fn();
  };
  const approveBtn = body.querySelector('[data-hub-detail-approve]') as HTMLButtonElement | null;
  if (approveBtn) {
    approveBtn.onclick = () => quickApproveEntry(entry, {
      button: approveBtn,
      onDone: onChanged,
      beforeSubmit: beforeAction,
    });
  }
  const returnBtn = body.querySelector('[data-hub-detail-return]') as HTMLButtonElement | null;
  if (returnBtn) {
    returnBtn.onclick = () => runWithFlush(() => openReturnDialog(entry, { onDone: onChanged }));
  }
  const revertBtn = body.querySelector('[data-hub-detail-revert]') as HTMLButtonElement | null;
  if (revertBtn) {
    revertBtn.onclick = () => quickRevertReview(entry, {
      button: revertBtn,
      onDone: onChanged,
      beforeSubmit: beforeAction,
    });
  }
  const pushBtn = body.querySelector('[data-hub-detail-push]') as HTMLButtonElement | null;
  if (pushBtn) {
    pushBtn.onclick = () => pushEntryUpdate(entry, {
      button: pushBtn,
      onDone: onChanged,
      beforeSubmit: beforeAction,
    });
  }
  const reviewBtn = body.querySelector('[data-hub-detail-review]') as HTMLButtonElement | null;
  if (reviewBtn) {
    reviewBtn.onclick = () => runWithFlush(() => openReviewDialog(entry, { onDone: onChanged }));
  }
  const withdrawBtn = body.querySelector('[data-hub-detail-withdraw]') as HTMLButtonElement | null;
  if (withdrawBtn) {
    withdrawBtn.onclick = () => runWithFlush(() => withdrawEntryFlow(entry, { onDone: onChanged }));
  }
}

async function openPullPreview(
  space: Pick<HubSpace, 'id' | 'name'> & Partial<HubSpace>,
  { onDone, batchId = '' }: { onDone?: OnDoneCallback; batchId?: string } = {},
): Promise<void> {
  if (!State.currentProfileId) {
    toast('请先创建报账人', 'err');
    return;
  }
  const progress = taskProgress(`正在读取共享区「${space.name}」…`);
  try {
    const schemeId = (State.scheme as { id?: string } | undefined)?.id;
    const preview = await Api.hubPreviewPull(space.id, schemeId);
    progress.close();
    const withdrawn = preview.withdrawn_local || [];
    const withdrawnBanner = withdrawn.length
      ? `<div class="bindle-integrity-warning hub-withdrawn-banner">
          <b>有 ${withdrawn.length} 条本机已拉取条目在共享区被撤回</b>
          <span>${esc(withdrawn.map((w: { owner_name?: string; invoice_no?: string; seller?: string }) => `${w.owner_name || '成员'} · ${w.invoice_no || w.seller || '未命名'}`).join('、'))}（本机记录会保留，不会被自动删除）。</span>
        </div>`
      : '';
    if (!preview.entries?.length && !withdrawn.length) {
      toast(`共享区「${space.name}」目前没有可拉取的条目`, 'ok');
      return;
    }
    if (!preview.entries?.length && withdrawn.length) {
      let wm: ModalHandle;
      const ackBtn = mkBtn('确认知晓并更新状态', 'primary', async () => {
        ackBtn.disabled = true;
        try {
          const r = await Api.hubApplyPull(space.id, State.currentProfileId, {
            selected_entry_indexes: [],
          });
          wm.close();
          await refreshEntries();
          await onDone?.(r);
          toast('已更新本机撤回状态标记', 'ok');
        } catch (err) {
          toast((err as ApiError).message, 'err');
          ackBtn.disabled = false;
        }
      });
      ({ modalHandle: wm } = mountVueModal(
        HubWithdrawnAckModal,
        { withdrawn },
        {
          title: `共享区撤回提醒 · ${space.name}`,
          footer: [mkBtn('关闭', 'ghost', () => wm.close()), ackBtn],
        },
      ));
      return;
    }
    await openBindleImportPreview(`hub:${space.id}`, preview, {
      title: `从共享区拉取 · ${space.name}`,
      sourceLabel: `共享区 · ${space.name}`,
      suggestedBatchName: space.name,
      defaults: batchId ? { batchMode: 'existing', batchId } : undefined,
      comparisonLabel: '共享区',
      sourceBanner: withdrawnBanner,
      entryReviewLabel: (entry: { hub_meta?: { review_state?: string } }) =>
        REVIEW_LABELS[entry.hub_meta?.review_state || ''] || '审核意见已更新',
      confirmLabel: '同步到本机',
      progressText: '正在下载缺失材料并同步到本机…',
      busyText: '正在同步…',
      reopenWithScheme: (scheme: string) => Api.hubPreviewPull(space.id, scheme),
      applyImport: (_tampered: boolean, opts: BindleImportOptions) =>
        Api.hubApplyPull(space.id, State.currentProfileId, opts),
      onImported: (r: unknown) => {
        void onDone?.(r);
      },
    });
  } catch (e) {
    progress.close();
    toast((e as ApiError).message, 'err');
  }
}

function openSpaceEntries(space: HubSpace): void {
  let m: ModalHandle;
  let vmRef: { load: () => Promise<void> } | null = null;
  const refreshBtn = mkBtn('刷新', '', () => {
    void vmRef?.load();
  });
  ({ modalHandle: m, vm: vmRef } = mountVueModal<{ load: () => Promise<void> }>(
    HubSpaceEntriesModal,
    {
      space,
      onLoadingChange: (isLoading: boolean) => {
        refreshBtn.disabled = isLoading;
      },
    },
    {
      title: `共享条目 · ${space.name}`,
      wide: true,
      footer: [mkBtn('返回共享批次', 'ghost', () => m.close()), refreshBtn],
    },
  ));
}

async function openWorkspace(): Promise<void> {
  if (!hubStore.state.connected) {
    await openSettings();
    return;
  }
  if (typeof Api.hubBatchLinks === 'function') {
    hubStore.batchLinks = (await Api.hubBatchLinks()).batches || {};
  }
  let modalHandle: ModalHandle;
  ({ modalHandle } = mountVueModal(
    HubWorkspaceModal,
    {
      isAdmin: isAdmin(),
      onSyncVisibility: applyVisibility,
      onRefreshState: refreshState,
      onLoadBatches: loadBatches,
      onOpenSettings: () => openSettings(),
      onViewEntries: (space: HubSpace) => openSpaceEntries(space),
      onOpenBatch: async (space: HubSpace, linkedBatchId: string) => {
        modalHandle.close();
        if (linkedBatchId) {
          if (State.batchFilter !== linkedBatchId) await focusBatch(linkedBatchId);
        } else {
          await openBatchSharing(null, { space });
        }
      },
    },
    {
      title: '共享批次',
      wide: true,
      footer: [mkBtn('关闭', 'ghost', () => modalHandle.close())],
    },
  ));
}

async function pushSingleEntryToSpace(
  entryId: string,
  spaceId: string,
  spaceName = '',
  { button = null, onDone, beforeSubmit, isUpdate = true }: ActionOptions = {},
): Promise<boolean> {
  if (!hubStore.state.connected) {
    toast('尚未连接共享区，请先在设置中配置', 'err');
    await openSettings();
    return false;
  }
  if (!entryId || !spaceId) {
    toast('请先将条目放入已共享的批次，再上传到共享区', 'err');
    return false;
  }
  if (hubRuntime.quickPushInFlight.has(entryId)) return false;

  const startEpoch = hubRuntime.sessionEpoch;
  hubRuntime.quickPushInFlight.add(entryId);
  const origText = button ? button.textContent : '';
  const origDisabled = button ? !!button.disabled : false;
  if (button) {
    setButtonBusy(button, true, '上传中…');
  }
  try {
    if (typeof beforeSubmit === 'function') {
      const ok = await beforeSubmit();
      if (ok === false) return false;
    }
    if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) return false;
    const prepared = await Api.hubPreparePush(spaceId, [entryId]);
    if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) return false;
    const res = await Api.hubPushEntries(spaceId, [entryId], spaceName || '', prepared.plan_id);
    if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) return false;

    if (res.pushed?.length || res.unchanged?.length) {
      await refreshState();
      if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) return false;
      if (onDone) await onDone(res);
      else await refreshEntries();
      toast(
        res.pushed?.length ? (isUpdate ? '已上传更新到共享区' : '已上传到共享区') : '共享区已是最新，无需上传',
        'ok',
      );
      return true;
    }
    if (res.conflicts?.length) {
      const errText = res.conflicts[0].error || '共享区条目已更新，请先拉取合并后再上传更新。';
      let cm: ModalHandle;
      const pullBtn = mkBtn('立即拉取合并', 'primary', () => {
        cm.close();
        void openPullPreview({ id: spaceId, name: spaceName || '共享批次' }, { onDone });
      });
      ({ modalHandle: cm } = mountVueModal(
        HubConflictPullModal,
        { errorText: errText },
        {
          title: '需要核对版本变化',
          compact: true,
          footer: [mkBtn('关闭', 'ghost', () => cm.close()), pullBtn],
        },
      ));
      return false;
    }
    if (res.locked?.length) {
      await refreshState();
      if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) return false;
      if (onDone) await onDone(res);
      else await refreshEntries();
      toast(res.locked[0].error || '条目已被审核锁定，无法上传更新', 'err');
      return false;
    }
    const errMsg = res.duplicates?.[0]?.error || res.failed?.[0]?.error || '上传失败，请重试';
    toast(errMsg, 'err');
    return false;
  } catch (e) {
    if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) return false;
    toast((e as ApiError)?.message || '上传失败', 'err');
    return false;
  } finally {
    hubRuntime.quickPushInFlight.delete(entryId);
    if (button && (!('isConnected' in button) || button.isConnected)) {
      const tidocUi = (window as unknown as { TidocUI?: { setBusy?: unknown } }).TidocUI;
      if (tidocUi?.setBusy) {
        setButtonBusy(button, false);
      } else {
        setButtonBusy(button, false);
        button.textContent = origText;
      }
      button.disabled = origDisabled;
    }
  }
}

async function pushEntryUpdate(entry: TidocEntry | null | undefined, opts: ActionOptions = {}): Promise<boolean> {
  if (!entry?.id) return false;
  const hub = entry.hub;
  if (matchesCurrentHub(hub) && hub?.space_id && hub.review_state !== 'withdrawn') {
    return pushSingleEntryToSpace(entry.id, hub.space_id, hub.space_name || '', {
      ...opts,
      isUpdate: true,
    });
  }
  const target = entrySharedBatch(entry);
  if (target) {
    return pushSingleEntryToSpace(
      entry.id,
      target.shared.space_id,
      target.shared.space_name || target.batch.name || '',
      { ...opts, isUpdate: false },
    );
  }
  toast('请先将条目放入已共享的批次，再上传到共享区', 'err');
  return false;
}

async function confirmAndWithdrawBeforeBatchLeave(
  entryIds: string[],
  targetBatchId = '',
  options: { actionLabel?: string; confirmLabel?: string } = {},
): Promise<boolean> {
  const ids = [...new Set((entryIds || []).filter(Boolean))];
  if (!ids.length) return true;
  const stateEntries = (typeof State !== 'undefined' && Array.isArray(State.entries)
    ? State.entries
    : []) as TidocEntry[];
  const entryMap = new Map(stateEntries.map((e) => [e.id, e]));
  const loaded = await Promise.all(
    ids.map(async (id) => {
      let entry: TidocEntry | null = entryMap.get(id) || null;
      if ((!entry || !entry.batches) && typeof Api.getEntry === 'function') {
        try {
          entry = await Api.getEntry(id);
        } catch {
          // ignore
        }
      }
      let curBatchId = entry?.batches?.[0]?.id || '';
      if (!curBatchId && typeof Api.batchesOfEntry === 'function') {
        try {
          const rows = await Api.batchesOfEntry(id);
          curBatchId = rows?.[0]?.id || '';
        } catch {
          // ignore
        }
      }
      return { id, entry, curBatchId };
    }),
  );

  const nextBatchId = targetBatchId || '';
  const leavingShared = loaded.filter(
    ({ entry, curBatchId }) =>
      curBatchId
      && curBatchId !== nextBatchId
      && entry?.hub?.remote_entry_id
      && entry.hub.review_state !== 'withdrawn',
  );
  if (!leavingShared.length) return true;

  if (!hubStore.state.connected) {
    toast('有条目已上传到共享区，请先连接共享区后再移出（移出需同步撤回）', 'err');
    return false;
  }
  if (
    leavingShared.some(
      ({ entry }) => entry?.hub?.server_url && entry.hub.server_url !== hubStore.state.server_url,
    )
  ) {
    toast('部分条目关联了其他共享服务器，请切换到对应账号后再移出', 'err');
    return false;
  }
  const locked = leavingShared.filter(({ entry }) => entry?.hub?.review_state === 'locked');
  if (!isAdmin() && locked.length) {
    const names = locked
      .slice(0, 2)
      .map(({ entry }) => entry?.invoice_no || entry?.seller || '未命名条目')
      .join('、');
    toast(`有 ${locked.length} 条已审核锁定（${names}），不能移出共享批次；请先联系管理员恢复待审核`, 'err');
    return false;
  }

  const hasLockedAdmin = isAdmin() && leavingShared.some(({ entry }) => entry?.hub?.review_state === 'locked');
  const batches = (State.batches || []) as TidocBatch[];
  const targetBatch = batches.find((batch) => batch.id === nextBatchId);
  const targetShared = !!(targetBatch && batchInfo(targetBatch));
  const actionLabel = options.actionLabel || (targetBatch ? `移到「${targetBatch.name}」` : '移出当前批次');
  const confirmLabel = options.confirmLabel || (nextBatchId ? '撤回并移动' : '撤回并移出');
  const leavingEntries = leavingShared.map(({ entry }) => entry!).filter(Boolean);

  return await new Promise<boolean>((resolve) => {
    let settled = false;
    let busy = false;
    const withdrawnIds = new Set<string>();
    const dialogState = reactive({ statusText: '' });
    const done = (val: boolean) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    let m: ModalHandle;
    const cancelBtn = mkBtn('取消', 'ghost', () => {
      if (busy) return;
      m.close();
      done(false);
    });
    const confirmBtn = mkBtn(confirmLabel, 'primary', async () => {
      if (busy) return;
      busy = true;
      cancelBtn.disabled = true;
      confirmBtn.disabled = true;
      confirmBtn.textContent = '撤回中…';
      try {
        for (const [index, entry] of leavingEntries.entries()) {
          if (withdrawnIds.has(entry.id)) continue;
          dialogState.statusText = `正在从共享区撤回第 ${index + 1} / ${leavingEntries.length} 条…`;
          await Api.hubWithdrawEntry(entry.id);
          withdrawnIds.add(entry.id);
        }
        await refreshState();
        done(true);
        m.close();
      } catch (e) {
        try {
          await refreshState();
          await refreshEntries();
        } catch {
          // ignore
        }
        busy = false;
        cancelBtn.disabled = false;
        confirmBtn.disabled = false;
        confirmBtn.textContent = withdrawnIds.size ? '继续撤回并移动' : confirmLabel;
        dialogState.statusText = `已撤回 ${withdrawnIds.size}/${leavingEntries.length} 条，本地条目尚未移动。${(e as ApiError)?.message || '撤回失败'}；可重试继续。`;
        toast(dialogState.statusText, 'err');
      }
    });
    ({ modalHandle: m } = mountVueModal(
      HubWithdrawLeaveModal,
      {
        leavingEntries,
        actionLabel,
        targetIsShared: targetShared,
        hasLockedAdmin,
        dialogState,
      },
      {
        title: '移出共享批次并撤回',
        compact: true,
        guard: () => !busy,
        onClose: () => done(false),
        footer: [cancelBtn, confirmBtn],
      },
    ));
  });
}

async function quickReviewEntry(
  entry: TidocEntry,
  targetState: 'locked' | 'submitted',
  { button = null, onDone, beforeSubmit }: ActionOptions = {},
): Promise<boolean> {
  if (!isAdmin()) {
    toast('仅管理员可以修改审核状态', 'err');
    return false;
  }
  const hub = entry?.hub;
  if (!matchesCurrentHub(hub) || !hub) {
    toast('该条目尚未关联当前共享区', 'err');
    return false;
  }
  if (hub.review_state === 'withdrawn') {
    toast('已撤回条目不支持直接修改审核状态', 'err');
    return false;
  }
  if (targetState === 'locked' && hub.review_state === 'locked') return false;
  if (targetState === 'submitted' && hub.review_state !== 'locked') return false;
  if (hubRuntime.quickReviewInFlight.has(entry.id)) return false;

  const startEpoch = hubRuntime.sessionEpoch;
  hubRuntime.quickReviewInFlight.add(entry.id);
  const origText = button ? button.textContent : '';
  const origDisabled = button ? !!button.disabled : false;
  if (button) {
    setButtonBusy(button, true, targetState === 'locked' ? '通过中…' : '恢复中…');
  }
  try {
    if (typeof beforeSubmit === 'function') {
      const ok = await beforeSubmit();
      if (ok === false) return false;
    }
    if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected || !isAdmin()) return false;
    const submissionId = nextSubmissionId();
    const res = await Api.hubReviewEntry(entry.id, targetState, '', true, submissionId);
    if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) return false;
    await refreshState();
    if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) return false;
    if (onDone) await onDone(res);
    else await refreshEntries();
    toast(targetState === 'locked' ? '已审核通过并锁定' : '已恢复待审核', 'ok');
    return true;
  } catch (e) {
    if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) return false;
    const err = e as ApiError;
    if (err.code === 'review_unconfirmed') {
      toast(err.message || '审核提交结果未确认，请打开「审核状态」核对或重试', 'err');
    } else {
      toast(err.message || '审核操作失败', 'err');
    }
    return false;
  } finally {
    hubRuntime.quickReviewInFlight.delete(entry.id);
    if (button && (!('isConnected' in button) || button.isConnected)) {
      const tidocUi = (window as unknown as { TidocUI?: { setBusy?: unknown } }).TidocUI;
      if (tidocUi?.setBusy) {
        setButtonBusy(button, false);
      } else {
        setButtonBusy(button, false);
        button.textContent = origText;
      }
      button.disabled = origDisabled;
    }
  }
}

function quickApproveEntry(entry: TidocEntry, opts: ActionOptions = {}): Promise<boolean> {
  return quickReviewEntry(entry, 'locked', opts);
}

function quickRevertReview(entry: TidocEntry, opts: ActionOptions = {}): Promise<boolean> {
  return quickReviewEntry(entry, 'submitted', opts);
}

async function openReturnDialog(entry: TidocEntry, { onDone }: { onDone?: OnDoneCallback } = {}): Promise<void> {
  if (!isAdmin()) {
    toast('仅管理员可以修改审核状态', 'err');
    return;
  }
  const hub = entry?.hub;
  if (!matchesCurrentHub(hub) || !hub) {
    toast('该条目尚未关联当前共享区', 'err');
    return;
  }
  if (hub.review_state === 'withdrawn') {
    toast('已撤回条目不能退回修改', 'err');
    return;
  }
  if (hub.review_state === 'locked') {
    toast('已审核条目请先恢复待审核后再退回', 'err');
    return;
  }

  const openCheckTexts = (entry.check_lines || [])
    .filter((line) => !line.reviewed && line.text)
    .map((line) => line.text || '');

  let submissionId = '';
  const dialogState = reactive({ busy: false, statusMsg: '' });
  let m: ModalHandle;
  let vmRef: {
    getValues: () => { reviewNote: string; pushLocal: boolean };
    focusNote: () => void;
  } | null = null;

  const resetSubmission = () => {
    submissionId = '';
    dialogState.statusMsg = '';
    if (!dialogState.busy && saveBtn) saveBtn.textContent = '确认退回修改';
  };

  const saveBtn = mkBtn('确认退回修改', 'primary', async () => {
    if (dialogState.busy || !vmRef) return;
    const { reviewNote, pushLocal } = vmRef.getValues();
    if (!reviewNote) {
      dialogState.statusMsg = '请填写退回原因后再提交。';
      toast('请填写退回原因', 'err');
      vmRef.focusNote();
      return;
    }
    const startEpoch = hubRuntime.sessionEpoch;
    if (!submissionId) submissionId = nextSubmissionId();
    dialogState.busy = true;
    setButtonBusy(saveBtn, true, '提交中…');
    let retryMode = false;
    try {
      const res = await Api.hubReviewEntry(entry.id, 'needs_fix', reviewNote, pushLocal, submissionId);
      m.close();
      if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) return;
      await refreshState();
      if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) return;
      if (onDone) await onDone(res);
      else await refreshEntries();
      toast(res.message || '已退回修改', 'ok');
    } catch (e) {
      if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) {
        m.close();
        return;
      }
      const err = e as ApiError;
      if (err.code === 'review_unconfirmed') {
        retryMode = true;
        dialogState.statusMsg = err.message || '审核提交结果未确认，请点击「重试确认」核对结果。';
      } else {
        submissionId = '';
      }
      toast(err.message, 'err');
    } finally {
      dialogState.busy = false;
      const alive = m.mask ? m.mask.isConnected : !m.closed;
      if (alive) {
        setButtonBusy(saveBtn, false);
        if (retryMode) saveBtn.textContent = '重试确认';
      }
    }
  });

  ({ modalHandle: m, vm: vmRef } = mountVueModal<{
    getValues: () => { reviewNote: string; pushLocal: boolean };
    focusNote: () => void;
  }>(
    HubReturnDialogModal,
    {
      entry,
      openCheckTexts,
      dialogState,
      onResetSubmission: resetSubmission,
    },
    {
      title: '退回修改',
      compact: true,
      guard: () => !dialogState.busy,
      footer: [mkBtn('取消', 'ghost', () => { if (!dialogState.busy) m.close(); }), saveBtn],
    },
  ));
  vmRef?.focusNote();
}

async function openReviewDialog(
  entry: TidocEntry,
  { onDone, initialState = '' }: { onDone?: OnDoneCallback; initialState?: string } = {},
): Promise<void> {
  if (!isAdmin()) {
    toast('仅管理员可以修改审核状态', 'err');
    return;
  }
  const hub = entry?.hub;
  if (!hub || !hub.remote_entry_id) {
    toast('该条目尚未关联共享区', 'err');
    return;
  }

  const openCheckTexts = (entry.check_lines || [])
    .filter((line) => !line.reviewed && line.text)
    .map((line) => line.text || '');

  const selectedState: 'needs_fix' | 'submitted' | 'locked' =
    initialState === 'needs_fix' || initialState === 'submitted' || initialState === 'locked'
      ? initialState
      : (hub.review_state === 'locked' ? 'locked' : (hub.review_state === 'updated' ? 'submitted' : 'needs_fix'));

  let submissionId = '';
  const dialogState = reactive({ busy: false, statusMsg: '' });
  let m: ModalHandle;
  let vmRef: {
    getValues: () => { reviewState: 'needs_fix' | 'submitted' | 'locked'; reviewNote: string; pushLocal: boolean };
    focusNote: () => void;
  } | null = null;

  const resetSubmission = () => {
    submissionId = '';
    dialogState.statusMsg = '';
    if (!dialogState.busy && saveBtn) saveBtn.textContent = '提交审核状态';
  };

  const saveBtn = mkBtn('提交审核状态', 'primary', async () => {
    if (dialogState.busy || !vmRef) return;
    const { reviewState, reviewNote, pushLocal } = vmRef.getValues();
    if (reviewState === 'needs_fix' && !reviewNote) {
      dialogState.statusMsg = '退回修改时请填写退回原因。';
      toast('请填写退回原因', 'err');
      vmRef.focusNote();
      return;
    }
    const startEpoch = hubRuntime.sessionEpoch;
    if (!submissionId) submissionId = nextSubmissionId();
    dialogState.busy = true;
    setButtonBusy(saveBtn, true, '提交中…');
    let retryMode = false;
    try {
      const res = await Api.hubReviewEntry(entry.id, reviewState, reviewNote, pushLocal, submissionId);
      m.close();
      if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) return;
      await refreshState();
      if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) return;
      if (onDone) await onDone(res);
      else await refreshEntries();
      toast(res.message || '已更新审核状态', 'ok');
    } catch (e) {
      if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) {
        m.close();
        return;
      }
      const err = e as ApiError;
      if (err.code === 'review_unconfirmed') {
        retryMode = true;
        dialogState.statusMsg = err.message || '审核提交结果未确认，请点击「重试确认」核对结果。';
      } else {
        submissionId = '';
      }
      toast(err.message, 'err');
    } finally {
      dialogState.busy = false;
      const alive = m.mask ? m.mask.isConnected : !m.closed;
      if (alive) {
        setButtonBusy(saveBtn, false);
        if (retryMode) saveBtn.textContent = '重试确认';
      }
    }
  });

  ({ modalHandle: m, vm: vmRef } = mountVueModal<{
    getValues: () => { reviewState: 'needs_fix' | 'submitted' | 'locked'; reviewNote: string; pushLocal: boolean };
    focusNote: () => void;
  }>(
    HubReviewDialogModal,
    {
      entry,
      initialSelectedState: selectedState,
      openCheckTexts,
      dialogState,
      onResetSubmission: resetSubmission,
    },
    {
      title: '共享区审核状态',
      guard: () => !dialogState.busy,
      footer: [mkBtn('取消', 'ghost', () => { if (!dialogState.busy) m.close(); }), saveBtn],
    },
  ));
}

async function openBatchReviewDialog(
  entryIds: string[],
  { initialAction = 'locked' }: { initialAction?: string } = {},
): Promise<void> {
  if (!isAdmin()) {
    toast('仅管理员可以批量审核', 'err');
    return;
  }
  const ids = [...new Set((entryIds || []).filter(Boolean))];
  if (!ids.length) {
    toast('请先选择要审核的条目', 'err');
    return;
  }

  const visibleEntries = (State.entries || []) as TidocEntry[];
  const visibleMap = new Map(visibleEntries.map((item) => [item.id, item]));
  const hiddenIds = ids.filter((id) => !visibleMap.has(id));
  const resolved = new Map<string, TidocEntry>();
  ids.forEach((id) => {
    const found = visibleMap.get(id);
    if (found) resolved.set(id, found);
  });
  if (hiddenIds.length && typeof Api.getEntry === 'function') {
    const progress = taskProgress('正在读取所选条目状态…');
    try {
      await Promise.all(
        hiddenIds.map(async (id) => {
          try {
            const entry = await Api.getEntry(id);
            if (entry) resolved.set(id, entry);
          } catch {
            // ignore
          }
        }),
      );
    } finally {
      progress.close();
    }
  }

  const startAction: BatchReviewAction =
    initialAction === 'locked' || initialAction === 'needs_fix' || initialAction === 'submitted'
      ? initialAction
      : 'locked';

  const summarizeAction = (act: BatchReviewAction): BatchReviewPlan => {
    const meta = BATCH_REVIEW_ACTION_META[act];
    const targets: TidocEntry[] = [];
    const skips = { reimbursed: 0, alreadyLocked: 0, notLocked: 0, withdrawn: 0, unlinked: 0, missing: 0 };
    ids.forEach((id) => {
      const entry = resolved.get(id);
      if (!entry) {
        skips.missing++;
        return;
      }
      if (typeof isEntryReimbursed === 'function' && isEntryReimbursed(entry)) {
        skips.reimbursed++;
        return;
      }
      const hub = entry.hub;
      if (!matchesCurrentHub(hub) || !hub) {
        skips.unlinked++;
        return;
      }
      const st = hub.review_state || '';
      if (meta.eligible(st)) {
        targets.push(entry);
      } else if (st === 'withdrawn') {
        skips.withdrawn++;
      } else if (st === 'locked') {
        skips.alreadyLocked++;
      } else {
        skips.notLocked++;
      }
    });
    const skipParts: string[] = [];
    if (skips.reimbursed) skipParts.push(`已报销 ${skips.reimbursed} 条`);
    if (skips.alreadyLocked) skipParts.push(`已审核 ${skips.alreadyLocked} 条`);
    if (skips.notLocked) skipParts.push(`未锁定 ${skips.notLocked} 条`);
    if (skips.withdrawn) skipParts.push(`已撤回 ${skips.withdrawn} 条（需重新上传）`);
    if (skips.unlinked) skipParts.push(`未关联当前共享区 ${skips.unlinked} 条`);
    if (skips.missing) skipParts.push(`已删除 ${skips.missing} 条`);
    return { targets, skipParts };
  };

  let busy = false;
  let started = false;
  let stopRequested = false;
  let accountChanged = false;
  const outcomes = new Map<string, BatchReviewOutcome>();
  const submissionIds = new Map<string, string>();
  const entryLabel = (entry: TidocEntry) =>
    [entry.seller, entry.invoice_no].filter(Boolean).join(' · ') || entry.title || entry.id;

  let m: ModalHandle;
  let vmRef: {
    setStarted: (val: boolean) => void;
    setModeLocked: (val: boolean) => void;
    setStatusText: (text: string) => void;
    setResultView: (view: { stopped: boolean; summary: string; issues: BatchReviewIssueRow[] } | null) => void;
    getAction: () => BatchReviewAction;
    getReturnNote: () => string;
    focusNote: () => void;
  } | null = null;

  const cancelBtn = mkBtn('取消', 'ghost', () => {
    if (!busy) {
      m.close();
      return;
    }
    stopRequested = true;
    cancelBtn.disabled = true;
    vmRef?.setStatusText('正在完成已发出的请求，随后停止…');
  });

  const submitBtn = mkBtn('通过 0 条', 'primary', async () => {
    if (busy || accountChanged || !vmRef) return;
    const action = vmRef.getAction();
    const plan = summarizeAction(action);
    const meta = BATCH_REVIEW_ACTION_META[action];
    const reviewNote = action === 'needs_fix' ? vmRef.getReturnNote() : '';
    if (action === 'needs_fix' && !reviewNote) {
      vmRef.setStatusText('请填写统一退回原因后再提交。');
      toast('请填写退回原因', 'err');
      vmRef.focusNote();
      return;
    }
    const pending = plan.targets.filter((entry) => {
      const cur = outcomes.get(entry.id);
      return !cur || cur.status !== 'ok';
    });
    if (!pending.length) return;

    const startEpoch = hubRuntime.sessionEpoch;
    started = true;
    busy = true;
    stopRequested = false;
    vmRef.setStarted(true);
    vmRef.setModeLocked(true);
    const closeBtn = m?.mask?.querySelector('.modal-close') as HTMLButtonElement | null;
    if (closeBtn) closeBtn.disabled = true;
    submitBtn.disabled = true;
    submitBtn.textContent = `${meta.verb}中…`;
    cancelBtn.textContent = '停止';
    cancelBtn.disabled = false;
    vmRef.setResultView(null);

    let attemptedThisRound = 0;
    const updateProgress = () => {
      if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) return;
      let okCount = 0;
      let failCount = 0;
      for (const item of outcomes.values()) {
        if (item.status === 'ok') okCount++;
        else failCount++;
      }
      vmRef?.setStatusText(
        `已处理 ${okCount + failCount} / ${plan.targets.length} 条 · 成功 ${okCount} 条${failCount ? `，失败/未确认 ${failCount} 条` : ''}`,
      );
    };
    updateProgress();

    let cursor = 0;
    const workerCount = Math.min(3, pending.length);
    const runWorker = async () => {
      while (true) {
        if (stopRequested || accountChanged) return;
        if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected || !isAdmin()) {
          accountChanged = true;
          return;
        }
        const idx = cursor++;
        if (idx >= pending.length) return;
        const entry = pending[idx];
        let subId = submissionIds.get(entry.id);
        if (!subId) {
          subId = nextSubmissionId();
          submissionIds.set(entry.id, subId);
        }
        attemptedThisRound++;
        try {
          await Api.hubReviewEntry(entry.id, action, reviewNote, true, subId);
          if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) {
            accountChanged = true;
            return;
          }
          outcomes.set(entry.id, { status: 'ok' });
        } catch (e) {
          if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) {
            accountChanged = true;
            return;
          }
          const err = e as ApiError;
          if (err.code === 'review_unconfirmed') {
            // 保留同一 submissionId，供用户手动点击重试确认，绝不盲目自动重试。
            outcomes.set(entry.id, { status: 'unconfirmed', error: err.message || '审核提交结果未确认，请重试确认' });
          } else {
            submissionIds.delete(entry.id);
            const isConflict = err.status === 409 || err.code === 'conflict' || /冲突/.test(err.message || '');
            outcomes.set(entry.id, {
              status: isConflict ? 'conflict' : 'failed',
              error: err.message || '提交失败',
            });
          }
        }
        updateProgress();
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

    if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) {
      accountChanged = true;
    }

    if (accountChanged) {
      busy = false;
      vmRef.setStatusText('共享区账号或连接已变更，已停止后续提交。');
      submitBtn.classList.add('hidden');
      cancelBtn.textContent = '关闭';
      cancelBtn.disabled = false;
      if (closeBtn) closeBtn.disabled = false;
      return;
    }

    let okCount = 0;
    let unconfirmedCount = 0;
    let conflictCount = 0;
    let failedCount = 0;
    for (const item of outcomes.values()) {
      if (item.status === 'ok') okCount++;
      else if (item.status === 'unconfirmed') unconfirmedCount++;
      else if (item.status === 'conflict') conflictCount++;
      else failedCount++;
    }
    const remaining = plan.targets.length - okCount;

    if (attemptedThisRound > 0) {
      try {
        await refreshState();
        if (startEpoch === hubRuntime.sessionEpoch && hubStore.state.connected) await refreshEntries();
      } catch (e) {
        toast((e as ApiError).message, 'err');
      }
    }

    if (startEpoch !== hubRuntime.sessionEpoch || !hubStore.state.connected) {
      accountChanged = true;
      busy = false;
      vmRef.setStatusText('共享区账号或连接已变更，已停止后续提交。');
      submitBtn.classList.add('hidden');
      cancelBtn.textContent = '关闭';
      cancelBtn.disabled = false;
      if (closeBtn) closeBtn.disabled = false;
      return;
    }

    busy = false;
    if (remaining === 0) {
      m.close();
      toast(`${meta.doneLabel} ${okCount} 条`, 'ok');
      return;
    }

    const summaryParts = [
      okCount ? `成功 ${okCount} 条` : '',
      unconfirmedCount ? `未确认 ${unconfirmedCount} 条` : '',
      conflictCount ? `冲突 ${conflictCount} 条` : '',
      failedCount ? `失败 ${failedCount} 条` : '',
      plan.targets.length - outcomes.size ? `未处理 ${plan.targets.length - outcomes.size} 条` : '',
    ].filter(Boolean).join('，');
    const issues: BatchReviewIssueRow[] = plan.targets
      .map((entry) => {
        const item = outcomes.get(entry.id);
        if (item?.status === 'ok') return null;
        const tag = !item
          ? '未处理'
          : (item.status === 'unconfirmed' ? '未确认' : (item.status === 'conflict' ? '版本冲突' : '失败'));
        const detail = item?.error || '已停止，未发送';
        return { id: entry.id, label: entryLabel(entry), tag, detail };
      })
      .filter((row): row is BatchReviewIssueRow => row !== null);

    vmRef.setStatusText('');
    vmRef.setResultView({
      stopped: stopRequested,
      summary: summaryParts,
      issues,
    });
    submitBtn.classList.remove('hidden');
    submitBtn.disabled = false;
    submitBtn.textContent = (plan.targets.length - outcomes.size)
      ? `继续${meta.verb}（${remaining} 条）`
      : `重试失败/未确认（${remaining} 条）`;
    cancelBtn.textContent = '关闭';
    cancelBtn.disabled = false;
    if (closeBtn) closeBtn.disabled = false;
  });

  const syncFooterForPlan = (act: BatchReviewAction, plan: BatchReviewPlan) => {
    const meta = BATCH_REVIEW_ACTION_META[act];
    if (!started) {
      submitBtn.textContent = `${meta.verb} ${plan.targets.length} 条`;
      submitBtn.disabled = !plan.targets.length;
      submitBtn.classList.remove('hidden');
    }
  };

  syncFooterForPlan(startAction, summarizeAction(startAction));

  ({ modalHandle: m, vm: vmRef } = mountVueModal<{
    setStarted: (val: boolean) => void;
    setModeLocked: (val: boolean) => void;
    setStatusText: (text: string) => void;
    setResultView: (view: { stopped: boolean; summary: string; issues: BatchReviewIssueRow[] } | null) => void;
    getAction: () => BatchReviewAction;
    getReturnNote: () => string;
    focusNote: () => void;
  }>(
    HubBatchReviewModal,
    {
      totalSelected: ids.length,
      hiddenCount: hiddenIds.length,
      initialAction: startAction,
      summarizeAction,
      onActionChanged: syncFooterForPlan,
    },
    {
      title: '批量审核',
      compact: true,
      guard: () => !busy,
      footer: [cancelBtn, submitBtn],
    },
  ));
}

async function withdrawEntryFlow(entry: TidocEntry, { onDone }: { onDone?: OnDoneCallback } = {}): Promise<void> {
  const hub = entry?.hub;
  if (!hub || !hub.remote_entry_id) {
    toast('该条目尚未关联共享区', 'err');
    return;
  }
  if (!confirm('确定要从共享区撤回该条目吗？撤回后本机数据不会删除，该发票可重新提交。')) return;
  try {
    const res = await Api.hubWithdrawEntry(entry.id);
    await refreshState();
    if (onDone) await onDone(res);
    else await refreshEntries();
    toast(res.message || '已撤回', 'ok');
  } catch (e) {
    const err = e as ApiError;
    if (['revision_conflict', 'entry_locked'].includes(err.code || '')) {
      try {
        await refreshState();
        await refreshEntries();
      } catch {
        // ignore
      }
    }
    toast(err.message, 'err');
  }
}

async function exportMemberAccounts(): Promise<void> {
  try {
    const result = await Api.hubExportMemberAccounts();
    let dialog: ModalHandle;
    ({ modalHandle: dialog } = mountVueModal(
      HubExportAccountsModal,
      {
        count: Number(result.count),
        missingCodes: Number(result.missing_codes || 0),
      },
      {
        title: '账号表格已导出',
        footer: [
          mkBtn('关闭', 'ghost', () => dialog.close()),
          mkBtn('打开表格', 'primary', () => void Api.openPath(result.path)),
        ],
      },
    ));
  } catch (e) {
    toast((e as ApiError).message, 'err');
  }
}

async function openMemberSetup(onDone?: () => void): Promise<void> {
  const progress = taskProgress('正在核对本机报账人和共享账号…');
  try {
    const preview = await Api.hubInitializeMembers(false);
    progress.close();
    const rows = preview.profiles || [];
    if (!rows.length) {
      toast('请先在本机创建报账人', 'err');
      return;
    }
    let dialog: ModalHandle;
    let busy = false;
    let vmRef: { getChoices: () => Record<string, string> } | null = null;
    const save = mkBtn('确认分配账号与条目', 'primary', async () => {
      if (!vmRef) return;
      const choices = vmRef.getChoices();
      if (Object.values(choices).some((value) => !value)) {
        toast('请先处理同名账号或关联冲突', 'err');
        return;
      }
      if (busy) return;
      busy = true;
      save.disabled = true;
      save.textContent = '正在分配…';
      try {
        const result = await Api.hubInitializeMembers(true, choices);
        dialog.close();
        if (typeof loadProfiles === 'function') await loadProfiles();
        await refreshEntries();
        onDone?.();
        let done: ModalHandle;
        ({ modalHandle: done } = mountVueModal(
          HubMemberSetupDoneModal,
          { assignedCount: Number(result.assigned_count || 0) },
          {
            title: '报账人账号已分配',
            footer: [
              mkBtn('关闭', 'ghost', () => done.close()),
              mkBtn('导出账号表格', 'primary', () => void exportMemberAccounts()),
            ],
          },
        ));
      } catch (e) {
        toast((e as ApiError).message, 'err');
      } finally {
        busy = false;
        save.disabled = false;
        save.textContent = '确认分配账号与条目';
      }
    });
    ({ modalHandle: dialog, vm: vmRef } = mountVueModal<{ getChoices: () => Record<string, string> }>(
      HubMemberSetupModal,
      { rows },
      {
        title: '初始化报账人账号',
        wide: true,
        guard: () => !busy,
        footer: [mkBtn('取消', 'ghost', () => dialog.close()), save],
      },
    ));
  } catch (e) {
    progress.close();
    toast((e as ApiError).message, 'err');
  }
}

async function openRosterSync(onDone?: () => void): Promise<void> {
  if (typeof Api.hubPreviewRosterSync !== 'function') return;
  const progress = taskProgress('正在读取团队成员名册…');
  try {
    const preview = await Api.hubPreviewRosterSync();
    progress.close();
    const rows = preview.rows || [];
    const staleProfiles = preview.stale_profiles || [];
    if (!rows.length && !staleProfiles.length) {
      toast('团队服务器暂无可同步的成员账号', 'ok');
      return;
    }
    const localProfiles = preview.local_profiles || [];
    let dialog: ModalHandle;
    let busy = false;
    let vmRef: { getChoices: () => Record<string, string> } | null = null;
    const applyBtn = mkBtn('确认同步到本机', 'primary', async () => {
      if (!vmRef) return;
      const choices = vmRef.getChoices();
      if (Object.values(choices).some((v) => !v)) {
        toast('请先处理同名成员或关联冲突', 'err');
        return;
      }
      const boundPids = Object.values(choices).filter((v) => v.startsWith('bind:'));
      if (new Set(boundPids).size !== boundPids.length) {
        toast('不能将两位团队成员关联到同一个本机报账人', 'err');
        return;
      }
      if (busy) return;
      busy = true;
      setButtonBusy(applyBtn, true, '同步中…');
      try {
        const res = await Api.hubApplyRosterSync(choices, preview.preview_id);
        dialog.close();
        if (typeof loadProfiles === 'function') await loadProfiles();
        await refreshEntries();
        onDone?.();
        const summary = [
          res.created ? `新建 ${res.created} 位` : '',
          res.updated ? `更新 ${res.updated} 位` : '',
          res.bound ? `关联 ${res.bound} 位` : '',
          res.unbound ? `解绑 ${res.unbound} 位` : '',
        ].filter(Boolean).join('，');
        toast(summary ? `已同步团队成员：${summary}` : '团队成员已是最新', 'ok');
      } catch (e) {
        toast((e as ApiError).message, 'err');
      } finally {
        busy = false;
        if (dialog.mask?.isConnected) setButtonBusy(applyBtn, false);
      }
    });
    ({ modalHandle: dialog, vm: vmRef } = mountVueModal<{ getChoices: () => Record<string, string> }>(
      HubRosterSyncModal,
      { rows, staleProfiles, localProfiles },
      {
        title: '同步团队成员到本机报账人',
        wide: true,
        guard: () => !busy,
        footer: [mkBtn('取消', 'ghost', () => { if (!busy) dialog.close(); }), applyBtn],
      },
    ));
  } catch (e) {
    progress.close();
    toast((e as ApiError).message, 'err');
  }
}

function openEditUserDialog(
  user: HubUser,
  onDone?: (res?: { isSelf?: boolean; user?: HubUser }) => void | Promise<void>,
): void {
  const isSelf = user.id === hubStore.state.user_id;
  let busy = false;
  let d: ModalHandle;
  let vmRef: { getValues: () => { name: string; reviewer: string; role: string } } | null = null;
  const saveBtn = mkBtn('保存成员信息', 'primary', async () => {
    if (busy || !vmRef) return;
    const { name: nextName, reviewer: nextReviewer, role: nextRole } = vmRef.getValues();
    if (!nextName) {
      toast('姓名不能为空', 'err');
      return;
    }
    busy = true;
    setButtonBusy(saveBtn, true, '保存中…');
    try {
      const res = await Api.hubUpdateUser(user.id, {
        name: nextName,
        reviewer: nextReviewer,
        role: isSelf ? undefined : nextRole,
      });
      d.close();
      if (res.hub) hubStore.state = { ...hubStore.state, ...res.hub };
      if (isSelf) await refreshState();
      await onDone?.({ isSelf, user: res.user });
      if (res.credentials_revoked) {
        toast(`已更新「${nextName}」角色并撤销原登录码与会话，请重新生成登录码`, 'ok');
      } else {
        toast(`已保存「${nextName}」`, 'ok');
      }
    } catch (e) {
      toast((e as ApiError).message, 'err');
    } finally {
      busy = false;
      if (d.mask?.isConnected) setButtonBusy(saveBtn, false);
    }
  });
  ({ modalHandle: d, vm: vmRef } = mountVueModal<{
    getValues: () => { name: string; reviewer: string; role: string };
  }>(
    HubEditUserModal,
    { user, currentUserId: hubStore.state.user_id },
    {
      title: `编辑成员 · ${user.name}`,
      compact: true,
      guard: () => !busy,
      footer: [mkBtn('取消', 'ghost', () => { if (!busy) d.close(); }), saveBtn],
    },
  ));
}

function openDeleteUserDialog(
  user: HubUser,
  {
    supportsDelete = true,
    onDone,
  }: { supportsDelete?: boolean; onDone?: (res: { deleted?: boolean; disabled?: boolean; userId: string }) => void | Promise<void> } = {},
): void {
  if (!user || user.id === hubStore.state.user_id) {
    toast('不能删除当前正在使用的管理员账号', 'err');
    return;
  }
  const reqEpoch = hubRuntime.sessionEpoch;
  const reqIdentity = hubRuntime.syncIdentity;
  const dialogState = reactive({ errorMessage: '' });
  let busy = false;
  let d: ModalHandle;
  const cancelBtn = mkBtn('取消', 'ghost', () => {
    if (!busy) d.close();
  });
  let disableInsteadBtn: HTMLButtonElement | null = null;
  const delBtn = mkBtn('确认彻底删除', 'danger', async () => {
    if (busy) return;
    if (reqEpoch !== hubRuntime.sessionEpoch || reqIdentity !== hubRuntime.syncIdentity) {
      d.close();
      toast('共享区账号已切换，已取消删除操作', 'err');
      return;
    }
    busy = true;
    cancelBtn.disabled = true;
    if (disableInsteadBtn) disableInsteadBtn.disabled = true;
    dialogState.errorMessage = '';
    setButtonBusy(delBtn, true, '删除中…');
    try {
      await Api.hubDeleteUser(user.id);
      d.close();
      if (reqEpoch === hubRuntime.sessionEpoch && reqIdentity === hubRuntime.syncIdentity) {
        toast(`已彻底删除「${user.name}」`, 'ok');
        await onDone?.({ deleted: true, userId: user.id });
      }
    } catch (e) {
      const msg = (e as ApiError)?.message || '删除失败';
      dialogState.errorMessage = msg;
      if (disableInsteadBtn && !user.disabled && /停用|历史|旧|升级/.test(msg)) {
        disableInsteadBtn.classList.remove('hidden');
      }
    } finally {
      busy = false;
      if (d.mask?.isConnected) {
        cancelBtn.disabled = false;
        if (disableInsteadBtn) disableInsteadBtn.disabled = false;
        setButtonBusy(delBtn, false);
      }
    }
  });
  if (!supportsDelete) delBtn.disabled = true;

  const footer: HTMLButtonElement[] = [cancelBtn];
  if (!user.disabled) {
    const btn: HTMLButtonElement = mkBtn('改用停用', 'primary', async () => {
      if (busy) return;
      if (reqEpoch !== hubRuntime.sessionEpoch || reqIdentity !== hubRuntime.syncIdentity) {
        d.close();
        toast('共享区账号已切换，已取消停用操作', 'err');
        return;
      }
      busy = true;
      cancelBtn.disabled = true;
      delBtn.disabled = true;
      setButtonBusy(btn, true, '停用中…');
      try {
        await Api.hubUpdateUser(user.id, { disabled: true });
        d.close();
        if (reqEpoch === hubRuntime.sessionEpoch && reqIdentity === hubRuntime.syncIdentity) {
          toast(`已停用「${user.name}」，历史记录已保留`, 'ok');
          await onDone?.({ disabled: true, userId: user.id });
        }
      } catch (e) {
        dialogState.errorMessage = (e as ApiError)?.message || '停用失败';
      } finally {
        busy = false;
        if (d.mask?.isConnected) {
          cancelBtn.disabled = false;
          if (supportsDelete) delBtn.disabled = false;
          setButtonBusy(btn, false);
        }
      }
    });
    if (supportsDelete) btn.classList.add('hidden');
    footer.push(btn);
    disableInsteadBtn = btn;
  }
  footer.push(delBtn);

  ({ modalHandle: d } = mountVueModal(
    HubDeleteUserModal,
    {
      user,
      supportsDelete,
      dialogState,
    },
    {
      title: `删除成员账号 · ${user.name}`,
      compact: true,
      guard: () => !busy,
      footer,
    },
  ));
  cancelBtn.focus?.();
}

async function openSettings(): Promise<void> {
  await refreshState();
  const profiles = (State.profiles || []) as Array<{ name?: string; reviewer?: string; is_default?: boolean }>;
  const defaultProfile = profiles.find((p) => p.is_default) || profiles[0] || {};
  let m: ModalHandle;
  let vmRef: { refreshAdminIfMounted: () => Promise<void> } | null = null;

  ({ modalHandle: m, vm: vmRef } = mountVueModal<{ refreshAdminIfMounted: () => Promise<void> }>(
    HubSettingsModal,
    {
      defaultProfileName: defaultProfile.name || '',
      defaultProfileReviewer: defaultProfile.reviewer || '',
      onRefreshState: refreshState,
      onApplyVisibility: applyVisibility,
      onScheduleSync: scheduleSync,
      onOpenMemberSetup: openMemberSetup,
      onOpenRosterSync: openRosterSync,
      onExportMemberAccounts: exportMemberAccounts,
      onOpenEditUser: openEditUserDialog,
      onOpenDeleteUser: openDeleteUserDialog,
    },
    {
      title: '协同共享区',
      key: 'hub-settings',
      wide: true,
      footer: [mkBtn('关闭', 'ghost', () => m.close())],
    },
  ));

  if (hubStore.state.connected && typeof Api.hubRefreshMe === 'function') {
    const reqEpoch = hubRuntime.sessionEpoch;
    const reqIdentity = hubRuntime.syncIdentity;
    Api.hubRefreshMe()
      .then(async (res) => {
        const modalOpen = m.mask ? m.mask.isConnected : !m.closed;
        if (
          reqEpoch !== hubRuntime.sessionEpoch
          || reqIdentity !== hubRuntime.syncIdentity
          || !modalOpen
          || !hubStore.state.connected
        ) {
          return;
        }
        const prevRole = hubStore.state.role;
        const prevName = hubStore.state.name;
        if (res?.hub) hubStore.state = { ...hubStore.state, ...res.hub };
        if (
          res?.role_changed
          || res?.name_changed
          || hubStore.state.role !== prevRole
          || hubStore.state.name !== prevName
        ) {
          applyVisibility();
          renderBatchBar();
          await vmRef?.refreshAdminIfMounted();
        }
      })
      .catch(() => {});
  }
}

export const HubUI = {
  isConnected,
  batchInfo,
  canSyncBatch,
  validateBatchDestination,
  batchIndicatorHtml,
  renderBatchBar,
  syncFromBatches,
  openBatchSharing,
  syncBatch,
  stopBatchSync,
  openBatchReport,
  openBatchChanges,
  isAdmin,
  batchReviewAvailable,
  syncBatchReviewVisibility,
  matchesCurrentHub,
  canQuickApprove,
  canQuickReturn,
  canRevertReview,
  refreshState,
  summaryText,
  badgeHtml,
  cardNoteHtml,
  detailBannerHtml,
  detailHeaderAction,
  bindDetailBanner,
  openSettings,
  openMemberSetup,
  openRosterSync,
  openEditUserDialog,
  openDeleteUserDialog,
  openWorkspace,
  openPullPreview,
  entrySharedBatch,
  pushEntryUpdate,
  confirmAndWithdrawBeforeBatchLeave,
  quickApproveEntry,
  quickRevertReview,
  openReturnDialog,
  openReviewDialog,
  openBatchReviewDialog,
  withdrawEntryFlow,
};
