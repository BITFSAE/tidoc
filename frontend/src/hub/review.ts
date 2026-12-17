import { reactive } from 'vue';
import { Api } from '../api';
import {
  isEntryReimbursed,
  mkBtn,
  refreshEntries,
  taskProgress,
  toast,
} from '../app';
import { entryState } from '../workspace/state';
import HubBatchReviewModal from './HubBatchReviewModal.vue';
import HubReviewDialogModal from './HubReviewDialogModal.vue';
import {
  captureHubSession,
  hubRuntime,
  isAdmin,
  isHubSessionCurrent,
  isModalAlive,
  matchesCurrentHub,
  mountVueModal,
  nextSubmissionId,
  runWithBusyButton,
  setButtonBusy,
} from './state';
import { refreshState } from './sync';
import {
  BATCH_REVIEW_ACTION_META,
  type ActionOptions,
  type ApiError,
  type BatchReviewAction,
  type BatchReviewDialogState,
  type BatchReviewIssueRow,
  type BatchReviewOutcome,
  type BatchReviewPlan,
  type ModalHandle,
  type OnDoneCallback,
  type TidocEntry,
} from './types';

type SingleReviewState = 'needs_fix' | 'submitted' | 'locked';

export function canQuickApprove(entry: TidocEntry | null | undefined): boolean {
  if (typeof isEntryReimbursed === 'function' && isEntryReimbursed(entry)) return false;
  const hub = entry?.hub;
  return !!(
    isAdmin()
    && matchesCurrentHub(hub)
    && ['submitted', 'needs_fix', 'updated'].includes(hub?.review_state || '')
  );
}

export function canQuickReturn(entry: TidocEntry | null | undefined): boolean {
  if (typeof isEntryReimbursed === 'function' && isEntryReimbursed(entry)) return false;
  const hub = entry?.hub;
  return !!(
    isAdmin()
    && matchesCurrentHub(hub)
    && ['submitted', 'updated'].includes(hub?.review_state || '')
  );
}

export function canRevertReview(entry: TidocEntry | null | undefined): boolean {
  if (typeof isEntryReimbursed === 'function' && isEntryReimbursed(entry)) return false;
  const hub = entry?.hub;
  return !!(isAdmin() && matchesCurrentHub(hub) && hub?.review_state === 'locked');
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

  const session = captureHubSession();
  hubRuntime.quickReviewInFlight.add(entry.id);
  try {
    return await runWithBusyButton(
      button,
      targetState === 'locked' ? '通过中…' : '恢复中…',
      async () => {
        if (typeof beforeSubmit === 'function') {
          const ok = await beforeSubmit();
          if (ok === false) return false;
        }
        if (!isHubSessionCurrent(session, { requireAdmin: true })) return false;
        const submissionId = nextSubmissionId();
        const res = await Api.hubReviewEntry(entry.id, targetState, '', true, submissionId);
        if (!isHubSessionCurrent(session)) return false;
        await refreshState();
        if (!isHubSessionCurrent(session)) return false;
        if (onDone) await onDone(res);
        else await refreshEntries();
        toast(targetState === 'locked' ? '已审核通过并锁定' : '已恢复待审核', 'ok');
        return true;
      },
    );
  } catch (e) {
    if (!isHubSessionCurrent(session)) return false;
    const err = e as ApiError;
    if (err.code === 'review_unconfirmed') {
      toast(err.message || '审核提交结果未确认，请打开「审核状态」核对或重试', 'err');
    } else {
      toast(err.message || '审核操作失败', 'err');
    }
    return false;
  } finally {
    hubRuntime.quickReviewInFlight.delete(entry.id);
  }
}

export function quickApproveEntry(entry: TidocEntry, opts: ActionOptions = {}): Promise<boolean> {
  return quickReviewEntry(entry, 'locked', opts);
}

export function quickRevertReview(entry: TidocEntry, opts: ActionOptions = {}): Promise<boolean> {
  return quickReviewEntry(entry, 'submitted', opts);
}

function collectOpenCheckTexts(entry: TidocEntry): string[] {
  return (entry.check_lines || [])
    .filter((line) => !line.reviewed && line.text)
    .map((line) => line.text || '');
}

