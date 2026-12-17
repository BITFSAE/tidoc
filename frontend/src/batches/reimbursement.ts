import { Api } from '../api';
import { HubUI } from '../hub-ui';
import type { HubBatchLink } from '../hub/types';
import { mountVue } from '../mount';
import { el, toast } from '../workspace/common';
import { batchReimbStage } from '../workspace/entries';
import { actualBatchId } from '../workspace/filters';
import { confirmDialog, mkBtn, modal } from '../workspace/modal';
import { batchState, entryState } from '../workspace/state';
import BatchReimbursementModal from './BatchReimbursementModal.vue';
import { asErrMessage, hubBatchInfo, isHubAdmin, isHubConnected } from './shared';
import type {
  BatchFlowCallbacks,
  BatchLike,
  BatchModalHandle,
  BatchReimbDialogState,
  BatchReimbFormValues,
  BatchReimbursementHistoryResponse,
  Entry,
} from './types';

function formatTodayDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function resolveStatusReason(
  isReimbursed: boolean,
  isArchived: boolean,
  isMemberReadOnly: boolean,
  needsUpgrade: boolean,
): string {
  if (!isReimbursed && isArchived) {
    return '已归档批次默认只读，请恢复到在办后再标为已报销。';
  }
  if (isMemberReadOnly) {
    return '共享批次的报销状态由管理员统一更新，队员只读。';
  }
  if (needsUpgrade) {
    return '当前共享区服务端版本较旧，暂不支持共享报销状态同步；未共享的本地批次仍可正常记录。';
  }
  return '';
}

function buildPrecheckWarnText(
  batch: BatchLike,
  shared: HubBatchLink | null,
  isEmptyBatch: boolean,
): string {
  if (isEmptyBatch) return '空批次不能标记为已报销，请先添加条目。';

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
    batchState.hubScopeBatchId === batch.id && Array.isArray(batchState.hubScopeEntries)
      ? batchState.hubScopeEntries
      : (actualBatchId() === batch.id ? entryState.entries : [])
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
  return warnParts.length ? `当前有 ${warnParts.join('、')}，仍可直接标为已报销。` : '';
}

export function buildReimbursementDialogState(batch: BatchLike): {
  state: BatchReimbDialogState;
  shared: HubBatchLink | null;
} {
  const shared = isHubConnected() ? hubBatchInfo(batch) : null;
  const isAdmin = isHubAdmin();
  const isArchived = !!batch.archived;
  const isMemberReadOnly = !!(shared && !isAdmin);
  const needsUpgrade = !!(shared && shared.reimbursement_needs_upgrade);
  const isReimbursed = batchReimbStage(batch) === 'reimbursed';
  const canManage = !isMemberReadOnly && !needsUpgrade;
  const canMark = !isReimbursed && canManage && !isArchived;
  const entryCount = Number(batch.entry_ids?.length || batch.stats?.count || batch.count || 0);
  const isEmptyBatch = entryCount === 0;

  return {
    shared,
    state: {
      batch,
      isReimbursed,
      isArchived,
      canManage,
      canMark,
      isEmptyBatch,
      curDate: batch.reimbursement_date || '',
      curNote: batch.reimbursement_note || '',
      defaultDate: formatTodayDate(),
      statusReason: resolveStatusReason(isReimbursed, isArchived, isMemberReadOnly, needsUpgrade),
      syncError: !!(shared && shared.state === 'error'),
      precheckWarnText: canMark ? buildPrecheckWarnText(batch, shared, isEmptyBatch) : '',
      alsoArchiveLabel: shared ? '同时归档（同步后所有成员端也会自动收进已归档）' : '同时归档',
    },
  };
}

export interface ReimbursementDialogCallbacks extends Pick<BatchFlowCallbacks, 'loadBatches' | 'refreshEntries'> {
  isOpenOrOpening: () => boolean;
  setOpening: (opening: boolean) => void;
  getDialog: () => BatchModalHandle | null;
  setDialog: (dialog: BatchModalHandle | null) => void;
}

export async function runBatchReimbursementDialog(
  batchSummary: BatchLike,
  callbacks: ReimbursementDialogCallbacks,
): Promise<void> {
  if (callbacks.isOpenOrOpening()) return;
  callbacks.setOpening(true);
  let batch: BatchLike = batchSummary;
  try {
    const fresh = await Api.getBatch(batchSummary.id);
    if (fresh) batch = fresh;
  } catch {
    // 保留传入摘要作为兜底，不阻断查看历史或状态。
  } finally {
    callbacks.setOpening(false);
  }

  const { state, shared } = buildReimbursementDialogState(batch);
  const body = el('div', 'reimb-dialog') as HTMLElement;
  const mounted = mountVue<{ getFormValues: () => BatchReimbFormValues }>(
    body,
    BatchReimbursementModal,
    {
      state,
      loadHistory: async (): Promise<BatchReimbursementHistoryResponse> => (
        shared && typeof Api.hubBatchReimbursementHistory === 'function'
          ? await Api.hubBatchReimbursementHistory(batch.id)
          : await Api.batchReimbursementHistory(batch.id)
      ) as BatchReimbursementHistoryResponse,
    },
  );

  let busy = false;
  let dialog: BatchModalHandle;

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
      dialog.close();
      await callbacks.loadBatches();
      await callbacks.refreshEntries();
      toast(successMsg, 'ok');
    } catch (err) {
      toast(asErrMessage(err), 'err');
    } finally {
      busy = false;
      if (dialog.mask?.isConnected) window.TidocUI?.setBusy(btn, false);
    }
  };

  const footer: HTMLElement[] = [];
  if (!state.isReimbursed && state.canMark) {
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
    if (state.isEmptyBatch) markBtn.disabled = true;
    footer.push(mkBtn('取消', 'ghost', () => { if (!busy) dialog.close(); }), markBtn);
  } else if (state.isReimbursed && state.canManage) {
    const revokeBtn = mkBtn('撤回已报销', 'ghost', async () => {
      if (busy) return;
      const confirmed = await confirmDialog({
        title: '撤回已报销',
        message: state.isArchived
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
        state.isArchived,
        state.isArchived
          ? `已撤回「${batch.name || ''}」的已报销状态并恢复到「在办」`
          : `已撤回「${batch.name || ''}」的已报销状态`,
      );
    }) as HTMLButtonElement;
    if (!state.isArchived) {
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
      footer.push(revokeBtn, mkBtn('取消', 'ghost', () => { if (!busy) dialog.close(); }), saveBtn);
    } else {
      footer.push(mkBtn('关闭', 'ghost', () => { if (!busy) dialog.close(); }), revokeBtn);
    }
  } else {
    footer.push(mkBtn('关闭', 'ghost', () => { if (!busy) dialog.close(); }));
  }

  dialog = modal({
    title: `${state.isReimbursed ? '报销状态' : '标为已报销'} · ${batch.name || ''}`,
    compact: true,
    guard: () => !busy,
    onClose: () => {
      mounted.unmount();
      if (callbacks.getDialog() === dialog) callbacks.setDialog(null);
    },
    body,
    footer,
  });
  callbacks.setDialog(dialog);
}
