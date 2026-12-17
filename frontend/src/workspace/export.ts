import { importBindleFlow, openBindleBatch } from '../bindle-ui';
import { AdapterUI } from '../adapter-ui';
import { Api } from '../api';
import ExportDialog from '../transfer/ExportDialog.vue';
import ExportResultDialog from '../transfer/ExportResultDialog.vue';
import ExportSummaryDialog from '../transfer/ExportSummaryDialog.vue';
import {
  asTransferErrorMessage,
  mountTransferModal,
  withModalSubmitting,
} from '../transfer/helpers';
import type {
  BindleTransferField,
  BindleTransferPreview,
  ExportDialogSelection,
  ExportFormatId,
  ExportOutputItem,
  ExportPendingHandle,
  SummaryEntry,
  SummaryResponse,
} from '../transfer/types';
import { entryState, profileState, selectionState } from './state';
import { toast, taskProgress, exportDefaultName } from './common';
import { openOnce, mkBtn, type ModalMaskElement } from './modal';

export type {
  BindleTransferField,
  BindleTransferPreview,
  ExportOutputItem,
  ExportPendingHandle,
  SummaryEntry,
  SummaryResponse,
};

const EXPORT_RUNNERS: Record<ExportFormatId, {
  progressText: string;
  run: (targetIds: string[], fileName: string, askFields: string[]) => Promise<ExportOutputItem>;
}> = {
  bindle: {
    progressText: '正在生成绑定包…',
    run: (targetIds, fileName, askFields) => Api.exportBindle(targetIds, fileName, {
      include_ask_fields: askFields,
    }) as Promise<ExportOutputItem>,
  },
  excel: {
    progressText: '正在生成总览 Excel…',
    run: (targetIds, fileName) => Api.exportOverviewExcel(targetIds, fileName) as Promise<ExportOutputItem>,
  },
  archive: {
    progressText: '正在整理并压缩材料…',
    run: (targetIds, fileName) => Api.exportAttachmentArchive(targetIds, fileName) as Promise<ExportOutputItem>,
  },
};

// ------------------------------------------------------------------ 汇总 / 绑定包 / 批量
export async function exportSummary(ids?: string[] | null): Promise<void> {
  const list = ids || (selectionState.selected.size ? [...selectionState.selected] : entryState.entries.map((e) => e.id));
  if (!list.length) { toast('没有可汇总的条目', 'err'); return; }
  try {
    const summary = (await Api.buildSummary(list)) as SummaryResponse;
    mountTransferModal({
      title: '汇总信息',
      wide: true,
      component: ExportSummaryDialog,
      props: { summary },
      footer: (getModal) => [mkBtn('关闭', 'ghost', () => getModal().close())],
    });
  } catch (e) {
    toast(asTransferErrorMessage(e), 'err');
  }
}

export async function doExport(ids?: string[] | null): Promise<unknown> {
  if (!ids || !ids.length) { toast('请先选择要导出的条目', 'err'); return; }
  try {
    return await openOnce(
      'export',
      (pending: ExportPendingHandle) => buildExportDialog([...ids], pending),
      '导出',
      { wide: true },
    );
  } catch (e) {
    toast(asTransferErrorMessage(e), 'err');
    return undefined;
  }
}

export async function buildExportDialog(ids: string[], pending: ExportPendingHandle): Promise<void> {
  const transferPreview = (await Api.previewBindleTransfer(ids)) as BindleTransferPreview;
  if (!pending.mask.isConnected) return;
  const defaultName = exportDefaultName(ids);
  const submitState = { submitting: false };
  let submitBtn: HTMLButtonElement | null = null;

  const { instance, body } = mountTransferModal<{
    getSelection: () => ExportDialogSelection;
    markSucceeded: (formatIds: ExportFormatId[]) => void;
    focusFileName: (formatId: ExportFormatId) => void;
  }>({
    title: '导出',
    key: 'export',
    replace: pending.mask as ModalMaskElement,
    guard: () => !submitState.submitting,
    wide: true,
    component: ExportDialog,
    props: {
      entryCount: ids.length,
      defaultName,
      askFields: transferPreview.ask_fields || [],
    },
    footer: (getModal) => {
      submitBtn = mkBtn('开始导出', 'primary', () => (
        withModalSubmitting(submitState, submitBtn, body, async () => {
          const selection = instance.getSelection();
          if (!selection.chosenFormats.length) {
            toast('请选择至少一种导出内容', 'err');
            return;
          }
          for (const item of selection.chosenFormats) {
            if (!item.fileName) {
              toast('请填写文件名', 'err');
              instance.focusFileName(item.id);
              return;
            }
          }
          body.inert = true;
          const progress = taskProgress(`正在准备 ${ids.length} 个条目的报账数据…`);
          const outputs: ExportOutputItem[] = [];
          try {
            for (const item of selection.chosenFormats) {
              const runner = EXPORT_RUNNERS[item.id];
              progress.update(runner.progressText);
              outputs.push(await runner.run(ids, item.fileName, selection.askFields));
            }
            getModal().close();
            showExportResult(outputs);
            toast(`已导出 ${outputs.length} 个文件`, 'ok');
          } catch (e) {
            // A later output can fail (including a name conflict); keep completed files accessible.
            instance.markSucceeded(
              selection.chosenFormats.slice(0, outputs.length).map((item) => item.id),
            );
            if (outputs.length) showExportResult(outputs);
            toast(asTransferErrorMessage(e), 'err');
          } finally {
            progress.close();
          }
        })
      )) as HTMLButtonElement;
      return [
        mkBtn('取消', 'ghost', () => { if (!submitState.submitting) getModal().close(); }),
        submitBtn,
      ];
    },
  });
}

export function showExportResult(outputs: ExportOutputItem[]): void {
  mountTransferModal({
    title: '导出完成',
    component: ExportResultDialog,
    props: { outputs },
    footer: (getModal) => [mkBtn('关闭', 'ghost', () => getModal().close())],
  });
}

export async function doImport(): Promise<void> {
  if (!profileState.currentProfileId) { toast('请先创建报账人', 'err'); return; }
  try {
    const res = await Api.pickFiles(true, ['绑定包 (*.tidoc)']);
    const paths = res.paths || [];
    if (!paths.length) return;
    if (paths.length === 1) await importBindleFlow(paths[0]);
    else openBindleBatch(paths);
  } catch (e) {
    toast(asTransferErrorMessage(e), 'err');
  }
}

// ------------------------------------------------------------------ 打印导出组件
export async function openPrintDialog(ids: string[]): Promise<unknown> {
  return AdapterUI.print(ids);
}
