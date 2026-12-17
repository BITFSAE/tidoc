import type { ContextMenuElement } from '../actions/contextMenu';
import { Api } from '../api';
import { HubUI } from '../hub-ui';
import { mountVue } from '../mount';
import { closeEntryMenu, showContextMenu } from '../workspace/actions';
import { el, toast } from '../workspace/common';
import { isBatchReimbursed } from '../workspace/entries';
import { doExport, openPrintDialog } from '../workspace/export';
import BatchContextMenu from './BatchContextMenu.vue';
import { asErrMessage, asHubBatch, hubBatchInfo, isHubConnected } from './shared';
import type { BatchLike, BatchMenuEntry, BatchMenuOptions } from './types';

export interface BatchMenuActions {
  focusBatch: (batchId: string) => unknown;
  renameBatch: (batch: BatchLike) => unknown;
  openReimbursement: (batch: BatchLike) => unknown;
  archiveBatch: (batch: BatchLike) => unknown;
  deleteBatch: (batch: BatchLike) => unknown;
}

function buildHubMenuEntries(batch: BatchLike): BatchMenuEntry[] {
  if (!isHubConnected()) return [];
  const hubBatch = asHubBatch(batch);
  const shared = hubBatchInfo(batch);
  if (!shared) {
    return [{
      kind: 'item',
      id: 'hub-share',
      label: '共享此批次',
      icon: 'cloud',
      action: () => HubUI.openBatchSharing(hubBatch),
    }];
  }
  const entries: BatchMenuEntry[] = [];
  if (shared.can_stop && typeof HubUI.stopBatchSync === 'function') {
    entries.push({
      kind: 'item',
      id: 'hub-sync',
      label: shared.stopping ? '正在停止…' : '停止同步',
      icon: 'stop',
      action: () => HubUI.stopBatchSync(hubBatch),
    });
  } else {
    entries.push({
      kind: 'item',
      id: 'hub-sync',
      label: shared.can_resume ? '继续同步' : '立即同步',
      icon: 'rotateCcw',
      action: () => HubUI.syncBatch(hubBatch),
    });
  }
  if (typeof HubUI.openBatchReport === 'function') {
    entries.push({
      kind: 'item',
      id: 'hub-report',
      label: '同步明细',
      icon: 'list',
      action: () => HubUI.openBatchReport(hubBatch),
    });
  }
  entries.push(
    {
      kind: 'item',
      id: 'hub-changes',
      label: '核对共享变化',
      icon: 'cloud',
      action: () => HubUI.openBatchChanges(hubBatch),
    },
    {
      kind: 'item',
      id: 'hub-settings',
      label: '共享设置',
      icon: 'pencil',
      action: () => HubUI.openBatchSharing(hubBatch),
    },
  );
  return entries;
}

export function buildBatchMenuEntries(
  batch: BatchLike,
  actions: BatchMenuActions,
): BatchMenuEntry[] {
  const reimbursed = isBatchReimbursed(batch);
  const runWithBatchEntries = async (fn: (ids: string[]) => unknown): Promise<void> => {
    try {
      const detail = await Api.getBatch(batch.id);
      const ids = detail?.entry_ids || [];
      if (!ids.length) {
        toast('该批次中没有条目', 'err');
        return;
      }
      await fn(ids);
    } catch (err) {
      toast(asErrMessage(err), 'err');
    }
  };

  return [
    {
      kind: 'item',
      id: 'open',
      label: '打开这批',
      icon: 'folder',
      action: () => actions.focusBatch(batch.id),
    },
    {
      kind: 'item',
      id: 'edit',
      label: '编辑批次',
      icon: 'pencil',
      action: () => actions.renameBatch(batch),
    },
    {
      kind: 'item',
      id: 'reimbursement',
      label: reimbursed ? '报销状态 / 撤回…' : '标为已报销…',
      icon: reimbursed ? 'checkCircle' : 'wallet',
      action: () => actions.openReimbursement(batch),
    },
    {
      kind: 'item',
      id: 'export',
      label: '导出',
      icon: 'upload',
      action: () => runWithBatchEntries(doExport),
    },
    {
      kind: 'item',
      id: 'print',
      label: '打印',
      icon: 'doc',
      action: () => runWithBatchEntries(openPrintDialog),
    },
    ...buildHubMenuEntries(batch),
    {
      kind: 'item',
      id: 'archive',
      label: batch.archived ? '恢复到在办' : '归档批次',
      icon: batch.archived ? 'rotateCcw' : 'archive',
      action: () => actions.archiveBatch(batch),
    },
    { kind: 'sep', id: 'sep-danger' },
    reimbursed
      ? {
          kind: 'item',
          id: 'delete',
          label: '删除批次',
          icon: 'trash',
          danger: true,
          disabled: true,
          title: '请先撤回已报销再删除',
          action: () => toast('请先撤回已报销再删除', 'err'),
        }
      : {
          kind: 'item',
          id: 'delete',
          label: '删除批次',
          icon: 'trash',
          danger: true,
          action: () => actions.deleteBatch(batch),
        },
  ];
}

export function presentBatchMenu(
  x: number,
  y: number,
  entries: BatchMenuEntry[],
  options?: BatchMenuOptions,
): void {
  const menu = el('div', 'entry-context-menu') as ContextMenuElement;
  const mounted = mountVue(menu, BatchContextMenu, {
    entries,
    onSelect: async (entry: Extract<BatchMenuEntry, { kind: 'item' }>) => {
      closeEntryMenu({ restoreFocus: true });
      await entry.action();
    },
  });
  menu._unmount = mounted.unmount;
  showContextMenu(menu, x, y, options);
}
