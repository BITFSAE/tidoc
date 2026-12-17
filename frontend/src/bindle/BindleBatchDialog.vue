<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  reactive,
  ref,
  watch,
} from 'vue';
import { Api } from '../api';
import {
  baseName,
  cleanupDroppedPaths,
  droppedFilesToPaths,
  enhanceNativeSelects,
  fmtMoney,
  handleSecondaryLaunch,
  loadBatches,
  loadProfiles,
  PendingLaunchFiles,
  refreshEntries,
  refreshTagOptions,
  State,
  taskProgress,
  toast,
} from '../app';
import {
  BindleBatch,
  bindleBatchOptionLabel,
  sortBindleBatches,
} from './helpers';
import type {
  BindleBatchActions,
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
  BindleWindowGlobals,
} from './types';

const props = defineProps<{
  initialPaths: string[];
  initialBatches: BindleBatchRecord[];
  initialTags: string[];
  initialScheme: string;
  schemeChooserHtml: string;
  cleanupSet: Set<string>;
  onFooterUpdate: (state: BindleBatchFooterState) => void;
  onOpenPreview: (
    path: string,
    insp: BindleInspection,
    options: BindleImportPreviewOptions,
  ) => Promise<void>;
  onRequestCloseDialog: () => void;
  onRegisterActions: (actions: BindleBatchActions) => void;
}>();

const closeIconHtml =
  (window as unknown as BindleWindowGlobals).TidocIcons?.icon('close', 13) ||
  '×';

const STATE_META: Record<BindleBatchRowState, { label: string; cls: string }> =
  {
    checking: { label: '检查中', cls: 'is-muted' },
    ready: { label: '可导入', cls: 'is-ready' },
    unchanged: { label: '已有·无变化', cls: 'is-muted' },
    duplicate: { label: '重复包', cls: 'is-warn' },
    review: { label: '需核对', cls: 'is-warn' },
    empty: { label: '无条目', cls: 'is-muted' },
    error: { label: '无法读取', cls: 'is-error' },
    importing: { label: '导入中', cls: 'is-working' },
    done: { label: '已导入', cls: 'is-done' },
    failed: { label: '未导入', cls: 'is-error' },
  };

const rootRef = ref<HTMLElement | null>(null);
const schemeWrapRef = ref<HTMLElement | null>(null);
const batchSelectRef = ref<HTMLSelectElement | null>(null);
const newBatchInputRef = ref<HTMLInputElement | null>(null);
let schemeSelectEl: HTMLSelectElement | null = null;

const batches = ref<BindleBatchRecord[]>(
  sortBindleBatches(props.initialBatches),
);
const tags = ref<string[]>([...props.initialTags]);
const selectedScheme = ref<string>(props.initialScheme);
const destMode = ref<'none' | 'existing' | 'new'>('none');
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

function makeRow(path: string): BindleBatchRow {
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

const rows = reactive<BindleBatchRow[]>(
  [...new Set((props.initialPaths || []).filter(Boolean))].map(makeRow),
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
const selectableRow = (row: BindleBatchRow): boolean =>
  ['ready', 'unchanged', 'duplicate', 'failed'].includes(row.state);
const allDone = computed(
  () => rows.length > 0 && rows.every((row) => row.state === 'done'),
);
const selectableRows = computed(() => rows.filter(selectableRow));
const selectedRows = computed(() =>
  selectableRows.value.filter((r) => r.checked),
);
const doneCount = computed(
  () => rows.filter((r) => r.state === 'done').length,
);
const reviewCount = computed(
  () => rows.filter((r) => r.state === 'review').length,
);
const errorCount = computed(
  () =>
    rows.filter((r) => r.state === 'error' || r.state === 'failed').length,
);
const checkingCount = computed(
  () => rows.filter((r) => r.state === 'checking').length,
);
const canToggleDone = computed(
  () => doneCount.value > 0 && doneCount.value < rows.length,
);

const selectedBatchArchived = computed(() => {
  if (destMode.value !== 'existing') return false;
  const found = batches.value.find((b) => b.id === batchId.value);
  return Boolean(found?.archived);
});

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
  const selNew = selectedRows.value.reduce(
    (sum, r) => sum + (r.summary?.newCount || 0),
    0,
  );
  const selMerge = selectedRows.value.reduce(
    (sum, r) => sum + (r.summary?.mergeCount || 0),
    0,
  );
  const estParts = [
    selNew ? `新增 ${selNew} 条` : '',
    selMerge ? `补充 ${selMerge} 条` : '',
  ].filter(Boolean);
  return `已选 ${selectedRows.value.length} / ${rows.length} 个包${estParts.length ? ` · 预计${estParts.join('、')}` : ''}`;
});

