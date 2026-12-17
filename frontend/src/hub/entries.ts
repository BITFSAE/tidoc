import { reactive } from 'vue';
import { Api } from '../api';
import {
  focusBatch,
  isEntryReimbursed,
  loadBatches,
  mkBtn,
  refreshEntries,
  taskProgress,
  toast,
  uiIcon,
} from '../app';
import { batchState, entryState, profileState } from '../workspace/state';
import { openBindleImportPreview, type BindleImportOptions } from '../bindle-ui';
import HubConflictPullModal from './HubConflictPullModal.vue';
import HubSpaceEntriesModal from './HubSpaceEntriesModal.vue';
import HubWithdrawLeaveModal from './HubWithdrawLeaveModal.vue';
import HubWithdrawnAckModal from './HubWithdrawnAckModal.vue';
import HubWorkspaceModal from './HubWorkspaceModal.vue';
import {
  openReturnDialog,
  openReviewDialog,
  quickApproveEntry,
  quickRevertReview,
  canQuickApprove,
  canRevertReview,
} from './review';
import {
  activeBatchObject,
  batchInfo,
  canSyncBatch,
  captureHubSession,
  hubHandlers,
  hubRuntime,
  hubStore,
  isAdmin,
  isHubSessionCurrent,
  matchesCurrentHub,
  mountVueModal,
  runWithBusyButton,
} from './state';
import {
  applyVisibility,
  openBatchSharing,
  refreshState,
  renderBatchBar,
} from './sync';
import {
  REVIEW_LABELS,
  type ActionOptions,
  type ApiError,
  type DetailBannerOptions,
  type HubBatchLink,
  type HubSpace,
  type ModalHandle,
  type OnDoneCallback,
  type TidocBatch,
  type TidocEntry,
} from './types';

