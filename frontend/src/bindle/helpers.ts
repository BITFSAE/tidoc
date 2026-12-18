import { Api } from '../api';
import {
  baseName,
  loadBatches,
  loadProfiles,
  refreshEntries,
  refreshTagOptions,
} from '../app';
import { profileState } from '../workspace/state';
import type {
  BindleBatchDestMode,
  BindleBatchFooterState,
  BindleBatchRecord,
  BindleBatchReport,
  BindleBatchRow,
  BindleBatchRowState,
  BindleBatchSummary,
  BindleDecisionSummary,
  BindleEntry,
  BindleInspection,
  BindleMergeItem,
  BindleProfile,
  BindleReviewSummary,
  BindleTargetResult,
  SchemeRecord,
} from './types';

export const BindlePreview = {
  profileKeyOf(entry: BindleEntry): string {
    return entry.profile_id || '__fallback__';
  },

  profiles(
    insp: BindleInspection,
    fallback?: { name?: string; reviewer?: string } | null,
  ): BindleProfile[] {
    const declared = new Map(
      (insp.profiles || []).map((profile) => [profile.id || '__fallback__', profile]),
    );
    const referenced = new Map<string, BindleProfile>();
    for (const entry of insp.entries || []) {
      const sourceId = BindlePreview.profileKeyOf(entry);
      if (!referenced.has(sourceId)) {
        referenced.set(sourceId, {
          id: sourceId,
          name: entry.profile_name || fallback?.name || '',
          reviewer: entry.reviewer || fallback?.reviewer || '',
          ...declared.get(sourceId),
          sourceId,
        });
      }
    }
    return [...new Set([...declared.keys(), ...referenced.keys()])]
      .filter((sourceId) => referenced.has(sourceId))
      .map((sourceId) => referenced.get(sourceId)!);
  },

  isExisting(entry: BindleEntry): boolean {
    return (
      entry.import_action === 'merge' ||
      entry.import_action === 'conflict' ||
      entry.import_action === 'unchanged'
    );
  },

  recognitionLabel(entry: BindleEntry): string {
    const labels: Record<string, string> = {
      older: '可用本机方法重新识别',
      newer: '来自更新的识别方法',
      changed: '材料或识别设置已变化',
    };
    return (entry.invoice_recognition_state && labels[entry.invoice_recognition_state]) || '';
  },

  recognitionSummary(entries: BindleEntry[]): string {
    const counts: Record<string, number> = {};
    for (const entry of entries) {
      const state = entry.invoice_recognition_state || '';
      counts[state] = (counts[state] || 0) + 1;
    }
    return [
      counts.older ? `${counts.older} 张可用本机方法重新识别` : '',
      counts.newer ? `${counts.newer} 张来自更新的识别方法` : '',
      counts.changed ? `${counts.changed} 张的材料或识别设置已变化` : '',
    ]
      .filter(Boolean)
      .join('；');
  },

  actionLabel(entry: BindleEntry): string {
    if (entry.import_action === 'conflict') return '已有·待确认';
    if (entry.import_action === 'merge') {
      if (
        entry.hub_review_changed &&
        !entry.merge_preview?.has_changes &&
        !entry.merge_preview?.items?.length
      ) {
        return '审核有更新';
      }
      return entry.merge_preview?.has_replacements ? '已有·可更新' : '已有·待补充';
    }
    if (entry.import_action === 'unchanged') return '已有·无变化';
    return '新增';
  },

  defaultDecisions(entry: BindleEntry | null | undefined): Record<string, string> {
    const out: Record<string, string> = {};
    for (const item of entry?.merge_preview?.items || []) {
      out[item.key] = item.default_choice;
    }
    return out;
  },

  incomingChoiceFor(item: BindleMergeItem): string {
    const values = new Set((item.choices || []).map((choice) => choice.value));
    if (item.kind === 'attachment_group') {
      // 双方都改过同一类多文件材料时，优先智能合并（去掉对方删的旧图并保留本机新增），不误删汇总人新增的材料。
      if (values.has('three_way')) return 'three_way';
      if (values.has('replace')) return 'replace';
      if (values.has('merge')) return 'merge';
    }
    if (item.kind === 'notes' && values.has('merge') && item.local_value && item.incoming_value) {
      return 'merge';
    }
    if (values.has('use_incoming')) return 'use_incoming';
    if (values.has('merge')) return 'merge';
    return item.default_choice;
  },

  summarizeDecisions(
    entry: BindleEntry | null | undefined,
    decisions: Record<string, string> | undefined,
  ): BindleDecisionSummary {
    const items = entry?.merge_preview?.items || [];
    let addCount = 0;
    let replaceCount = 0;
    let updateCount = 0;
    let keepCount = 0;
    let remainingConflicts = 0;
    for (const item of items) {
      const choice = decisions?.[item.key] || item.default_choice;
      if (choice === 'keep_local') {
        keepCount += 1;
        if (item.status === 'conflict') remainingConflicts += 1;
        continue;
      }
      if (item.kind === 'attachment_group' && (choice === 'replace' || choice === 'three_way')) {
        replaceCount += 1;
      } else if (choice === 'use_incoming' && (item.local_value || item.kind === 'items')) {
        updateCount += 1;
      } else {
        addCount += 1;
      }
    }
    return { addCount, replaceCount, updateCount, keepCount, remainingConflicts };
  },

  batchNames(entry: BindleEntry): string {
    return (
      (entry.existing_batches || [])
        .map((batch) => `${batch.name}${batch.archived ? '（已归档）' : ''}`)
        .join('、') || '未进批次'
    );
  },

  target(
    entry: BindleEntry,
    value: string,
    name: string,
    mode: string,
    batchId: string,
    batchName: string,
    moveExisting: boolean,
  ): BindleTargetResult {
    if (value === 'keep' || (value === 'default' && BindlePreview.isExisting(entry) && !moveExisting)) {
      return { mode: 'keep', label: BindlePreview.batchNames(entry) };
    }
    if (value.startsWith('batch:')) return { mode: 'existing', id: value.slice(6) };
    if (value === 'new') return { mode: 'new', label: name.trim() || '待填写批次名' };
    if (value === 'none' || mode === 'none') return { mode: 'none', label: '未进批次' };
    return mode === 'existing'
      ? { mode: 'existing', id: batchId }
      : { mode: 'new', label: batchName.trim() || '待填写批次名' };
  },
};