const reportSummaryText = computed(() => {
  if (!lastReport.value) return '';
  const summaryParts: string[] = [];
  if (lastReport.value.importedPackages) {
    const entryBits: string[] = [];
    if (lastReport.value.entriesNew) {
      entryBits.push(`新增 ${lastReport.value.entriesNew} 条`);
    }
    if (lastReport.value.entriesUpdated) {
      entryBits.push(`补充 ${lastReport.value.entriesUpdated} 条`);
    }
    summaryParts.push(
      `已导入 ${lastReport.value.importedPackages} 个包${entryBits.length ? `（${entryBits.join('、')}）` : ''}`,
    );
  }
  if (reviewCount.value) {
    summaryParts.push(`${reviewCount.value} 个需单包预览`);
  }
  const remainingFailed = rows.filter((r) => r.state === 'failed').length;
  if (remainingFailed) summaryParts.push(`${remainingFailed} 个未导入`);
  if (lastReport.value.stopped && lastReport.value.remainingSelected) {
    summaryParts.push(`剩余 ${lastReport.value.remainingSelected} 个已暂停`);
  }
  return `${summaryParts.join('；') || '未执行导入'}。`;
});

function stateMeta(state: BindleBatchRowState): { label: string; cls: string } {
  return STATE_META[state] || STATE_META.ready;
}

function rowSummaryText(row: BindleBatchRow): string {
  if (row.state === 'checking') return '正在核对完整性与本机条目…';
  if (row.state === 'error') return row.displayDir ? `位于 ${row.displayDir}` : '';
  const s = row.summary;
  if (!s) return '';
  if (!s.entryCount) return '0 条';
  const parts = [`${s.entryCount} 条`];
  if (s.profiles.length) {
    const shown =
      s.profiles.slice(0, 2).join('、') +
      (s.profiles.length > 2 ? ` 等 ${s.profiles.length} 人` : '');
    parts.push(shown);
  }
  if (s.attachmentCount) parts.push(`${s.attachmentCount} 份材料`);
  return parts.join(' · ');
}