async function openEntryReviewModal(
  entry: TidocEntry,
  {
    mode,
    selectedState,
    title,
    compact,
    submitLabel,
    emptyNoteMessage,
    successFallbackMessage,
    onDone,
  }: {
    mode: 'return' | 'review';
    selectedState: SingleReviewState;
    title: string;
    compact: boolean;
    submitLabel: string;
    emptyNoteMessage: string;
    successFallbackMessage: string;
    onDone?: OnDoneCallback;
  },
): Promise<void> {
  const openCheckTexts = collectOpenCheckTexts(entry);
  let submissionId = '';
  const dialogState = reactive({ busy: false, statusMsg: '' });
  let m: ModalHandle;
  let vmRef: {
    getValues: () => { reviewState: SingleReviewState; reviewNote: string; pushLocal: boolean };
    focusNote: () => void;
  } | null = null;

  const resetSubmission = () => {
    submissionId = '';
    dialogState.statusMsg = '';
    if (!dialogState.busy && saveBtn) saveBtn.textContent = submitLabel;
  };

  const saveBtn = mkBtn(submitLabel, 'primary', async () => {
    if (dialogState.busy || !vmRef) return;
    const { reviewState, reviewNote, pushLocal } = vmRef.getValues();
    if (reviewState === 'needs_fix' && !reviewNote) {
      dialogState.statusMsg = emptyNoteMessage;
      toast('请填写退回原因', 'err');
      vmRef.focusNote();
      return;
    }
    const session = captureHubSession();
    if (!submissionId) submissionId = nextSubmissionId();
    dialogState.busy = true;
    setButtonBusy(saveBtn, true, '提交中…');
    let retryMode = false;
    try {
      const res = await Api.hubReviewEntry(entry.id, reviewState, reviewNote, pushLocal, submissionId);
      m.close();
      if (!isHubSessionCurrent(session)) return;
      await refreshState();
      if (!isHubSessionCurrent(session)) return;
      if (onDone) await onDone(res);
      else await refreshEntries();
      toast(res.message || successFallbackMessage, 'ok');
    } catch (e) {
      if (!isHubSessionCurrent(session)) {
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
      if (isModalAlive(m)) {
        setButtonBusy(saveBtn, false);
        if (retryMode) saveBtn.textContent = '重试确认';
      }
    }
  });

  ({ modalHandle: m, vm: vmRef } = mountVueModal<{
    getValues: () => { reviewState: SingleReviewState; reviewNote: string; pushLocal: boolean };
    focusNote: () => void;
  }>(
    HubReviewDialogModal,
    {
      mode,
      entry,
      initialSelectedState: selectedState,
      openCheckTexts,
      dialogState,
      onResetSubmission: resetSubmission,
    },
    {
      title,
      compact,
      guard: () => !dialogState.busy,
      footer: [mkBtn('取消', 'ghost', () => { if (!dialogState.busy) m.close(); }), saveBtn],
    },
  ));
  if (mode === 'return') {
    vmRef?.focusNote();
  }
}

export async function openReturnDialog(
  entry: TidocEntry,
  { onDone }: { onDone?: OnDoneCallback } = {},
): Promise<void> {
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
  await openEntryReviewModal(entry, {
    mode: 'return',
    selectedState: 'needs_fix',
    title: '退回修改',
    compact: true,
    submitLabel: '确认退回修改',
    emptyNoteMessage: '请填写退回原因后再提交。',
    successFallbackMessage: '已退回修改',
    onDone,
  });
}

export async function openReviewDialog(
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
  const selectedState: SingleReviewState =
    initialState === 'needs_fix' || initialState === 'submitted' || initialState === 'locked'
      ? initialState
      : (hub.review_state === 'locked' ? 'locked' : (hub.review_state === 'updated' ? 'submitted' : 'needs_fix'));

  await openEntryReviewModal(entry, {
    mode: 'review',
    selectedState,
    title: '共享区审核状态',
    compact: false,
    submitLabel: '提交审核状态',
    emptyNoteMessage: '退回修改时请填写退回原因。',
    successFallbackMessage: '已更新审核状态',
    onDone,
  });
}

async function resolveBatchReviewEntries(ids: string[]): Promise<{
  resolved: Map<string, TidocEntry>;
  hiddenCount: number;
}> {
  const visibleEntries = (typeof entryState !== 'undefined' ? entryState.entries || [] : []) as TidocEntry[];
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
  return { resolved, hiddenCount: hiddenIds.length };
}

function buildBatchReviewPlan(
  ids: string[],
  resolved: Map<string, TidocEntry>,
  act: BatchReviewAction,
): BatchReviewPlan {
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
}

function countBatchOutcomes(outcomes: Map<string, BatchReviewOutcome>): {
  okCount: number;
  unconfirmedCount: number;
  conflictCount: number;
  failedCount: number;
} {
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
  return { okCount, unconfirmedCount, conflictCount, failedCount };
}

function entryReviewLabel(entry: TidocEntry): string {
  return [entry.seller, entry.invoice_no].filter(Boolean).join(' · ') || entry.title || entry.id;
}

export async function openBatchReviewDialog(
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

  const { resolved, hiddenCount } = await resolveBatchReviewEntries(ids);
  const startAction: BatchReviewAction =
    initialAction === 'locked' || initialAction === 'needs_fix' || initialAction === 'submitted'
      ? initialAction
      : 'locked';
  const summarizeAction = (act: BatchReviewAction): BatchReviewPlan =>
    buildBatchReviewPlan(ids, resolved, act);

  let busy = false;
  let stopRequested = false;
  let accountChanged = false;
  const outcomes = new Map<string, BatchReviewOutcome>();
  const submissionIds = new Map<string, string>();
  const dialogState = reactive<BatchReviewDialogState>({
    started: false,
    modeLocked: false,
    statusText: '',
    resultView: null,
  });

  let m: ModalHandle;
  let vmRef: {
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
    dialogState.statusText = '正在完成已发出的请求，随后停止…';
  });

  const haltForAccountChange = (closeBtn: HTMLButtonElement | null) => {
    accountChanged = true;
    busy = false;
    dialogState.statusText = '共享区账号或连接已变更，已停止后续提交。';
    submitBtn.classList.add('hidden');
    cancelBtn.textContent = '关闭';
    cancelBtn.disabled = false;
    if (closeBtn) closeBtn.disabled = false;
  };

  const submitBtn = mkBtn('通过 0 条', 'primary', async () => {
    if (busy || accountChanged || !vmRef) return;
    if (!isAdmin()) {
      haltForAccountChange(m?.mask?.querySelector('.modal-close') as HTMLButtonElement | null);
      return;
    }
    const action = vmRef.getAction();
    const plan = summarizeAction(action);
    const meta = BATCH_REVIEW_ACTION_META[action];
    const reviewNote = action === 'needs_fix' ? vmRef.getReturnNote() : '';
    if (action === 'needs_fix' && !reviewNote) {
      dialogState.statusText = '请填写统一退回原因后再提交。';
      toast('请填写退回原因', 'err');
      vmRef.focusNote();
      return;
    }
    const pending = plan.targets.filter((entry) => outcomes.get(entry.id)?.status !== 'ok');
    if (!pending.length) return;

    const session = captureHubSession();
    dialogState.started = true;
    dialogState.modeLocked = true;
    dialogState.resultView = null;
    busy = true;
    stopRequested = false;
    const closeBtn = m?.mask?.querySelector('.modal-close') as HTMLButtonElement | null;
    if (closeBtn) closeBtn.disabled = true;
    submitBtn.disabled = true;
    submitBtn.textContent = `${meta.verb}中…`;
    cancelBtn.textContent = '停止';
    cancelBtn.disabled = false;

    let attemptedThisRound = 0;
    const updateProgress = () => {
      if (!isHubSessionCurrent(session)) return;
      const { okCount, unconfirmedCount, conflictCount, failedCount } = countBatchOutcomes(outcomes);
      const failCount = unconfirmedCount + conflictCount + failedCount;
      dialogState.statusText =
        `已处理 ${okCount + failCount} / ${plan.targets.length} 条 · 成功 ${okCount} 条${failCount ? `，失败/未确认 ${failCount} 条` : ''}`;
    };
    updateProgress();

    let cursor = 0;
    const workerCount = Math.min(3, pending.length);
    const runWorker = async () => {
      while (true) {
        if (stopRequested || accountChanged) return;
        if (!isHubSessionCurrent(session, { requireAdmin: true })) {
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
          if (!isHubSessionCurrent(session)) {
            accountChanged = true;
            return;
          }
          outcomes.set(entry.id, { status: 'ok' });
        } catch (e) {
          if (!isHubSessionCurrent(session)) {
            accountChanged = true;
            return;
          }
          const err = e as ApiError;
          if (err.code === 'review_unconfirmed') {
            // 保留同一 submissionId，供用户手动点击重试确认，绝不盲目自动重试。
            outcomes.set(entry.id, {
              status: 'unconfirmed',
              error: err.message || '审核提交结果未确认，请重试确认',
            });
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
    if (!isHubSessionCurrent(session)) accountChanged = true;
    if (accountChanged) {
      haltForAccountChange(closeBtn);
      return;
    }

    if (attemptedThisRound > 0) {
      try {
        await refreshState();
        if (isHubSessionCurrent(session)) await refreshEntries();
      } catch (e) {
        toast((e as ApiError).message, 'err');
      }
    }
    if (!isHubSessionCurrent(session)) {
      haltForAccountChange(closeBtn);
      return;
    }

    const { okCount, unconfirmedCount, conflictCount, failedCount } = countBatchOutcomes(outcomes);
    const remaining = plan.targets.length - okCount;
    busy = false;
    if (remaining === 0) {
      m.close();
      toast(`${meta.doneLabel} ${okCount} 条`, 'ok');
      return;
    }

    const summary = [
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
        return {
          id: entry.id,
          label: entryReviewLabel(entry),
          tag,
          detail: item?.error || '已停止，未发送',
        };
      })
      .filter((row): row is BatchReviewIssueRow => row !== null);

    dialogState.statusText = '';
    dialogState.resultView = { stopped: stopRequested, summary, issues };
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
    if (!dialogState.started) {
      submitBtn.textContent = `${meta.verb} ${plan.targets.length} 条`;
      submitBtn.disabled = !plan.targets.length || !isAdmin();
      submitBtn.classList.remove('hidden');
    }
  };

  syncFooterForPlan(startAction, summarizeAction(startAction));

  ({ modalHandle: m, vm: vmRef } = mountVueModal<{
    getAction: () => BatchReviewAction;
    getReturnNote: () => string;
    focusNote: () => void;
  }>(
    HubBatchReviewModal,
    {
      totalSelected: ids.length,
      hiddenCount,
      initialAction: startAction,
      dialogState,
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