export function entrySharedBatch(entry: TidocEntry | null | undefined): {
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

export function cardBadge(entry: TidocEntry | null | undefined) {
  const hub = entry?.hub;
  if (!hub || !matchesCurrentHub(hub)) return null;
  const space = hub.space_name ? `「${hub.space_name}」` : '共享区';
  switch (hub.review_state) {
    case 'needs_fix': {
      const note = hub.review_note;
      return { kind: 'needs-fix', label: '待修改', note,
        tip: note ? `${space} 审核退回：${note}` : `${space} 审核退回修改` };
    }
    case 'updated':
      return { kind: 'updated', label: '待复核', tip: `${space} 已重新提交，等待汇总人复核` };
    case 'locked':
      return { kind: 'locked', label: '已审核', tip: `${space} 已审核通过并锁定，队员不可修改；管理员可恢复待审核` };
    case 'withdrawn':
      return { kind: 'withdrawn', label: '已撤回', tip: `${space} 已撤回` };
    default:
      return null;
  }
}

export function detailBanner(
  entry: TidocEntry | null | undefined,
  onChanged?: OnDoneCallback,
  { beforeAction }: DetailBannerOptions = {},
) {
  const hub = entry?.hub;
  if (!matchesCurrentHub(hub) || !hub || !entry) return null;
  const reimbLocked = typeof isEntryReimbursed === 'function' && isEntryReimbursed(entry);
  const label = REVIEW_LABELS[hub.review_state || ''] || hub.review_state || '已同步';
  const canApprove = !reimbLocked && canQuickApprove(entry);
  const canRevert = !reimbLocked && canRevertReview(entry);
  const canPush = !reimbLocked && hubStore.state.connected && hub.review_state !== 'withdrawn' && (hub.review_state !== 'locked' || isAdmin());
  const canReview = !reimbLocked && isAdmin() && hub.review_state !== 'withdrawn';
  const profiles = (typeof profileState !== 'undefined' ? profileState.profiles || [] : []) as Array<{ id: string; name: string }>;
  const localName = entry.profile_name || profiles.find((p) => p.id === entry.profile_id)?.name || '';
  const badgeTip = hub.review_state === 'locked'
    ? '已审核通过并锁定，队员不可修改；管理员可恢复待审核'
    : '';
  const pushTitle = hub.space_name
    ? `将本条修改与新材料直接上传到共享区「${hub.space_name}」`
    : '将本条修改与新材料直接上传到当前共享区';
  const runWithFlush = async (fn: () => unknown) => {
    if (typeof beforeAction === 'function') {
      const ok = await beforeAction();
      if (ok === false) return;
    }
    return fn();
  };
  const options = (event: MouseEvent) => ({
    button: event.currentTarget as HTMLButtonElement, onDone: onChanged, beforeSubmit: beforeAction,
  });
  return {
    state: hub.review_state || 'submitted', space: hub.space_name || '已关联',
    owner: hub.owner_name !== localName ? hub.owner_name : '', note: hub.review_note,
    label, badgeTip, pushTitle, canApprove, canRevert, canPush, canReview,
    approve: (event: MouseEvent) => quickApproveEntry(entry, options(event)),
    returnEntry: () => runWithFlush(() => openReturnDialog(entry, { onDone: onChanged })),
    revert: (event: MouseEvent) => quickRevertReview(entry, options(event)),
    push: (event: MouseEvent) => pushEntryUpdate(entry, options(event)),
    review: () => runWithFlush(() => openReviewDialog(entry, { onDone: onChanged })),
    withdraw: () => runWithFlush(() => withdrawEntryFlow(entry, { onDone: onChanged })),
  };
}

export function detailHeaderAction(entry: TidocEntry, onChanged?: OnDoneCallback): HTMLButtonElement | null {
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

export async function openPullPreview(
  space: Pick<HubSpace, 'id' | 'name'> & Partial<HubSpace>,
  { onDone, batchId = '' }: { onDone?: OnDoneCallback; batchId?: string } = {},
): Promise<void> {
  if (!profileState.currentProfileId) {
    toast('请先创建报账人', 'err');
    return;
  }
  const progress = taskProgress(`正在读取共享区「${space.name}」…`);
  try {
    const schemeId = (profileState.scheme as { id?: string } | undefined)?.id;
    const preview = await Api.hubPreviewPull(space.id, schemeId);
    progress.close();
    const withdrawn = preview.withdrawn_local || [];
    if (!preview.entries?.length && !withdrawn.length) {
      toast(`共享区「${space.name}」目前没有可拉取的条目`, 'ok');
      return;
    }
    if (!preview.entries?.length && withdrawn.length) {
      let wm: ModalHandle;
      const ackBtn = mkBtn('确认知晓并更新状态', 'primary', async () => {
        ackBtn.disabled = true;
        try {
          const r = await Api.hubApplyPull(space.id, profileState.currentProfileId, {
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
      withdrawnLabels: withdrawn.map(w => `${w.owner_name || '成员'} · ${w.invoice_no || w.seller || '未命名'}`),
      entryReviewLabel: (entry: { hub_meta?: { review_state?: string } }) =>
        REVIEW_LABELS[entry.hub_meta?.review_state || ''] || '审核意见已更新',
      confirmLabel: '同步到本机',
      progressText: '正在下载缺失材料并同步到本机…',
      busyText: '正在同步…',
      reopenWithScheme: (scheme: string) => Api.hubPreviewPull(space.id, scheme),
      applyImport: (_tampered: boolean, opts: BindleImportOptions) =>
        Api.hubApplyPull(space.id, profileState.currentProfileId, opts),
      onImported: (r: unknown) => {
        void onDone?.(r);
      },
    });
  } catch (e) {
    progress.close();
    toast((e as ApiError).message, 'err');
  }
}

export function openSpaceEntries(space: HubSpace): void {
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

export async function openWorkspace(): Promise<void> {
  if (!hubStore.state.connected) {
    await hubHandlers.openSettings();
    return;
  }
  if (typeof Api.hubBatchLinks === 'function') {
    hubStore.batchLinks = (await Api.hubBatchLinks()).batches || {};
  }
  let modalHandle: ModalHandle;
  ({ modalHandle } = mountVueModal(
    HubWorkspaceModal,
    {
      onSyncVisibility: () => {
        applyVisibility();
        renderBatchBar();
      },
      onRefreshState: refreshState,
      onLoadBatches: loadBatches,
      onOpenSettings: () => hubHandlers.openSettings(),
      onViewEntries: (space: HubSpace) => openSpaceEntries(space),
      onOpenBatch: async (space: HubSpace, linkedBatchId: string) => {
        modalHandle.close();
        if (linkedBatchId) {
          if (batchState.batchFilter !== linkedBatchId) await focusBatch(linkedBatchId);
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

export async function pushSingleEntryToSpace(
  entryId: string,
  spaceId: string,
  spaceName = '',
  { button = null, onDone, beforeSubmit, isUpdate = true }: ActionOptions = {},
): Promise<boolean> {
  if (!hubStore.state.connected) {
    toast('尚未连接共享区，请先在设置中配置', 'err');
    await hubHandlers.openSettings();
    return false;
  }
  if (!entryId || !spaceId) {
    toast('请先将条目放入已共享的批次，再上传到共享区', 'err');
    return false;
  }
  if (hubRuntime.quickPushInFlight.has(entryId)) return false;

  const session = captureHubSession();
  hubRuntime.quickPushInFlight.add(entryId);
  try {
    return await runWithBusyButton(button, '上传中…', async () => {
      if (typeof beforeSubmit === 'function') {
        const ok = await beforeSubmit();
        if (ok === false) return false;
      }
      if (!isHubSessionCurrent(session)) return false;
      const prepared = await Api.hubPreparePush(spaceId, [entryId]);
      if (!isHubSessionCurrent(session)) return false;
      const res = await Api.hubPushEntries(spaceId, [entryId], spaceName || '', prepared.plan_id);
      if (!isHubSessionCurrent(session)) return false;

      if (res.pushed?.length || res.unchanged?.length) {
        await refreshState();
        if (!isHubSessionCurrent(session)) return false;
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
        if (!isHubSessionCurrent(session)) return false;
        if (onDone) await onDone(res);
        else await refreshEntries();
        toast(res.locked[0].error || '条目已被审核锁定，无法上传更新', 'err');
        return false;
      }
      const errMsg = res.duplicates?.[0]?.error || res.failed?.[0]?.error || '上传失败，请重试';
      toast(errMsg, 'err');
      return false;
    });
  } catch (e) {
    if (!isHubSessionCurrent(session)) return false;
    toast((e as ApiError)?.message || '上传失败', 'err');
    return false;
  } finally {
    hubRuntime.quickPushInFlight.delete(entryId);
  }
}

export async function pushEntryUpdate(
  entry: TidocEntry | null | undefined,
  opts: ActionOptions = {},
): Promise<boolean> {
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

export async function confirmAndWithdrawBeforeBatchLeave(
  entryIds: string[],
  targetBatchId = '',
  options: { actionLabel?: string; confirmLabel?: string } = {},
): Promise<boolean> {
  const ids = [...new Set((entryIds || []).filter(Boolean))];
  if (!ids.length) return true;
  const stateEntries = (typeof entryState !== 'undefined' && Array.isArray(entryState.entries)
    ? entryState.entries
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
  const batches = (typeof batchState !== 'undefined' ? batchState.batches || [] : []) as TidocBatch[];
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

export async function withdrawEntryFlow(
  entry: TidocEntry,
  { onDone }: { onDone?: OnDoneCallback } = {},
): Promise<void> {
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