function rowDetailText(row: BindleBatchRow): string {
  if (row.state === 'checking') return '读取中…';
  if (row.state === 'importing') return row.progressText || '正在导入…';
  if (row.state === 'done') return row.resultMessage || '已导入';
  if (row.state === 'failed') return row.errorMessage || '导入失败';
  if (row.state === 'error') return row.errorMessage || '无法读取该绑定包';
  if (row.state === 'empty') return '包内没有条目，无需导入';
  if (row.state === 'review') {
    return (row.reviewReasons || []).join('；') || '请打开单包预览核对';
  }
  if (row.state === 'duplicate') {
    return row.duplicateImported
      ? `与已导入的「${row.duplicateOf}」内容完全相同，已跳过`
      : `与「${row.duplicateOf}」内容完全相同，已跳过`;
  }
  if (row.state === 'unchanged') {
    const canAct =
      (destMode.value !== 'none' && moveExisting.value) ||
      Boolean(tag.value.trim());
    return canAct
      ? '本机已有全部条目；勾选后可统一调整批次或添加标签'
      : '本机已包含全部条目和材料，无需重复导入';
  }
  const parts: string[] = [];
  const s = row.summary;
  if (s) {
    const diff = [
      s.newCount ? `新增 ${s.newCount} 条` : '',
      s.mergeCount ? `补充 ${s.mergeCount} 条` : '',
      s.unchangedCount ? `无变化 ${s.unchangedCount} 条` : '',
    ]
      .filter(Boolean)
      .join('，');
    if (diff) parts.push(diff);
  }
  if ((row.overlapCount || 0) > 0) {
    parts.push(`含 ${row.overlapCount} 张与前面包重复的发票，按顺序合并`);
  }
  return parts.join('；') || '待导入';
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

function populateBatches(nextBatches: BindleBatchRecord[]): void {
  const sorted = sortBindleBatches(nextBatches);
  const prevValue = batchId.value;
  batches.value = sorted;
  if (prevValue && sorted.some((b) => b.id === prevValue)) {
    batchId.value = prevValue;
  } else if (sorted.length) {
    batchId.value = sorted[0].id;
  } else {
    batchId.value = '';
  }
  if (!sorted.length && destMode.value === 'existing') {
    destMode.value = 'none';
  }
  void nextTick(() => {
    if (
      batchSelectRef.value &&
      destMode.value === 'existing' &&
      typeof enhanceNativeSelects === 'function'
    ) {
      enhanceNativeSelects(batchSelectRef.value);
    }
  });
}

function populateTags(nextTags: string[]): void {
  tags.value = [...(nextTags || [])];
}

function applyInspection(
  row: BindleBatchRow,
  insp: BindleInspection,
  { preserveChecked = false } = {},
): void {
  row.insp = insp;
  row.summary = BindleBatch.summarize(insp);
  row.errorMessage = '';
  const reasons = BindleBatch.reviewReasons(insp);
  row.reviewReasons = reasons;
  if (!insp.entries?.length) {
    row.state = 'empty';
    row.checked = false;
  } else if (reasons.length) {
    row.state = 'review';
    row.checked = false;
  } else if (row.summary.allUnchanged) {
    row.state = 'unchanged';
    if (!preserveChecked || !row.userToggled) row.checked = false;
  } else {
    row.state = 'ready';
    if (!preserveChecked) row.checked = !row.userToggled ? true : row.checked;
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
          selectedScheme.value || State.scheme?.id,
        )) as BindleInspection;
        if (
          closed.value ||
          token !== inspectToken ||
          !rows.includes(row) ||
          (row.state as BindleBatchRowState) === 'done'
        ) {
          return;
        }
        applyInspection(row, insp, { preserveChecked });
      } catch (e) {
        if (closed.value || token !== inspectToken || !rows.includes(row)) {
          return;
        }
        const err = e as Error;
        row.insp = null;
        row.summary = null;
        row.reviewReasons = [];
        row.state = 'error';
        row.checked = false;
        row.errorMessage = err.message || '无法读取绑定包';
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

async function refreshLookups(): Promise<void> {
  try {
    const [batchRes, tagRes] = await Promise.all([
      typeof Api.listBatches === 'function'
        ? Api.listBatches(true)
        : Promise.resolve(batches.value),
      typeof Api.listTags === 'function'
        ? Api.listTags()
        : Promise.resolve(tags.value),
    ]);
    if (closed.value) return;
    const list = Array.isArray(batchRes)
      ? batchRes
      : (batchRes as { batches?: BindleBatchRecord[] } | null)?.batches ||
        batches.value;
    populateBatches(list);
    if (Array.isArray(tagRes)) populateTags(tagRes);
    recomputeRowsAnalysis();
  } catch {
    /* 保留已有批次和标签缓存 */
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
      selectedScheme.value || State.scheme?.id,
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
            (r) =>
              r.state !== 'done' &&
              r.state !== 'failed' &&
              r.state !== 'error',
          );
          if (remaining.length) {
            void inspectRows(remaining, { preserveChecked: true });
          }
        }
        drainPendingLaunch();
      },
    });
  } catch (e) {
    const err = e as Error;
    previewOpen.value = false;
    row.state = 'error';
    row.checked = false;
    row.errorMessage = err.message || '无法打开预览';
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
  if (
    props.cleanupSet.has(row.path) &&
    !rows.some((r) => r.path === row.path)
  ) {
    props.cleanupSet.delete(row.path);
    if (typeof cleanupDroppedPaths === 'function') {
      void cleanupDroppedPaths([row.path]);
    }
  }
  recomputeRowsAnalysis();
}

