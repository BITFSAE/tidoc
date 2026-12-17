import { AdapterUI } from '../adapter-ui';
import { Api, type Batch, type BatchDeleteResult } from '../api';
import { HubUI } from '../hub-ui';
import { mountVue } from '../mount';
import { el, toast } from '../workspace/common';
import { isBatchReimbursed, selectionHasReimbursed } from '../workspace/entries';
import { ARCHIVED_BATCH_ID } from '../workspace/filters';
import { mkBtn, modal } from '../workspace/modal';
import { batchState, selectionState } from '../workspace/state';
import BatchArchiveModal from './BatchArchiveModal.vue';
import BatchCreateModal from './BatchCreateModal.vue';
import BatchDeleteModal from './BatchDeleteModal.vue';
import BatchEditModal from './BatchEditModal.vue';
import { asErrMessage, asHubBatch, isHubAdmin, isHubConnected } from './shared';
import type {
  BatchCreateValues,
  BatchFlowCallbacks,
  BatchFormValues,
  BatchLike,
  BatchModalHandle,
} from './types';

export async function runDeleteBatchFlow(
  batchSummary: BatchLike,
  callbacks: BatchFlowCallbacks,
): Promise<void> {
  let batch: Batch | null = null;
  try {
    batch = await Api.getBatch(batchSummary.id);
  } catch (err) {
    toast(asErrMessage(err), 'err');
    return;
  }
  if (!batch) {
    toast('批次不存在或已经删除', 'err');
    await callbacks.loadBatches();
    return;
  }
  if (isBatchReimbursed(batch)) {
    toast('请先撤回已报销再删除', 'err');
    return;
  }

  const count = Number(batch.count || batch.entry_ids?.length || 0);
  const body = el('div', 'batch-delete-confirm') as HTMLElement;
  let dialog: BatchModalHandle;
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
      const wasFocused = batchState.batchFilter === batch!.id;
      const result = (await Api.deleteBatch(batch!.id, deleteEntries)) as BatchDeleteResult;
      dialog.close();
      selectionState.selected.clear();
      await callbacks.loadBatches();
      if (wasFocused) {
        const hasArchived = batchState.batches.some((item) => item.archived);
        void callbacks.focusBatch(batch!.archived && hasArchived ? ARCHIVED_BATCH_ID : '');
      } else {
        await callbacks.refreshEntries();
      }
      const message = deleteEntries
        ? `批次及 ${result.deleted_entries || 0} 个条目已删除`
        : '批次已删除，条目已保留';
      toast(result.cleanup_warning || message, result.cleanup_warning ? 'err' : 'ok');
    } catch (err) {
      deleteBtn.disabled = false;
      toast(asErrMessage(err), 'err');
    }
  }) as HTMLButtonElement;

  dialog = modal({
    title: '删除批次',
    compact: true,
    body,
    onClose: () => mounted.unmount(),
    footer: [mkBtn('取消', 'ghost', () => dialog.close()), deleteBtn],
  });
}

export async function runArchiveBatchFlow(
  batch: BatchLike,
  callbacks: BatchFlowCallbacks,
): Promise<void> {
  if (batch.archived) {
    try {
      await Api.archiveBatch(batch.id, false);
      await callbacks.loadBatches();
      void callbacks.focusBatch(batch.id);
      toast(`「${batch.name || ''}」已恢复到在办`, 'ok');
    } catch (err) {
      toast(asErrMessage(err), 'err');
    }
    return;
  }

  const body = el('div') as HTMLElement;
  const mounted = mountVue(body, BatchArchiveModal, { batch });
  const dialog = modal({
    title: '确认归档批次',
    compact: true,
    body,
    onClose: () => mounted.unmount(),
    footer: [
      mkBtn('取消', 'ghost', () => dialog.close()),
      mkBtn('确认归档', 'primary', async () => {
        try {
          await Api.archiveBatch(batch.id, true);
          dialog.close();
          await callbacks.loadBatches();
          if (batchState.batchFilter === batch.id) void callbacks.focusBatch(batch.id);
          else await callbacks.refreshEntries();
          toast(`已归档「${batch.name || ''}」`, 'ok');
        } catch (err) {
          toast(asErrMessage(err), 'err');
        }
      }),
    ],
  });
}

export async function runRenameBatchFlow(
  batch: BatchLike,
  callbacks: Pick<BatchFlowCallbacks, 'refreshEntries'>,
): Promise<void> {
  const body = el('div') as HTMLElement;
  const mounted = mountVue<{ getValues: () => BatchFormValues; focus: () => void }>(
    body,
    BatchEditModal,
    {
      batch,
      reimbursed: isBatchReimbursed(batch),
      onOpenBatchFields: () => { void AdapterUI.batchFields(batch.id); },
    },
  );
  const dialog = modal({
    title: '编辑批次',
    body,
    onClose: () => mounted.unmount(),
    footer: [
      mkBtn('取消', 'ghost', () => dialog.close()),
      mkBtn('保存', 'primary', async () => {
        const values = mounted.instance.getValues();
        const name = values.name.trim();
        if (!name) {
          toast('名称不能为空', 'err');
          return;
        }
        try {
          await Api.updateBatch(batch.id, { name, note: values.note });
          dialog.close();
          await callbacks.refreshEntries();
          toast('已保存', 'ok');
        } catch (err) {
          toast(asErrMessage(err), 'err');
        }
      }),
    ],
  });
  setTimeout(() => mounted.instance.focus?.(), 20);
}

export async function runCreateBatchFlow(
  presetIds: string[] | undefined,
  callbacks: Pick<BatchFlowCallbacks, 'loadBatches' | 'focusBatch'>,
): Promise<void> {
  const ids = presetIds || [...selectionState.selected];
  if (ids.length && selectionHasReimbursed(ids)) {
    toast('所选条目包含已报销条目，如需移动请先撤回已报销', 'err');
    return;
  }
  const canShare = isHubConnected() && isHubAdmin();
  const body = el('div') as HTMLElement;
  const mounted = mountVue<{ getValues: () => BatchCreateValues; focus: () => void }>(
    body,
    BatchCreateModal,
    { canShare },
  );
  let busy = false;
  const dialog = modal({
    title: ids.length ? `新建批次 · ${ids.length} 条` : '新建批次',
    body,
    guard: () => !busy,
    onClose: () => mounted.unmount(),
    footer: [
      mkBtn('取消', 'ghost', () => { if (!busy) dialog.close(); }),
      mkBtn('创建', 'primary', async () => {
        if (busy) return;
        const { name: rawName, note, shared } = mounted.instance.getValues();
        const name = rawName.trim();
        if (!name) {
          toast('请填批次名称', 'err');
          return;
        }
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
          const createdBatch = await Api.createBatch(name, note, ids);
          created = createdBatch;
          busy = false;
          dialog.close();
          if (canShare && shared) {
            await Api.hubLinkBatch(createdBatch.id, '', false);
            await HubUI.refreshState();
          }
          await callbacks.loadBatches();
          await callbacks.focusBatch(createdBatch.id);
          toast(`批次「${name}」已创建`, 'ok');
          if (canShare && shared) await HubUI.syncBatch(asHubBatch(createdBatch));
        } catch (err) {
          if (created) {
            await callbacks.loadBatches();
            await callbacks.focusBatch(created.id);
            toast(`本地批次已创建，共享未完成：${asErrMessage(err)}。可右键该批次打开共享设置继续。`, 'err');
          } else {
            toast(asErrMessage(err), 'err');
          }
        } finally {
          busy = false;
        }
      }),
    ],
  });
  setTimeout(() => mounted.instance.focus?.(), 20);
}
