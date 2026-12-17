import { computed, reactive, ref, watch, type Ref } from 'vue';
import { Api } from '../api';
import {
  baseName,
  cleanupDroppedPaths,
  droppedFilesToPaths,
  handleSecondaryLaunch,
  PendingLaunchFiles,
  taskProgress,
  toast,
} from '../app';
import { profileState } from '../workspace/state';
import {
  applyBatchInspection,
  BindleBatch,
  buildBatchFooterState,
  buildBatchReportSummary,
  fetchBindleLookups,
  isSelectableBatchRow,
  refreshWorkspaceAfterBindleImport,
  sortBindleBatches,
} from './helpers';
import type {
  BindleBatchActions,
  BindleBatchDestMode,
  BindleBatchFooterState,
  BindleBatchRecord,
  BindleBatchReport,
  BindleBatchRow,
  BindleBatchRowState,
  BindleImportOptions,
  BindleImportPreviewOptions,
  BindleImportResult,
  BindleInspection,
  BindlePreviewDefaults,
  SchemeRecord,
} from './types';

export interface UseBindleBatchImportProps {
  initialPaths: string[];
  initialBatches: BindleBatchRecord[];
  initialTags: string[];
  initialScheme: string;
  schemes: SchemeRecord[];
  cleanupSet: Set<string>;
  onFooterUpdate: (state: BindleBatchFooterState) => void;
  onOpenPreview: (
    path: string,
    insp: BindleInspection,
    options: BindleImportPreviewOptions,
  ) => Promise<void>;
  onRequestCloseDialog: () => void;
  onRegisterActions: (actions: BindleBatchActions) => void;
}

export interface BindleBatchTemplateRefs {
  rootRef: Ref<HTMLElement | null>;
  optionsPanelRef: Ref<{
    focusBatchSelect: () => void;
    focusNewBatchInput: () => void;
  } | null>;
}

function makeBatchRow(path: string): BindleBatchRow {
  return {
    path,
    displayName: baseName(path),
    displayDir: '',
    state: 'checking',
    checked: false,
    userToggled: false,
    insp: null,
    summary: null,
    reviewReasons: [],
    duplicateOf: '',
    duplicateImported: false,
    overlapCount: 0,
    progressText: '',
    resultMessage: '',
    errorMessage: '',
  };
}

function hasDraggedFiles(dt: DataTransfer | null): boolean {
  return Boolean(dt && Array.from(dt.types || []).includes('Files'));
}

function drainPendingLaunch(): void {
  if (
    typeof PendingLaunchFiles !== 'undefined' &&
    PendingLaunchFiles.length &&
    typeof handleSecondaryLaunch === 'function'
  ) {
    setTimeout(() => {
      void handleSecondaryLaunch();
    }, 0);
  }
}

