import { baseName, esc, fmtMoney } from '../app';
import type {
  BindleBatchRecord,
  BindleBatchRow,
  BindleBatchSummary,
  BindleDecisionSummary,
  BindleEntry,
  BindleInspection,
  BindleLineDifference,
  BindleMergeItem,
  BindleProfile,
  BindleTargetResult,
} from './types';

export const BindlePreview = {
  profiles(
    insp: BindleInspection,
    fallback?: { name?: string; reviewer?: string } | null,
  ): BindleProfile[] {
    const declared = new Map(
      (insp.profiles || []).map((profile) => [profile.id || '__fallback__', profile]),
    );
    const referenced = new Map<string, BindleProfile>();
    for (const entry of insp.entries || []) {
      const sourceId = entry.profile_id || '__fallback__';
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

  renderLineDifferences(differences: BindleLineDifference[], incomingLabel: string): string {
    const valueText = (field: string, value: string | number | null | undefined): string => {
      if (!value) return '空';
      return field === 'total' || field === 'unit_price' ? fmtMoney(value) : String(value);
    };
    return `<table class="items-table bindle-line-diff" aria-label="发票明细差异">
      <thead><tr><th scope="col">字段</th><th scope="col">本机</th><th scope="col">${esc(incomingLabel)}</th></tr></thead>
      ${differences
        .map((row) => {
          const rows =
            row.local_row === row.incoming_row
              ? `第 ${row.local_row} 行`
              : [
                  row.local_row ? `本机第 ${row.local_row} 行` : '',
                  row.incoming_row ? `${incomingLabel}第 ${row.incoming_row} 行` : '',
                ]
                  .filter(Boolean)
                  .join(' / ');
          const title = row.name ? `${rows} · ${row.name}` : rows;
          return `<tbody><tr class="bindle-line-diff-heading"><th scope="rowgroup" colspan="3">${esc(title)}</th></tr>
          ${row.fields
            .map(
              (change) => `<tr>
            <th scope="row">${esc(change.label)}</th>
            <td>${row.local_row ? esc(valueText(change.field, change.local)) : '无此行'}</td>
            <td>${row.incoming_row ? esc(valueText(change.field, change.incoming)) : '无此行'}</td>
          </tr>`,
            )
            .join('')}
        </tbody>`;
        })
        .join('')}
    </table>`;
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