export const sortBindleBatches = (list: BindleBatchRecord[] | null | undefined): BindleBatchRecord[] => [
  ...(list || []).filter((batch) => !batch.archived),
  ...(list || []).filter((batch) => batch.archived),
];

export const bindleBatchOptionLabel = (batch: BindleBatchRecord): string =>
  `${batch.name} · ${batch.stats?.count || 0} 条${batch.archived ? ' · 已归档' : ''}`;

export function availableBindleSchemes(): SchemeRecord[] {
  const list = (typeof profileState !== 'undefined' ? profileState?.schemes : undefined) as SchemeRecord[] | undefined;
  return Array.isArray(list) ? list : [];
}

export function resolveInitialBindleScheme(
  preferred: string | null | undefined,
  schemes: SchemeRecord[],
): string {
  return (
    preferred ||
    profileState.scheme?.id ||
    (schemes.length > 1 ? schemes[0]?.id : '') ||
    ''
  );
}

export function normalizeBindleBatches(
  result: unknown,
  fallback: BindleBatchRecord[] = [],
): BindleBatchRecord[] {
  if (Array.isArray(result)) return result as BindleBatchRecord[];
  const wrapped = (result as { batches?: BindleBatchRecord[] } | null)?.batches;
  return Array.isArray(wrapped) ? wrapped : fallback;
}