export function useBindleBatchImport(
  props: UseBindleBatchImportProps,
  templateRefs: BindleBatchTemplateRefs,
) {
  const { rootRef, optionsPanelRef } = templateRefs;

  const batches = ref<BindleBatchRecord[]>(sortBindleBatches(props.initialBatches));
  const tags = ref<string[]>([...props.initialTags]);
  const selectedScheme = ref<string>(
    props.initialScheme ||
      profileState.scheme?.id ||
      (props.schemes.length > 1 ? props.schemes[0]?.id : '') ||
      '',
  );
  const destMode = ref<BindleBatchDestMode>('none');
  const batchId = ref<string>(batches.value[0]?.id || '');
  const newBatchName = ref<string>('');
  const moveExisting = ref<boolean>(false);
  const tag = ref<string>('');
  const isDragover = ref<boolean>(false);

  const closed = ref<boolean>(false);
  const importing = ref<boolean>(false);
  const previewOpen = ref<boolean>(false);
  const inspecting = ref<boolean>(false);
  let inspectToken = 0;
  const cancelRequested = ref<boolean>(false);
  const hideDone = ref<boolean>(false);
  const runProgress = ref<{ current: number; total: number } | null>(null);
  const lastReport = ref<BindleBatchReport | null>(null);
  // 新建批次在同一次批量导入（含后续重试）中跨多个包复用同一个新建批次 ID。
  let createdNewBatch = { name: '', id: '' };

  const rows = reactive<BindleBatchRow[]>(
    [...new Set((props.initialPaths || []).filter(Boolean))].map(makeBatchRow),
  );

  function recomputeRowsAnalysis(): void {
    if (closed.value) return;
    const info = BindleBatch.disambiguatePaths(rows.map((r) => r.path));
    rows.forEach((row, idx) => {
      row.displayName = info[idx].name;
      row.displayDir = info[idx].dir;
    });
    BindleBatch.analyzeRows(rows);
  }

  recomputeRowsAnalysis();

  const isBusy = computed(() => importing.value || previewOpen.value);
  const selectableRows = computed(() => rows.filter(isSelectableBatchRow));
  const selectedRows = computed(() => selectableRows.value.filter((r) => r.checked));
  const doneCount = computed(() => rows.filter((r) => r.state === 'done').length);
  const reviewCount = computed(() => rows.filter((r) => r.state === 'review').length);
  const errorCount = computed(
    () => rows.filter((r) => r.state === 'error' || r.state === 'failed').length,
  );
  const checkingCount = computed(() => rows.filter((r) => r.state === 'checking').length);
  const allDone = computed(() => rows.length > 0 && rows.every((row) => row.state === 'done'));
  const canToggleDone = computed(
    () => doneCount.value > 0 && doneCount.value < rows.length,
  );

  const batchTotals = computed(() => {
    let totalEntries = 0;
    let totalNew = 0;
    let totalMerge = 0;
    let totalAmount = 0;
    let hasAmount = false;
    for (const row of rows) {
      if (!row.summary) continue;
      totalEntries += row.summary.entryCount;
      totalNew += row.summary.newCount;
      totalMerge += row.summary.mergeCount;
      if (row.summary.hasAmount) {
        totalAmount += row.summary.totalAmount;
        hasAmount = true;
      }
    }
    return { totalEntries, totalNew, totalMerge, totalAmount, hasAmount };
  });

  const selectionCountText = computed(() => {
    if (!rows.length) return '尚未添加绑定包';
    const selNew = selectedRows.value.reduce((sum, r) => sum + (r.summary?.newCount || 0), 0);
    const selMerge = selectedRows.value.reduce((sum, r) => sum + (r.summary?.mergeCount || 0), 0);
    const estParts = [
      selNew ? `新增 ${selNew} 条` : '',
      selMerge ? `补充 ${selMerge} 条` : '',
    ].filter(Boolean);
    return `已选 ${selectedRows.value.length} / ${rows.length} 个包${estParts.length ? ` · 预计${estParts.join('、')}` : ''}`;
  });

  const reportSummaryText = computed(() =>
    buildBatchReportSummary(
      lastReport.value,
      reviewCount.value,
      rows.filter((r) => r.state === 'failed').length,
    ),
  );

  function populateBatches(nextBatches: BindleBatchRecord[]): void {
    const sorted = sortBindleBatches(nextBatches);
    const prevValue = batchId.value;
    batches.value = sorted;
    if (prevValue && sorted.some((b) => b.id === prevValue)) {
      batchId.value = prevValue;
    } else {
      batchId.value = sorted[0]?.id || '';
    }
    if (!sorted.length && destMode.value === 'existing') {
      destMode.value = 'none';
    }
  }

  async function refreshLookups(): Promise<void> {
    try {
      const lookups = await fetchBindleLookups(batches.value, tags.value);
      if (closed.value) return;
      populateBatches(lookups.batches);
      tags.value = [...lookups.tags];
      recomputeRowsAnalysis();
    } catch {
      /* 保留已有批次和标签缓存 */
    }
  }

  async function inspectRows(
    targets: BindleBatchRow[],
    { preserveChecked = false } = {},
  ): Promise<void> {
    const targetSet = new Set(targets || []);
    const queue = rows.filter(
      (r) =>
        (targetSet.has(r) || r.state === 'checking') &&
        r.state !== 'done' &&
        r.state !== 'importing',
    );
    if (!queue.length) return;
    const token = ++inspectToken;
    inspecting.value = true;
    for (const row of queue) {
      if (!preserveChecked) row.state = 'checking';
    }
    recomputeRowsAnalysis();
    try {
      for (const row of queue) {
        if (
          closed.value ||
          token !== inspectToken ||
          !rows.includes(row) ||
          row.state === 'done'
        ) {
          return;
        }
        try {
          const insp = (await Api.inspectBindle(
            row.path,
            selectedScheme.value || profileState.scheme?.id,
          )) as BindleInspection;
          if (
            closed.value ||
            token !== inspectToken ||
            !rows.includes(row) ||
            (row.state as BindleBatchRowState) === 'done'
          ) {
            return;
          }
          applyBatchInspection(row, insp, { preserveChecked });
        } catch (e) {
          if (closed.value || token !== inspectToken || !rows.includes(row)) {
            return;
          }
          row.insp = null;
          row.summary = null;
          row.reviewReasons = [];
          row.state = 'error';
          row.checked = false;
          row.errorMessage = (e as Error).message || '无法读取绑定包';
        }
        recomputeRowsAnalysis();
      }
    } finally {
      if (token === inspectToken) {
        inspecting.value = false;
        recomputeRowsAnalysis();
      }
    }
  }

  function currentPreviewDefaults(): BindlePreviewDefaults {
    const mode = destMode.value;
    return {
      batchMode: mode,
      batchId: mode === 'existing' ? batchId.value : '',
      batchName: mode === 'new' ? newBatchName.value.trim() : '',
      moveExisting: mode !== 'none' && moveExisting.value,
      tag: tag.value.trim(),
    };
  }

  async function openRowPreview(row: BindleBatchRow): Promise<void> {
    if (isBusy.value || row.state === 'done' || row.state === 'checking') return;
    previewOpen.value = true;
    let importedInPreview = false;
    try {
      const insp = await Api.inspectBindle(
        row.path,
        selectedScheme.value || profileState.scheme?.id,
      );
      if (closed.value) return;
      await props.onOpenPreview(row.path, insp, {
        defaults: currentPreviewDefaults(),
        onImported: (result: BindleImportResult) => {
          importedInPreview = true;
          row.state = 'done';
          row.checked = false;
          row.resultMessage = result.message || '已导入';
          if (lastReport.value) {
            lastReport.value.importedPackages += 1;
            lastReport.value.entriesNew += Number(result.imported || 0);
            lastReport.value.entriesUpdated += Number(result.updated || 0);
          }
          recomputeRowsAnalysis();
        },
        onClose: () => {
          previewOpen.value = false;
          if (closed.value) return;
          recomputeRowsAnalysis();
          if (importedInPreview) {
            void refreshLookups();
            const remaining = rows.filter(
              (r) => r.state !== 'done' && r.state !== 'failed' && r.state !== 'error',
            );
            if (remaining.length) {
              void inspectRows(remaining, { preserveChecked: true });
            }
          }
          drainPendingLaunch();
        },
      });
    } catch (e) {
      previewOpen.value = false;
      row.state = 'error';
      row.checked = false;
      row.errorMessage = (e as Error).message || '无法打开预览';
      recomputeRowsAnalysis();
    }
  }

  function retryRowCheck(row: BindleBatchRow): void {
    if (isBusy.value || inspecting.value) return;
    void inspectRows([row]);
  }

  function removeRow(row: BindleBatchRow): void {
    if (isBusy.value || row.state === 'done') return;
    const idx = rows.indexOf(row);
    if (idx >= 0) rows.splice(idx, 1);
    if (props.cleanupSet.has(row.path) && !rows.some((r) => r.path === row.path)) {
      props.cleanupSet.delete(row.path);
      if (typeof cleanupDroppedPaths === 'function') {
        void cleanupDroppedPaths([row.path]);
      }
    }
    recomputeRowsAnalysis();
  }

  function toggleRowCheck(row: BindleBatchRow, checked: boolean): void {
    row.checked = checked;
    row.userToggled = true;
    recomputeRowsAnalysis();
  }

  function toggleSelectAll(checked: boolean): void {
    for (const row of rows) {
      if (!isSelectableBatchRow(row)) continue;
      row.checked = checked;
      row.userToggled = true;
    }
    recomputeRowsAnalysis();
  }

  function clearSelection(): void {
    for (const row of rows) {
      if (!isSelectableBatchRow(row)) continue;
      row.checked = false;
      row.userToggled = true;
    }
    recomputeRowsAnalysis();
  }

  function addPaths(paths: string[], stagedPaths: string[] = []): number {
    if (closed.value || isBusy.value) return 0;
    for (const staged of stagedPaths || []) props.cleanupSet.add(staged);
    const existing = new Set(rows.map((r) => r.path));
    const added: BindleBatchRow[] = [];
    let skipped = 0;
    for (const raw of paths || []) {
      const p = String(raw || '').trim();
      if (!p) continue;
      if (existing.has(p)) {
        skipped += 1;
        continue;
      }
      existing.add(p);
      const row = makeBatchRow(p);
      rows.push(row);
      added.push(row);
    }
    if (skipped && !added.length) {
      toast('所选绑定包已在列表中', 'ok');
    } else if (skipped) {
      toast(`已添加 ${added.length} 个绑定包，跳过 ${skipped} 个重复路径`, 'ok');
    }
    recomputeRowsAnalysis();
    if (added.length) void inspectRows(added);
    return added.length;
  }

  async function addFilesFromPicker(): Promise<void> {
    if (isBusy.value) return;
    try {
      const res = await Api.pickFiles(true, ['绑定包 (*.tidoc)']);
      if (res?.paths?.length) addPaths(res.paths);
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  }

  async function importSelected(): Promise<void> {
    if (isBusy.value || inspecting.value) return;
    const queue = rows.filter((row) => isSelectableBatchRow(row) && row.checked);
    if (!queue.length) return;

    const mode = destMode.value;
    const chosenBatchId = mode === 'existing' ? batchId.value : '';
    const chosenBatchName = mode === 'new' ? newBatchName.value.trim() : '';
    if (mode === 'existing' && !chosenBatchId) {
      toast('请选择报账批次', 'err');
      optionsPanelRef.value?.focusBatchSelect();
      return;
    }
    if (mode === 'new' && !chosenBatchName) {
      toast('请填写新批次名称', 'err');
      optionsPanelRef.value?.focusNewBatchInput();
      return;
    }
    const moveEx = mode !== 'none' && moveExisting.value;
    const trimmedTag = tag.value.trim();
    const scheme = selectedScheme.value || profileState.scheme?.id || '';
    const selectedBatchObj =
      mode === 'existing' ? batches.value.find((b) => b.id === chosenBatchId) : null;

    importing.value = true;
    cancelRequested.value = false;
    lastReport.value = null;
    runProgress.value = { current: 0, total: queue.length };
    let importedPackages = 0;
    let entriesNew = 0;
    let entriesUpdated = 0;
    let intoArchived = false;
    let processedCount = 0;
    recomputeRowsAnalysis();

    try {
      for (let i = 0; i < queue.length; i += 1) {
        if (cancelRequested.value || closed.value) break;
        const row = queue[i];
        runProgress.value = { current: i + 1, total: queue.length };
        row.state = 'importing';
        row.progressText = '正在核对…';
        recomputeRowsAnalysis();
        try {
          const insp = await Api.inspectBindle(row.path, scheme);
          if (closed.value) break;
          row.insp = insp;
          row.summary = BindleBatch.summarize(insp);
          const reasons = BindleBatch.reviewReasons(insp);
          row.reviewReasons = reasons;
          if (!insp.entries?.length) {
            row.state = 'empty';
            row.checked = false;
            processedCount += 1;
            recomputeRowsAnalysis();
            continue;
          }
          if (reasons.length) {
            row.state = 'review';
            row.checked = false;
            processedCount += 1;
            recomputeRowsAnalysis();
            continue;
          }
          row.progressText = '正在写入条目和材料…';
          recomputeRowsAnalysis();

          const importOptions: Partial<BindleImportOptions> = {
            scheme_id: scheme,
            tags: trimmedTag ? [trimmedTag] : [],
            move_existing_entries: moveEx,
          };
          if (mode === 'existing') {
            importOptions.batch_id = chosenBatchId;
          } else if (mode === 'new') {
            if (createdNewBatch.id && createdNewBatch.name === chosenBatchName) {
              importOptions.batch_id = createdNewBatch.id;
            } else {
              importOptions.batch_name = chosenBatchName;
            }
          }

          const result = (await Api.importBindle(
            row.path,
            profileState.currentProfileId || '',
            false,
            importOptions,
          )) as BindleImportResult;
          if (result.tampered?.length) {
            row.state = 'review';
            row.reviewReasons = ['完整性校验未通过'];
            row.checked = false;
            processedCount += 1;
            recomputeRowsAnalysis();
            continue;
          }
          if (mode === 'new' && result.batch_id && createdNewBatch.name !== chosenBatchName) {
            createdNewBatch = { name: chosenBatchName, id: result.batch_id };
          }
          row.state = 'done';
          row.checked = false;
          row.resultMessage = result.message || '已导入';
          importedPackages += 1;
          entriesNew += Number(result.imported || 0);
          entriesUpdated += Number(result.updated || 0);
          if (
            selectedBatchObj?.archived &&
            (result.batch_id ||
              result.imported ||
              (moveEx && (result.updated || result.skipped?.length)))
          ) {
            intoArchived = true;
          }
          processedCount += 1;
          recomputeRowsAnalysis();
        } catch (e) {
          row.state = 'failed';
          row.checked = true;
          row.errorMessage = (e as Error).message || '导入失败';
          processedCount += 1;
          recomputeRowsAnalysis();
        }
      }
      lastReport.value = {
        stopped: cancelRequested.value,
        importedPackages,
        entriesNew,
        entriesUpdated,
        intoArchived,
        remainingSelected: Math.max(0, queue.length - processedCount),
      };
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      importing.value = false;
      cancelRequested.value = false;
      runProgress.value = null;
      if (importedPackages > 0) {
        try {
          await refreshWorkspaceAfterBindleImport();
        } catch (e) {
          toast((e as Error).message, 'err');
        }
      }
      if (!closed.value) {
        if (importedPackages > 0) {
          await refreshLookups();
          const remaining = rows.filter((r) =>
            ['ready', 'unchanged', 'duplicate', 'review'].includes(r.state),
          );
          if (remaining.length) {
            await inspectRows(remaining, { preserveChecked: true });
          }
        }
        recomputeRowsAnalysis();
        drainPendingLaunch();
      }
    }
  }

  function onDragOver(ev: DragEvent): void {
    if (!hasDraggedFiles(ev.dataTransfer)) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (!isBusy.value) isDragover.value = true;
  }

  function onDragLeave(ev: DragEvent): void {
    if (!rootRef.value?.contains(ev.relatedTarget as Node | null)) {
      isDragover.value = false;
    }
  }

  async function onDrop(ev: DragEvent): Promise<void> {
    if (!ev.dataTransfer?.files?.length) return;
    ev.preventDefault();
    ev.stopPropagation();
    isDragover.value = false;
    if (isBusy.value) {
      toast('正在处理中，请稍后再添加绑定包', 'err');
      return;
    }
    const files = [...ev.dataTransfer.files];
    const progress = taskProgress('正在读取拖入的绑定包…');
    let staged: string[] = [];
    try {
      staged = await droppedFilesToPaths(files, { dropped: true });
      const valid = staged.filter((p) => String(p || '').toLowerCase().endsWith('.tidoc'));
      if (valid.length !== staged.length) {
        await cleanupDroppedPaths(staged);
        toast('批量导入窗口仅支持添加 .tidoc 绑定包', 'err');
        return;
      }
      addPaths(valid, valid);
    } catch (e) {
      if (staged.length) await cleanupDroppedPaths(staged);
      toast((e as Error).message || '读取拖入文件失败', 'err');
    } finally {
      progress.close();
    }
  }

  function onNewBatchInput(): void {
    if (newBatchName.value.trim() !== createdNewBatch.name) {
      createdNewBatch = { name: '', id: '' };
    }
  }

  function onSchemeChange(nextScheme: string): void {
    selectedScheme.value = nextScheme || '';
    const targets = rows.filter((r) => r.state !== 'done' && r.state !== 'importing');
    void inspectRows(targets);
  }

  const footerState = computed<BindleBatchFooterState>(() =>
    buildBatchFooterState({
      importing: importing.value,
      cancelRequested: cancelRequested.value,
      runProgress: runProgress.value,
      checkingCount: checkingCount.value,
      allDone: allDone.value,
      doneCount: doneCount.value,
      reviewCount: reviewCount.value,
      errorCount: errorCount.value,
      previewOpen: previewOpen.value,
      selectedRows: selectedRows.value,
    }),
  );

  watch(
    footerState,
    (next) => {
      if (!closed.value) props.onFooterUpdate(next);
    },
    { immediate: true, flush: 'sync' },
  );

  watch(canToggleDone, (can) => {
    if (!can) hideDone.value = false;
  });

  function handleCloseClick(): void {
    if (importing.value) {
      cancelRequested.value = true;
      return;
    }
    if (!previewOpen.value) props.onRequestCloseDialog();
  }

  function handleRunClick(): void {
    if (allDone.value) {
      props.onRequestCloseDialog();
      return;
    }
    void importSelected();
  }

  function markClosed(): void {
    closed.value = true;
    inspectToken += 1;
  }

  function startInitialInspect(): void {
    void refreshLookups();
    void inspectRows(rows);
  }

  props.onRegisterActions({
    isBusy: () => isBusy.value,
    addPaths,
    handleCloseClick,
    handleRunClick,
    markClosed,
    startInitialInspect,
  });

  return {
    batches,
    tags,
    selectedScheme,
    destMode,
    batchId,
    newBatchName,
    moveExisting,
    tag,
    isDragover,
    inspecting,
    hideDone,
    lastReport,
    rows,
    isBusy,
    selectableRows,
    selectedRows,
    doneCount,
    checkingCount,
    canToggleDone,
    batchTotals,
    selectionCountText,
    reportSummaryText,
    openRowPreview,
    retryRowCheck,
    removeRow,
    toggleRowCheck,
    toggleSelectAll,
    clearSelection,
    addFilesFromPicker,
    onDragOver,
    onDragLeave,
    onDrop,
    onNewBatchInput,
    onSchemeChange,
  };
}