function toggleRowCheck(row: BindleBatchRow, event: Event): void {
  row.checked = (event.target as HTMLInputElement).checked;
  row.userToggled = true;
  recomputeRowsAnalysis();
}

function toggleSelectAll(event: Event): void {
  const checked = (event.target as HTMLInputElement).checked;
  for (const row of rows) {
    if (!selectableRow(row)) continue;
    row.checked = checked;
    row.userToggled = true;
  }
  recomputeRowsAnalysis();
}

function clearSelection(): void {
  for (const row of rows) {
    if (!selectableRow(row)) continue;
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
    const row = makeRow(p);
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
  const queue = rows.filter((row) => selectableRow(row) && row.checked);
  if (!queue.length) return;

  const mode = destMode.value;
  const chosenBatchId = mode === 'existing' ? batchId.value : '';
  const chosenBatchName = mode === 'new' ? newBatchName.value.trim() : '';
  if (mode === 'existing' && !chosenBatchId) {
    toast('请选择报账批次', 'err');
    batchSelectRef.value?.focus();
    return;
  }
  if (mode === 'new' && !chosenBatchName) {
    toast('请填写新批次名称', 'err');
    newBatchInputRef.value?.focus();
    return;
  }
  const moveEx = mode !== 'none' && moveExisting.value;
  const trimmedTag = tag.value.trim();
  const scheme = selectedScheme.value || State.scheme?.id || '';
  const selectedBatchObj =
    mode === 'existing'
      ? batches.value.find((b) => b.id === chosenBatchId)
      : null;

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
          State.currentProfileId || '',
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
        if (
          mode === 'new' &&
          result.batch_id &&
          createdNewBatch.name !== chosenBatchName
        ) {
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
        await loadProfiles();
        await loadBatches();
        await refreshEntries();
        await refreshTagOptions();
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

function hasDraggedFiles(dt: DataTransfer | null): boolean {
  return Boolean(dt && Array.from(dt.types || []).includes('Files'));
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
    const valid = staged.filter((p) =>
      String(p || '').toLowerCase().endsWith('.tidoc'),
    );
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

const footerState = computed<BindleBatchFooterState>(() => {
  let footNoteText = '';
  if (importing.value && runProgress.value) {
    footNoteText = cancelRequested.value
      ? `等待当前包完成（第 ${runProgress.value.current} / ${runProgress.value.total} 个）…`
      : `正在处理第 ${runProgress.value.current} / ${runProgress.value.total} 个绑定包…`;
  } else if (checkingCount.value > 0) {
    footNoteText = '正在检查绑定包完整性与本机条目…';
  } else if (allDone.value) {
    footNoteText = `全部 ${doneCount.value} 个绑定包已导入完成`;
  } else {
    const notes: string[] = [];
    if (doneCount.value) notes.push(`已导入 ${doneCount.value} 个`);
    if (reviewCount.value) notes.push(`${reviewCount.value} 个需单包预览`);
    if (errorCount.value) notes.push(`${errorCount.value} 个异常`);
    footNoteText = notes.join(' · ');
  }

  if (importing.value) {
    return {
      footNoteText,
      closeHidden: false,
      closeDisabled: cancelRequested.value,
      closeText: cancelRequested.value ? '正在停止…' : '停止',
      runDisabled: true,
      runBusy: true,
      runText: runProgress.value
        ? `正在导入（${runProgress.value.current}/${runProgress.value.total}）…`
        : '正在导入…',
    };
  }
  if (allDone.value) {
    return {
      footNoteText,
      closeHidden: true,
      closeDisabled: false,
      closeText: '关闭',
      runDisabled: false,
      runBusy: false,
      runText: '完成',
    };
  }
  if (checkingCount.value > 0) {
    return {
      footNoteText,
      closeHidden: false,
      closeDisabled: previewOpen.value,
      closeText: '关闭',
      runDisabled: true,
      runBusy: false,
      runText: '正在检查…',
    };
  }
  if (!selectedRows.value.length) {
    return {
      footNoteText,
      closeHidden: false,
      closeDisabled: previewOpen.value,
      closeText: '关闭',
      runDisabled: true,
      runBusy: false,
      runText: '请选择绑定包',
    };
  }
  const allFailed = selectedRows.value.every((r) => r.state === 'failed');
  return {
    footNoteText,
    closeHidden: false,
    closeDisabled: previewOpen.value,
    closeText: '关闭',
    runDisabled: previewOpen.value,
    runBusy: false,
    runText: `${allFailed ? '重试未导入（' : '导入所选（'}${selectedRows.value.length}）`,
  };
});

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

watch(destMode, async (mode) => {
  if (mode === 'none') moveExisting.value = false;
  await nextTick();
  if (
    mode === 'existing' &&
    batchSelectRef.value &&
    typeof enhanceNativeSelects === 'function'
  ) {
    enhanceNativeSelects(batchSelectRef.value);
  }
  if (mode === 'new') {
    newBatchInputRef.value?.focus();
  }
});

watch([isBusy, inspecting], ([busy, insp]) => {
  if (schemeSelectEl) schemeSelectEl.disabled = busy || insp;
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

onMounted(() => {
  if (!schemeWrapRef.value) return;
  schemeSelectEl = schemeWrapRef.value.querySelector<HTMLSelectElement>(
    '[data-import-scheme]',
  );
  if (schemeSelectEl) {
    if (schemeSelectEl.value) selectedScheme.value = schemeSelectEl.value;
    schemeSelectEl.disabled = isBusy.value || inspecting.value;
    const sel = schemeSelectEl;
    sel.onchange = () => {
      selectedScheme.value = sel.value || '';
      const targets = rows.filter(
        (r) => r.state !== 'done' && r.state !== 'importing',
      );
      void inspectRows(targets);
    };
  }
});
</script>

<template>
  <div
    ref="rootRef"
    class="bindle-import bindle-batch"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <div class="bindle-import-bar">
      <strong id="bindleBatchHeadline">共 {{ rows.length }} 个绑定包</strong>
      <div class="bindle-import-meta" id="bindleBatchMeta">
        <span v-if="checkingCount > 0" class="bindle-batch-scanning">
          正在检查 {{ rows.length - checkingCount }} / {{ rows.length }}…
        </span>
        <template v-else>
          <span><b>{{ batchTotals.totalEntries }}</b> 条目</span>
          <span v-if="batchTotals.totalNew">
            <b>{{ batchTotals.totalNew }}</b> 新增
          </span>
          <span v-if="batchTotals.totalMerge">
            <b>{{ batchTotals.totalMerge }}</b> 待补充
          </span>
          <span v-if="batchTotals.hasAmount">
            合计 <b>{{ fmtMoney(batchTotals.totalAmount) }}</b>
          </span>
        </template>
      </div>
    </div>

    <div
      class="bindle-review"
      :class="{ hidden: !lastReport }"
      id="bindleBatchReport"
      role="status"
      aria-live="polite"
    >
      <template v-if="lastReport">
        <div class="bindle-review-head">
          <b>{{ lastReport.stopped ? '已停止批量导入' : '本轮导入完成' }}</b>
          <span>{{ reportSummaryText }}</span>
        </div>
        <p v-if="lastReport.intoArchived" class="bindle-review-warn">
          已导入到归档批次
        </p>
      </template>
    </div>

    <section class="bindle-import-section">
      <div
        class="bindle-import-options"
        :class="{ 'has-scheme': Boolean(schemeChooserHtml) }"
        id="bindleBatchOptions"
      >
        <div
          v-if="schemeChooserHtml"
          ref="schemeWrapRef"
          class="bindle-scheme-option"
          v-html="schemeChooserHtml"
        ></div>

        <div class="form-row bindle-batch-option">
          <label>报账批次</label>
          <div class="bindle-batch-fields">
            <div class="bindle-segments" role="radiogroup" aria-label="报账批次">
              <label>
                <input
                  type="radio"
                  name="bindleBatchDestMode"
                  value="none"
                  v-model="destMode"
                  :disabled="isBusy"
                />
                <span>不加入</span>
              </label>
              <label
                id="bindleBatchExistingSeg"
                :class="{ disabled: !batches.length }"
              >
                <input
                  type="radio"
                  name="bindleBatchDestMode"
                  value="existing"
                  v-model="destMode"
                  :disabled="isBusy || !batches.length"
                />
                <span>已有批次</span>
              </label>
              <label>
                <input
                  type="radio"
                  name="bindleBatchDestMode"
                  value="new"
                  v-model="destMode"
                  :disabled="isBusy"
                />
                <span>新建批次</span>
              </label>
            </div>
            <select
              id="bindleBatchSelect"
              ref="batchSelectRef"
              :class="{ hidden: destMode !== 'existing' }"
              aria-label="选择已有批次"
              v-model="batchId"
              :disabled="isBusy"
            >
              <option v-for="b in batches" :key="b.id" :value="b.id">
                {{ bindleBatchOptionLabel(b) }}
              </option>
            </select>
            <input
              id="bindleBatchNewName"
              ref="newBatchInputRef"
              :class="{ hidden: destMode !== 'new' }"
              aria-label="新批次名称"
              placeholder="输入新批次名称"
              v-model="newBatchName"
              :disabled="isBusy"
              @input="onNewBatchInput"
            />
            <span
              class="bindle-batch-none-hint"
              :class="{ hidden: destMode !== 'none' }"
              id="bindleBatchNoneHint"
            >
              新增条目暂不进批次，已有条目保留原批次
            </span>
          </div>
          <label
            class="bindle-move-option"
            id="bindleBatchMoveRow"
            :hidden="destMode === 'none'"
            title="只处理勾选包中的已有条目，包含无变化的条目"
          >
            <input
              type="checkbox"
              id="bindleBatchMoveExisting"
              v-model="moveExisting"
              :disabled="isBusy"
            />
            已有条目也移入此批次
          </label>
          <p
            class="bindle-batch-archived-warn"
            :class="{ hidden: !selectedBatchArchived }"
            id="bindleBatchArchivedWarn"
          >
            所选批次已归档，可在「已归档」查看。
          </p>
        </div>

        <div class="form-row bindle-tag-option">
          <label for="bindleBatchTag">统一标签</label>
          <input
            id="bindleBatchTag"
            list="bindleBatchTagOptions"
            v-model="tag"
            :disabled="isBusy"
            placeholder="选择或输入标签（可选）"
          />
          <datalist id="bindleBatchTagOptions">
            <option v-for="t in tags" :key="t" :value="t"></option>
          </datalist>
        </div>
      </div>
    </section>

    <section class="bindle-import-section bindle-batch-section">
      <div class="bindle-selection-bar">
        <label>
          <input
            type="checkbox"
            id="bindleBatchSelectAll"
            :disabled="isBusy || inspecting || !selectableRows.length"
            :checked="
              selectableRows.length > 0 &&
              selectedRows.length === selectableRows.length
            "
            :indeterminate.prop="
              selectedRows.length > 0 &&
              selectedRows.length < selectableRows.length
            "
            @change="toggleSelectAll"
          />
          全选
        </label>
        <span
          class="bindle-selection-count"
          id="bindleBatchSelectionCount"
          role="status"
        >
          {{ selectionCountText }}
        </span>
        <div class="bindle-entry-tools">
          <button
            type="button"
            class="link-btn"
            id="bindleBatchAdd"
            :disabled="isBusy"
            @click="addFilesFromPicker"
          >
            添加绑定包…
          </button>
          <button
            type="button"
            class="link-btn"
            :class="{ hidden: !canToggleDone }"
            id="bindleBatchToggleDone"
            @click="hideDone = !hideDone"
          >
            {{ hideDone ? `显示已导入（${doneCount}）` : `隐藏已导入（${doneCount}）` }}
          </button>
          <button
            type="button"
            class="link-btn"
            id="bindleBatchClear"
            :disabled="isBusy || inspecting || !selectedRows.length"
            @click="clearSelection"
          >
            清空选择
          </button>
        </div>
      </div>

      <div
        class="bindle-batch-list"
        :class="{ 'is-dragover': isDragover }"
        id="bindleBatchList"
      >
        <div class="bindle-batch-head">
          <span></span>
          <span>绑定包 / 内容</span>
          <span class="bindle-entry-amount">金额</span>
          <span>本机情况 / 状态</span>
          <span class="bindle-batch-head-act">操作</span>
        </div>

        <div class="bindle-batch-rows" id="bindleBatchRows">
          <div
            v-for="row in rows"
            :key="row.path"
            class="bindle-batch-row"
            :class="{
              'is-done': row.state === 'done',
              'is-review': row.state === 'review',
              'is-error': row.state === 'error' || row.state === 'failed',
              'is-working': row.state === 'importing',
              off: !row.checked && selectableRow(row),
            }"
            :hidden="hideDone && row.state === 'done'"
          >
            <input
              type="checkbox"
              :aria-label="`选择绑定包 ${baseName(row.path)}`"
              :checked="Boolean(row.checked)"
              :disabled="!selectableRow(row) || isBusy || inspecting"
              @change="toggleRowCheck(row, $event)"
            />

            <div class="bindle-batch-file">
              <div class="bindle-batch-title-line">
                <strong class="bindle-batch-name" :title="row.path">
                  {{ row.displayName || baseName(row.path) }}
                </strong>
                <small class="bindle-batch-dir" :hidden="!row.displayDir">
                  {{ row.displayDir || '' }}
                </small>
              </div>
              <small
                class="bindle-batch-meta"
                :data-tooltip-overflow="rowSummaryText(row)"
              >
                {{ rowSummaryText(row) }}
              </small>
            </div>

            <span class="bindle-entry-amount bindle-batch-amount">
              {{ row.summary?.hasAmount ? fmtMoney(row.summary.totalAmount) : '—' }}
            </span>

            <div class="bindle-batch-status">
              <span class="bindle-batch-badge" :class="stateMeta(row.state).cls">
                {{ stateMeta(row.state).label }}
              </span>
              <small
                class="bindle-batch-detail"
                :data-tooltip-overflow="rowDetailText(row)"
              >
                {{ rowDetailText(row) }}
              </small>
            </div>

            <div class="bindle-batch-actions">
              <button
                type="button"
                class="btn small ghost"
                :class="{ 'is-attention': row.state === 'review' }"
                :hidden="
                  row.state === 'error' ||
                  row.state === 'done' ||
                  row.state === 'empty'
                "
                :disabled="
                  isBusy || row.state === 'checking' || row.state === 'importing'
                "
                @click="openRowPreview(row)"
              >
                单包预览
              </button>
              <button
                type="button"
                class="btn small ghost"
                :hidden="row.state !== 'error'"
                :disabled="isBusy || inspecting"
                @click="retryRowCheck(row)"
              >
                重试检查
              </button>
              <button
                type="button"
                class="bindle-batch-remove"
                :hidden="
                  isBusy || row.state === 'done' || row.state === 'importing'
                "
                :disabled="isBusy"
                :aria-label="`移出 ${baseName(row.path)}`"
                title="从列表移除"
                v-html="closeIconHtml"
                @click="removeRow(row)"
              ></button>
            </div>
          </div>
        </div>

        <div
          class="bindle-empty"
          :class="{ hidden: rows.length > 0 }"
          id="bindleBatchEmpty"
        >
          暂无绑定包，可点击「添加绑定包…」或直接拖入 .tidoc 文件。
        </div>
      </div>
    </section>
  </div>
</template>