export async function fetchBindleLookups(
  fallbackBatches: BindleBatchRecord[] = [],
  fallbackTags: string[] = [],
): Promise<{ batches: BindleBatchRecord[]; tags: string[] }> {
  const [batchRes, tagRes] = await Promise.all([
    typeof Api.listBatches === 'function' ? Api.listBatches(true) : Promise.resolve(fallbackBatches),
    typeof Api.listTags === 'function' ? Api.listTags() : Promise.resolve(fallbackTags),
  ]);
  return {
    batches: normalizeBindleBatches(batchRes, fallbackBatches),
    tags: Array.isArray(tagRes) ? tagRes : fallbackTags,
  };
}

export async function refreshWorkspaceAfterBindleImport(): Promise<void> {
  await loadProfiles();
  await loadBatches();
  await refreshEntries();
  await refreshTagOptions();
}

export function resolveEntryTarget(
  entry: BindleEntry,
  overrideValue: string,
  overrideNewBatchName: string,
  batchMode: BindleBatchDestMode,
  batchId: string,
  newBatchName: string,
  moveExisting: boolean,
  targetBatches: BindleBatchRecord[],
): BindleTargetResult {
  const target = BindlePreview.target(
    entry,
    overrideValue,
    overrideNewBatchName,
    batchMode,
    batchId,
    newBatchName,
    moveExisting && batchMode !== 'none',
  );
  if (target.mode === 'existing') {
    const batch = targetBatches.find((item) => item.id === target.id);
    target.label = batch
      ? `${batch.name}${batch.archived ? '（已归档）' : ''}`
      : '待选择批次';
    target.archived = Boolean(batch?.archived);
  } else if (target.mode === 'keep') {
    target.archived = (entry.existing_batches || []).some((batch) => batch.archived);
  } else if (target.mode === 'new') {
    target.label = `${target.label || ''}（新建）`;
  }
  const currentBatches = entry.existing_batches || [];
  target.unchanged =
    BindlePreview.isExisting(entry) &&
    ((target.mode === 'existing' &&
      currentBatches.length === 1 &&
      currentBatches[0].id === target.id) ||
      (target.mode === 'none' && !currentBatches.length));
  return target;
}

export function formatEntryLocationSummary(
  entry: BindleEntry,
  target: BindleTargetResult,
): string {
  if (target.mode === 'keep' || target.unchanged) {
    return `保留 · ${target.label}`;
  }
  if (BindlePreview.isExisting(entry)) {
    return `${BindlePreview.batchNames(entry)} → ${target.label}`;
  }
  return `导入到 · ${target.label}`;
}

export function buildPreviewReviewSummary(
  entries: BindleEntry[],
  selectedFlags: boolean[],
  mergeDecisionsByEntry: Record<number, Record<string, string>>,
  targetFor: (entryIndex: number) => BindleTargetResult,
): BindleReviewSummary {
  const counts: Record<string, number> = {
    new: 0,
    merge: 0,
    conflict: 0,
    unchanged: 0,
  };
  const destinations = new Map<string, number>();
  let keep = 0;
  let intoArchived = 0;
  let addTotal = 0;
  let replaceTotal = 0;
  let updateTotal = 0;
  let remainingConflicts = 0;
  let archivedModified = 0;

  entries.forEach((entry, idx) => {
    if (!selectedFlags[idx]) return;
    const actionKey = entry.import_action || 'new';
    counts[actionKey] = (counts[actionKey] || 0) + 1;
    if (mergeDecisionsByEntry[idx]) {
      const stats = BindlePreview.summarizeDecisions(entry, mergeDecisionsByEntry[idx]);
      addTotal += stats.addCount;
      replaceTotal += stats.replaceCount;
      updateTotal += stats.updateCount;
      remainingConflicts += stats.remainingConflicts;
      if (
        entry.merge_preview?.archived &&
        (stats.addCount || stats.replaceCount || stats.updateCount)
      ) {
        archivedModified += 1;
      }
    }
    const target = targetFor(idx);
    if (target.mode === 'keep' || target.unchanged) {
      keep += 1;
    } else {
      const label = target.label || '';
      destinations.set(label, (destinations.get(label) || 0) + 1);
    }
    if (target.archived) intoArchived += 1;
  });

  const actions = (
    [
      ['new', '新增'],
      ['merge', '已有可更新'],
      ['conflict', '已有待确认'],
      ['unchanged', '已有无变化'],
    ] as const
  )
    .filter(([key]) => counts[key])
    .map(([key, label]) => `${label} ${counts[key]} 条`)
    .join('，');

  const detailBits = [
    addTotal ? `补充 ${addTotal} 处` : '',
    replaceTotal ? `替换材料 ${replaceTotal} 处` : '',
    updateTotal ? `更新字段 ${updateTotal} 处` : '',
    remainingConflicts ? `保留本机冲突项 ${remainingConflicts} 处` : '',
  ]
    .filter(Boolean)
    .join('、');

  const locations = [
    keep ? `保留原批次 ${keep} 条` : '',
    ...[...destinations].map(
      ([label, count]) =>
        `${label === '未进批次' ? '未进批次' : `进入「${label}」`} ${count} 条`,
    ),
  ]
    .filter(Boolean)
    .join('；');

  return {
    actions,
    detailBits,
    locations,
    archivedModified,
    intoArchived,
  };
}

