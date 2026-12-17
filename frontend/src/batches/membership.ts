import { Api, type ApiRecord, type Batch, type EntryBatchMembership } from '../api';
import { HubUI } from '../hub-ui';
import { mountVue } from '../mount';
import { el, toast } from '../workspace/common';
import { isBatchReimbursed } from '../workspace/entries';
import { UNBATCHED_BATCH_ID, actualBatchId } from '../workspace/filters';
import { mkBtn, modal } from '../workspace/modal';
import { batchState, profileState, selectionState } from '../workspace/state';
import BatchDestinationModal from './BatchDestinationModal.vue';
import BatchProfileModal from './BatchProfileModal.vue';
import {
  asErrMessage,
  asHubBatch,
  batchSharedInfo,
  batchSharedTitle,
  hubBatchIndicatorHtml,
  requireUnlockedSelection,
} from './shared';
import type {
  BatchDestinationItem,
  BatchFlowCallbacks,
  BatchModalHandle,
  BatchSelectionArg,
} from './types';

export interface MembershipCallbacks extends BatchFlowCallbacks {
  createBatch: (presetIds?: string[]) => Promise<void>;
}

export function buildBatchDestinationOptions(
  batches: Batch[],
  memberCounts: Map<string, number>,
  unbatchedCount: number,
  total: number,
): BatchDestinationItem[] {
  const activeBatches = batches.filter((batch) => !batch.archived && !isBatchReimbursed(batch));
  return [
    {
      id: '',
      name: '未进批次',
      meta: '不放入任何批次',
      currentCount: unbatchedCount,
      total,
      batch: null,
      hubIndicatorHtml: '',
      sharedTitle: '',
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
        total,
        batch,
        hubIndicatorHtml: shared ? hubBatchIndicatorHtml(batch) : '',
        sharedTitle: batchSharedTitle(shared),
        canSync,
        isShared: !!shared,
      };
    }),
  ];
}

// 调整所选条目的唯一批次归属：移动到一个批次，或移到“未进批次”。
export async function runAddSelectionToBatch(
  idsArg: BatchSelectionArg,
  callbacks: MembershipCallbacks,
): Promise<void> {
  const resolved = requireUnlockedSelection(
    idsArg,
    '所选条目包含已报销条目，如需移动请先撤回已报销',
  );
  if (!resolved) return;
  const { ids, fromSelection } = resolved;

  await callbacks.loadBatches();
  let memberships: EntryBatchMembership[][] = [];
  try {
    memberships = await Promise.all(ids.map((id) => Api.batchesOfEntry(id)));
  } catch (err) {
    toast(asErrMessage(err), 'err');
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
  const options = buildBatchDestinationOptions(batchState.batches, memberCounts, unbatchedCount, ids.length);
  const activeBatches = options
    .map((opt) => opt.batch)
    .filter((batch): batch is Batch => Boolean(batch));

  const body = el('div') as HTMLElement;
  let busy = false;
  let dialog: BatchModalHandle;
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
    if (!busy) {
      dialog.close();
      void callbacks.createBatch(ids);
    }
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
      dialog.close();
      if (fromSelection) selectionState.selected.clear();
      await callbacks.loadBatches();
      if (sourceView && sourceView !== targetId) await callbacks.focusBatch(targetId || UNBATCHED_BATCH_ID);
      else await callbacks.refreshEntries();
      const verb = moving ? '移动' : '加入';
      toast(target ? `已${verb} ${ids.length} 条到「${target.name}」` : `已移动 ${ids.length} 条到“未进批次”`, 'ok');
      if (target && batchSharedInfo(target) && syncAfterMove && typeof HubUI !== 'undefined' && HubUI.canSyncBatch(asHubBatch(target))) {
        await HubUI.syncBatch(asHubBatch(target));
      }
    } catch (err) {
      applyBtn.disabled = false;
      toast(asErrMessage(err), 'err');
    } finally {
      busy = false;
      createBtn.disabled = false;
      applyBtn.textContent = previousLabel;
    }
  }) as HTMLButtonElement;
  applyBtn.disabled = true;

  dialog = modal({
    title: `${moving ? '移动到批次' : '加入批次'} · ${ids.length} 条`,
    body,
    guard: () => !busy,
    onClose: () => mounted.unmount(),
    footer: [createBtn, mkBtn('取消', 'ghost', () => { if (!busy) dialog.close(); }), applyBtn],
  });
}

export async function runChangeSelectionProfile(
  idsArg: BatchSelectionArg,
  selectedProfileId: string,
  callbacks: Pick<BatchFlowCallbacks, 'loadBatches' | 'refreshEntries'>,
): Promise<void> {
  const resolved = requireUnlockedSelection(
    idsArg,
    '所选条目包含已报销条目，不可修改报账人；如需调整请先撤回已报销',
  );
  if (!resolved) return;
  const { ids, fromSelection } = resolved;

  if (!profileState.profiles.length) {
    toast('还没有可选择的报账人', 'err');
    return;
  }

  const initialSelectedId = selectedProfileId || profileState.currentProfileId || profileState.profiles[0]?.id || '';
  const body = el('div') as HTMLElement;
  const mounted = mountVue<{ getProfileId: () => string }>(body, BatchProfileModal, {
    selectedId: initialSelectedId,
  });

  const dialog = modal({
    title: `修改报账人 · ${ids.length} 条`,
    body,
    onClose: () => mounted.unmount(),
    footer: [
      mkBtn('取消', 'ghost', () => dialog.close()),
      mkBtn('确认修改', 'primary', async () => {
        const profileId = mounted.instance.getProfileId();
        try {
          const result = (await Api.updateEntryProfiles(ids, profileId, profileState.currentProfileId)) as ApiRecord;
          dialog.close();
          if (fromSelection) {
            selectionState.selected.clear();
            selectionState.lastSelectedId = null;
          }
          await callbacks.refreshEntries();
          await callbacks.loadBatches();
          toast(result.changed ? `已修改 ${result.changed} 个条目的报账人` : '所选条目已经属于该报账人', 'ok');
        } catch (err) {
          toast(asErrMessage(err), 'err');
        }
      }),
    ],
  });
}
