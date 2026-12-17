import { Api } from '../api';
import BatchImportChoiceDialog from '../transfer/BatchImportChoiceDialog.vue';
import BatchImportPreviewDialog from '../transfer/BatchImportPreviewDialog.vue';
import {
  asTransferErrorMessage,
  batchGroupSummary,
  mountTransferModal,
  NEW_IMPORT_BATCH,
  withModalSubmitting,
} from '../transfer/helpers';
import type {
  BatchCreateResponse,
  BatchImportPreviewOptions,
  BatchPreviewFormState,
  BatchPreviewGroup,
  BatchScanFile,
  BatchScanGroup,
  BatchScanResult,
  CreatedBatchEntry,
} from '../transfer/types';
import { batchState, profileState } from './state';
import { toast, taskProgress } from './common';
import { actualBatchId, refreshEntries } from './filters';
import { isBatchReimbursed } from './entries';
import { mkBtn } from './modal';
import { openProfileManager } from './profiles';
import { openEntryDetail } from './detail';
import {
  autoBindMaterialInfos,
  cleanupDroppedPaths,
  type AutoBindResult,
} from './drop';

export type {
  BatchImportPreviewOptions,
  BatchScanFile,
  BatchScanGroup,
  BatchScanResult,
};
export { batchGroupSummary };

// ------------------------------------------------------------------ 批量导入
export async function openBatchImport(): Promise<void> {
  if (!profileState.currentProfileId) {
    toast('请先创建报账人', 'err');
    openProfileManager(true);
    return;
  }
  const { modal: dialog } = mountTransferModal({
    title: '批量导入',
    component: BatchImportChoiceDialog,
    props: {
      onChooseFolder: () => {
        dialog.close();
        void openBatchImportFromFolder();
      },
      onChooseFiles: () => {
        dialog.close();
        void openBatchImportFromFiles();
      },
    },
    footer: (getModal) => [mkBtn('取消', 'ghost', () => getModal().close())],
  });
}

async function scanAndPreview(
  progressText: string,
  scanFn: () => Promise<BatchScanResult>,
  sourceLabel: string,
): Promise<void> {
  const progress = taskProgress(progressText);
  try {
    const scan = await scanFn();
    openBatchImportPreview(scan, sourceLabel);
  } catch (e) {
    toast('扫描失败：' + asTransferErrorMessage(e), 'err');
  } finally {
    progress.close();
  }
}

export async function openBatchImportFromFolder(): Promise<void> {
  let picked: { path?: string } | null | undefined;
  try { picked = await Api.pickFolder(); } catch (e) { toast(asTransferErrorMessage(e), 'err'); return; }
  const folder = picked && picked.path;
  if (!folder) return;
  await scanAndPreview(
    '正在扫描文件夹中的发票和 XML…',
    () => Api.scanFolder(folder) as Promise<BatchScanResult>,
    folder,
  );
}

export async function openBatchImportFromFiles(): Promise<void> {
  let picked: { paths?: string[] } | null | undefined;
  try { picked = await Api.pickFiles(true); } catch (e) { toast(asTransferErrorMessage(e), 'err'); return; }
  const paths = (picked && picked.paths) || [];
  if (!paths.length) return;
  await scanAndPreview(
    `正在扫描 ${paths.length} 个发票文件…`,
    () => Api.scanFiles(paths) as Promise<BatchScanResult>,
    `${paths.length} 个文件`,
  );
}