export const BindleBatch = {
  reviewReasons(insp: BindleInspection | null | undefined): string[] {
    if (!insp) return ['无法读取绑定包'];
    const reasons: string[] = [];
    if (!insp.verified) reasons.push('完整性校验未通过');
    if (!insp.entries?.length) reasons.push('包内没有条目');
    if (Object.values(insp.profile_mapping_preview || {}).some((p) => p?.status === 'ambiguous')) {
      reasons.push('存在同名报账人，需确认对应身份');
    }
    if (
      (insp.entries || []).some(
        (e) => e.import_action === 'conflict' || e.merge_preview?.has_conflicts,
      )
    ) {
      reasons.push('存在与本机不同的材料或信息，需确认替换或保留');
    }
    if (
      (insp.entries || []).some((e) => e.merge_preview?.archived && e.merge_preview?.has_changes)
    ) {
      reasons.push('涉及已归档批次条目，需单包预览确认');
    }
    if (
      (insp.entries || []).some((e) => e.role_mapping_preview?.requires_explicit_mapping?.length)
    ) {
      reasons.push('含需手动对应的自定义材料');
    }
    if (
      (insp.entries || []).some((e) => e.adapter_compatibility?.missing_capabilities?.length)
    ) {
      reasons.push('来源方案有本机未支持的规则');
    }
    if ((insp.entries || []).some((e) => e.extension_merge_preview?.skipped)) {
      reasons.push('部分附加信息无法自动合并');
    }
    return reasons;
  },

  entryKeys(entry: BindleEntry | null | undefined): string[] {
    const keys: string[] = [];
    const invoiceNo = String(entry?.invoice_no || '').trim();
    if (invoiceNo) keys.push('no:' + invoiceNo);
    for (const att of entry?.attachments || []) {
      if (att.type !== 'invoice_pdf' && att.type !== 'invoice_xml') continue;
      const digest = String(att.sha256 || '').trim();
      if (digest) keys.push('sha:' + digest);
    }
    return keys;
  },

  summarize(insp: BindleInspection | null | undefined): BindleBatchSummary {
    const entries = insp?.entries || [];
    let newCount = 0;
    let mergeCount = 0;
    let conflictCount = 0;
    let unchangedCount = 0;
    let attachmentCount = 0;
    let totalAmount = 0;
    let hasAmount = false;
    const profiles = new Set<string>();
    const declared = new Map(
      (insp?.profiles || []).map((p) => [p.id || '__fallback__', p]),
    );
    for (const entry of entries) {
      if (entry.import_action === 'conflict') conflictCount += 1;
      else if (entry.import_action === 'merge') mergeCount += 1;
      else if (entry.import_action === 'unchanged') unchangedCount += 1;
      else newCount += 1;
      attachmentCount += (entry.attachments || []).length;
      const rawTotal = entry.total;
      if (rawTotal !== '' && rawTotal != null && Number.isFinite(Number(rawTotal))) {
        totalAmount += Number(rawTotal);
        hasAmount = true;
      }
      const ownerName =
        (BindlePreview.isExisting(entry) && entry.existing_profile?.name) ||
        entry.profile_name ||
        declared.get(entry.profile_id || '__fallback__')?.name ||
        '';
      if (String(ownerName).trim()) profiles.add(String(ownerName).trim());
    }
    return {
      entryCount: entries.length,
      newCount,
      mergeCount,
      conflictCount,
      unchangedCount,
      attachmentCount,
      totalAmount,
      hasAmount,
      profiles: [...profiles],
      allUnchanged:
        entries.length > 0 &&
        newCount === 0 &&
        mergeCount === 0 &&
        conflictCount === 0 &&
        unchangedCount === entries.length,
    };
  },

  folderHint(path: string): string {
    const normalized = String(path || '').replace(/\\/g, '/');
    const parts = normalized.split('/').filter(Boolean);
    if (parts.length < 2) return '';
    const parent = parts[parts.length - 2];
    const grand = parts[parts.length - 3] || '';
    if (grand === 'dropped' && /^[0-9a-f]{8}$/i.test(parent)) return '';
    if (/^[a-z]:$/i.test(parent)) return '';
    return parent;
  },

  disambiguatePaths(paths: string[]): Array<{ name: string; dir: string }> {
    const counts = new Map<string, number>();
    for (const path of paths) {
      const name = baseName(path) || '';
      counts.set(name, (counts.get(name) || 0) + 1);
    }
    return paths.map((path) => {
      const name = baseName(path) || '';
      return {
        name,
        dir: (counts.get(name) || 0) > 1 ? BindleBatch.folderHint(path) : '',
      };
    });
  },

  analyzeRows(rows: BindleBatchRow[]): void {
    const firstByDigest = new Map<string, { name: string; imported: boolean }>();
    const seenInvoices = new Set<string>();
    for (const row of rows) {
      row.duplicateOf = '';
      row.duplicateImported = false;
      row.overlapCount = 0;
      if (row.state === 'error' || !row.insp) continue;
      const digest = String(row.insp.archive_digest || '').trim();
      if (row.state === 'done') {
        if (digest && !firstByDigest.has(digest)) {
          firstByDigest.set(digest, {
            name: row.displayName || baseName(row.path) || '',
            imported: true,
          });
        }
        continue;
      }
      if (digest) {
        if (firstByDigest.has(digest)) {
          const match = firstByDigest.get(digest)!;
          row.duplicateOf = match.name;
          row.duplicateImported = match.imported;
          if (row.state === 'ready' || row.state === 'unchanged' || row.state === 'duplicate') {
            row.state = 'duplicate';
            if (!row.userToggled) row.checked = false;
          }
          continue;
        }
        firstByDigest.set(digest, {
          name: row.displayName || baseName(row.path) || '',
          imported: false,
        });
      }
      if (row.state === 'duplicate') {
        row.state = row.summary?.allUnchanged ? 'unchanged' : 'ready';
        if (!row.userToggled) row.checked = row.state === 'ready';
      }
      const entries = row.insp.entries || [];
      let overlap = 0;
      for (const entry of entries) {
        const keys = BindleBatch.entryKeys(entry);
        if (keys.some((key) => seenInvoices.has(key))) overlap += 1;
      }
      row.overlapCount = overlap;
      if (row.checked && row.state !== 'review' && row.state !== 'empty') {
        for (const entry of entries) {
          for (const key of BindleBatch.entryKeys(entry)) seenInvoices.add(key);
        }
      }
    }
  },
};