export function openBatchImportPreview(
  scan: BatchScanResult,
  sourceLabel?: string,
  options: BatchImportPreviewOptions = {},
): void {
  const initialGroups: BatchPreviewGroup[] = scan.groups.map((g) => ({
    key: g.key,
    label: g.label,
    selected: g.selected !== false,
    created: false,
    error: '',
    existingEntryId: '',
    existingBatchReimbursed: false,
    existingBatchReimbDate: '',
    warnings: g.warnings || [],
    files: g.files.map((f) => ({ ...f })),
  }));
  const ungrouped = scan.ungrouped || [];
  const ignored = scan.ignored || [];
  const pendingMaterialInfos = options.pendingMaterialInfos || [];
  const activeBatches = batchState.batches.filter((batch) => !batch.archived && !isBatchReimbursed(batch));
  const currentBatchId = actualBatchId();
  const currentBatchObj = currentBatchId ? batchState.batches.find((batch) => batch.id === currentBatchId) : null;
  const focusedReimbursed = !!(currentBatchObj && isBatchReimbursed(currentBatchObj));
  const initialProfileId = profileState.currentProfileId || profileState.profiles[0]?.id || '';
  const initialBatchId = activeBatches.some((batch) => batch.id === currentBatchId) ? currentBatchId : '';
  if (focusedReimbursed) {
    toast('当前批次已报销锁定，新导入条目已放入「未进批次」');
  }

  const allPreviewPaths = (): string[] => options.cleanupPaths || [
    ...initialGroups.flatMap((g) => g.files.map((f) => f.path)),
    ...ungrouped.map((f) => f.path),
    ...ignored.map((f) => f.path),
    ...pendingMaterialInfos.map((f) => f.path),
  ];
  let cleanupOnClose = allPreviewPaths;
  const createdEntries: CreatedBatchEntry[] = [];
  let resolvedBatchId = '';
  let resolvedBatchName = '';
  const submitState = { submitting: false };
  let primaryBtn: HTMLButtonElement | null = null;

  const assignCreatedEntriesToBatch = async (
    form: BatchPreviewFormState,
    progress: ReturnType<typeof taskProgress>,
  ): Promise<void> => {
    const ids = createdEntries.map((entry) => entry.entry_id || entry.id || '').filter(Boolean);
    if (!ids.length || !form.batchId) return;
    if (form.batchId === NEW_IMPORT_BATCH && !form.newBatchName.trim()) {
      throw new Error('请填写新批次名称');
    }
    progress.update('正在设置报账批次…');
    if (form.batchId === NEW_IMPORT_BATCH) {
      if (!resolvedBatchId) {
        const batch = await Api.createBatch(form.newBatchName.trim(), '', ids);
        resolvedBatchId = batch.id;
        resolvedBatchName = batch.name;
      } else {
        await Api.setEntriesBatch(ids, resolvedBatchId);
      }
      return;
    }
    await Api.setEntriesBatch(ids, form.batchId);
    resolvedBatchId = form.batchId;
    resolvedBatchName = activeBatches.find((batch) => batch.id === form.batchId)?.name || '';
  };

  const finishCreatedEntries = async (
    form: BatchPreviewFormState,
    progress: ReturnType<typeof taskProgress>,
  ): Promise<void> => {
    await assignCreatedEntriesToBatch(form, progress);
    if (pendingMaterialInfos.length) progress.update('正在识别并匹配随附材料…');
    const bind: Pick<AutoBindResult, 'auto' | 'manual'> = pendingMaterialInfos.length && createdEntries.length
      ? await autoBindMaterialInfos(pendingMaterialInfos, createdEntries)
      : { auto: [], manual: [] };
    const manualPaths = new Set((bind.manual || []).map((f) => f.path));
    const cleanupNow = allPreviewPaths().filter((p) => !manualPaths.has(p));
    cleanupOnClose = () => [];
    await cleanupDroppedPaths(cleanupNow);
    await refreshEntries();
    dialog.close();
    if (bind.auto && bind.auto.length) {
      toast(`已创建 ${createdEntries.length} 条${resolvedBatchName ? `到「${resolvedBatchName}」` : ''}，并绑定 ${bind.auto.length} 份材料`, 'ok');
    } else {
      toast(`已创建 ${createdEntries.length} 条${resolvedBatchName ? `到「${resolvedBatchName}」` : ''}`, 'ok');
    }
  };

  const { modal: dialog, instance, body } = mountTransferModal<{
    getFormState: () => BatchPreviewFormState;
    focusNewBatchName: () => void;
    applySubmitResult: (response: BatchCreateResponse, submittedKeys: Set<string>) => void;
  }>({
    title: '确认导入',
    wide: true,
    guard: () => !submitState.submitting,
    component: BatchImportPreviewDialog,
    props: {
      scan,
      initialGroups,
      ungrouped,
      ignored,
      pendingMaterialInfos,
      activeBatches,
      initialProfileId,
      initialBatchId,
      sourceLabel,
      qrReport: options.qrReport || null,
      onOpenExisting: (entryId: string) => {
        openEntryDetail(entryId).catch((e) => toast(asTransferErrorMessage(e), 'err'));
      },
      onRetryQrPreview: (retryScan: BatchScanResult, label: string, paths: string[]) => {
        openBatchImportPreview(retryScan, label, { cleanupPaths: paths });
      },
    },
    onClose: () => cleanupDroppedPaths(cleanupOnClose()),
    footer: (getModal) => {
      primaryBtn = mkBtn('创建选中条目', 'primary', () => {
        void withModalSubmitting(submitState, primaryBtn, body, async () => {
          const form = instance.getFormState();
          if (form.batchId === NEW_IMPORT_BATCH && !form.newBatchName.trim()) {
            toast('请填写新批次名称', 'err');
            instance.focusNewBatchName();
            return;
          }
          const payload = form.groups
            .filter((g) => g.selected && !g.created)
            .map((g) => ({ key: g.key, label: g.label, files: g.files.map((f) => ({ path: f.path, type: f.type })) }));
          body.inert = true;
          if (!payload.length) {
            if (!createdEntries.length) { toast('没有可创建的分组', 'err'); return; }
            const progress = taskProgress('正在完成已创建条目的材料处理…');
            try { await finishCreatedEntries(form, progress); }
            catch (e) { toast(asTransferErrorMessage(e), 'err'); }
            finally { progress.close(); }
            return;
          }
          const progress = taskProgress(`正在创建 ${payload.length} 个报账条目…`);
          try {
            const r = (await Api.batchCreateEntries(
              form.profileId,
              payload,
              '',
              form.schemeId,
              form.batchId === NEW_IMPORT_BATCH ? null : form.batchId || null,
            )) as BatchCreateResponse;
            createdEntries.push(...(r.created_entries || []));
            instance.applySubmitResult(r, new Set(payload.map((item) => item.key)));
            await refreshEntries();
            if (r.failed && r.failed.length) {
              if (createdEntries.length && primaryBtn) {
                primaryBtn.textContent = '完成已创建条目';
              }
              const detail = r.failed.length === 1
                ? `${r.created ? `已创建 ${r.created} 条；` : ''}未创建：${r.failed[0].error}`
                : `有 ${r.failed.length} 组未创建，请查看标红原因`;
              toast(detail, 'err');
              return;
            }
            await finishCreatedEntries(form, progress);
          } catch (e) {
            toast(asTransferErrorMessage(e), 'err');
          } finally {
            progress.close();
          }
        });
      }) as HTMLButtonElement;
      return [
        mkBtn('取消', 'ghost', async () => {
          if (submitState.submitting) return;
          cleanupOnClose = () => [];
          await cleanupDroppedPaths(allPreviewPaths());
          getModal().close();
        }),
        primaryBtn,
      ];
    },
  });
}