export const BATCH_STATE_META: Record<BindleBatchRowState, { label: string; cls: string }> = {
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

export function batchStateMeta(state: BindleBatchRowState): { label: string; cls: string } {
  return BATCH_STATE_META[state] || BATCH_STATE_META.ready;
}

export function isSelectableBatchRow(row: BindleBatchRow): boolean {
  return ['ready', 'unchanged', 'duplicate', 'failed'].includes(row.state);
}

export function applyBatchInspection(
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

export function batchRowSummaryText(row: BindleBatchRow): string {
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

export function batchRowDetailText(
  row: BindleBatchRow,
  destMode: BindleBatchDestMode,
  moveExisting: boolean,
  tag: string,
): string {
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
    const canAct = (destMode !== 'none' && moveExisting) || Boolean(tag.trim());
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

export function buildBatchReportSummary(
  report: BindleBatchReport | null,
  reviewCount: number,
  failedCount: number,
): string {
  if (!report) return '';
  const summaryParts: string[] = [];
  if (report.importedPackages) {
    const entryBits: string[] = [];
    if (report.entriesNew) entryBits.push(`新增 ${report.entriesNew} 条`);
    if (report.entriesUpdated) entryBits.push(`补充 ${report.entriesUpdated} 条`);
    summaryParts.push(
      `已导入 ${report.importedPackages} 个包${entryBits.length ? `（${entryBits.join('、')}）` : ''}`,
    );
  }
  if (reviewCount) summaryParts.push(`${reviewCount} 个需单包预览`);
  if (failedCount) summaryParts.push(`${failedCount} 个未导入`);
  if (report.stopped && report.remainingSelected) {
    summaryParts.push(`剩余 ${report.remainingSelected} 个已暂停`);
  }
  return `${summaryParts.join('；') || '未执行导入'}。`;
}

export function buildBatchFooterState(params: {
  importing: boolean;
  cancelRequested: boolean;
  runProgress: { current: number; total: number } | null;
  checkingCount: number;
  allDone: boolean;
  doneCount: number;
  reviewCount: number;
  errorCount: number;
  previewOpen: boolean;
  selectedRows: BindleBatchRow[];
}): BindleBatchFooterState {
  const {
    importing,
    cancelRequested,
    runProgress,
    checkingCount,
    allDone,
    doneCount,
    reviewCount,
    errorCount,
    previewOpen,
    selectedRows,
  } = params;

  let footNoteText = '';
  if (importing && runProgress) {
    footNoteText = cancelRequested
      ? `等待当前包完成（第 ${runProgress.current} / ${runProgress.total} 个）…`
      : `正在处理第 ${runProgress.current} / ${runProgress.total} 个绑定包…`;
  } else if (checkingCount > 0) {
    footNoteText = '正在检查绑定包完整性与本机条目…';
  } else if (allDone) {
    footNoteText = `全部 ${doneCount} 个绑定包已导入完成`;
  } else {
    const notes: string[] = [];
    if (doneCount) notes.push(`已导入 ${doneCount} 个`);
    if (reviewCount) notes.push(`${reviewCount} 个需单包预览`);
    if (errorCount) notes.push(`${errorCount} 个异常`);
    footNoteText = notes.join(' · ');
  }

  if (importing) {
    return {
      footNoteText,
      closeHidden: false,
      closeDisabled: cancelRequested,
      closeText: cancelRequested ? '正在停止…' : '停止',
      runDisabled: true,
      runBusy: true,
      runText: runProgress
        ? `正在导入（${runProgress.current}/${runProgress.total}）…`
        : '正在导入…',
    };
  }
  if (allDone) {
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
  if (checkingCount > 0) {
    return {
      footNoteText,
      closeHidden: false,
      closeDisabled: previewOpen,
      closeText: '关闭',
      runDisabled: true,
      runBusy: false,
      runText: '正在检查…',
    };
  }
  if (!selectedRows.length) {
    return {
      footNoteText,
      closeHidden: false,
      closeDisabled: previewOpen,
      closeText: '关闭',
      runDisabled: true,
      runBusy: false,
      runText: '请选择绑定包',
    };
  }
  const allFailed = selectedRows.every((r) => r.state === 'failed');
  return {
    footNoteText,
    closeHidden: false,
    closeDisabled: previewOpen,
    closeText: '关闭',
    runDisabled: previewOpen,
    runBusy: false,
    runText: `${allFailed ? '重试未导入（' : '导入所选（'}${selectedRows.length}）`,
  };
}
