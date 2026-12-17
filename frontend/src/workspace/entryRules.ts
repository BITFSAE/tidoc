import { AdapterUI } from '../adapter-ui';
import { type EntryDetail, type ReimbursementStage } from '../api';
import type { TidocEntry } from '../hub/types';
import type { CheckLine, EntryAttachment, EntryCardCheckBadge, MaterialRole, WorkspaceBatch, WorkspaceEntry, WorkspaceEntryBatch } from '../entries/types';
import { State } from './state';
import { esc, CHECK_LABEL, CHECK_CATEGORY_LABEL, historyFieldLabel, fmtMoney } from './common';

export const REIMB_STAGE_LABELS: Record<string, string> = {
  organizing: '整理中',
  reimbursed: '已报销',
};

export const REIMB_HISTORY_STAGE_LABELS: Record<string, string> = {
  organizing: '整理中',
  submitted_finance: '已交财务',
  reimbursed: '已报销',
};

export function batchReimbStage(batch?: { reimbursement_stage?: string } | null): ReimbursementStage {
  return batch?.reimbursement_stage === 'reimbursed' ? 'reimbursed' : 'organizing';
}

export function isBatchReimbursed(batch?: { reimbursement_stage?: string } | null): boolean {
  return batchReimbStage(batch) === 'reimbursed';
}

export function entryReimbursedBatch(entry?: WorkspaceEntry | TidocEntry | null): WorkspaceBatch | WorkspaceEntryBatch | null {
  if (!entry) return null;
  const entries: WorkspaceEntry[] = State.entries;
  const batchesCache: WorkspaceBatch[] = State.batches || [];
  const currentBatch = State.currentBatch as WorkspaceBatch | null;
  const batches = (Array.isArray(entry.batches)
    ? entry.batches
    : (entries.find((item) => item.id === entry.id)?.batches || null)) as WorkspaceEntryBatch[] | null;
  if (Array.isArray(batches)) {
    for (const b of batches) {
      if (!b?.id) continue;
      const cached = batchesCache.find((item) => item.id === b.id);
      if (b.reimbursement_stage === 'reimbursed' || (cached && isBatchReimbursed(cached))) {
        return {
          ...(cached || {}),
          ...b,
          reimbursement_stage: 'reimbursed',
          reimbursement_date: b.reimbursement_date || cached?.reimbursement_date || '',
          reimbursement_note: b.reimbursement_note || cached?.reimbursement_note || '',
        };
      }
    }
    return null;
  }
  const batchId = entry.batch_id || '';
  if (batchId) {
    const cached = (currentBatch?.id === batchId ? currentBatch : null)
      || batchesCache.find((item) => item.id === batchId);
    if (cached && isBatchReimbursed(cached)) return cached;
  }
  return null;
}

export function isEntryReimbursed(entry?: WorkspaceEntry | TidocEntry | null): boolean {
  return !!entryReimbursedBatch(entry);
}

export function selectionHasReimbursed(ids?: string[] | null): boolean {
  const entries: WorkspaceEntry[] = State.entries || [];
  const scopeEntries: WorkspaceEntry[] = (State.hubScopeEntries as WorkspaceEntry[] | null) || [];
  return (ids || []).some((id) => {
    const entry = entries.find((item) => item.id === id)
      || scopeEntries.find((item) => item.id === id);
    return entry ? isEntryReimbursed(entry) : false;
  });
}

// 附件归属的方案材料角色；内置类型的角色标识与附件类型一致。
export function attachmentRoleId(attachment: Pick<EntryAttachment, 'role_id' | 'type'>): string {
  return attachment.role_id || (['invoice_pdf', 'invoice_xml'].includes(attachment.type) ? 'invoice' : attachment.type);
}

// 条目冻结的方案里的材料角色；旧数据没有方案时返回 null。
export function entryMaterialRole(entry: Pick<WorkspaceEntry, 'material_roles'>, roleId: string): MaterialRole | null {
  return (entry.material_roles || []).find((role) => role.id === roleId) || null;
}

// 方案可关闭发票查验入口；关闭后"查验"只负责补充查验单 PDF。
export function verificationVisible(entry?: Pick<WorkspaceEntry, 'verification_visible'> | null): boolean {
  if (entry && typeof entry.verification_visible === 'boolean') return entry.verification_visible;
  return AdapterUI.settings()['assist.verification_visible'] !== false;
}

export function listEntryFromDetail(entry: EntryDetail | WorkspaceEntry): WorkspaceEntry {
  const fields = entry.fields || {};
  const attachmentTypes: Record<string, number> = {};
  const roleCounts: Record<string, number> = {};
  (entry.attachments || []).forEach((attachment) => {
    attachmentTypes[attachment.type] = (attachmentTypes[attachment.type] || 0) + 1;
    if (attachment.role_definition_revision_id && attachment.role_definition_revision_id !== entry.scheme_revision_id) return;
    const role = attachmentRoleId(attachment);
    roleCounts[role] = (roleCounts[role] || 0) + 1;
  });
  return {
    ...entry,
    role_counts: roleCounts,
    fields,
    modified_fields: entry.modified_fields || [],
    attachment_count: Object.values(attachmentTypes).reduce((sum, count) => sum + count, 0),
    attachment_types: attachmentTypes,
    has_invoice: !!(attachmentTypes.invoice_pdf || attachmentTypes.invoice_xml),
    has_payment: !!attachmentTypes.payment_screenshot,
    has_physical: !!attachmentTypes.physical_image,
    has_inspection: !!attachmentTypes.inspection_pdf,
  };
}

export function sameMoney(a: unknown, b: unknown): boolean {
  const x = Number(a);
  const y = Number(b);
  if (!isFinite(x) || !isFinite(y)) return String(a || '') === String(b || '');
  return Math.round(x * 100) === Math.round(y * 100);
}

export function entryHasPaidDifference(entry?: WorkspaceEntry | null): boolean {
  const paid = entry?.fields?.paid_amount?.current;
  return !!String(paid ?? '').trim() && !sameMoney(paid, entry?.total);
}

export function entryHasManualChanges(entry?: WorkspaceEntry | null): boolean {
  return !!entry?.modified_fields?.length;
}

// 识别提醒在库里用「；」分隔；显示时逐条分行，去掉类别标记。条目上的提醒由后端拆好（check_lines），
// 这里只给导入预览这类还没落库的校验结果用。
export function checkMessageLines(message: unknown): string[] {
  return String(message || '').split('；').map((part) => part.trim()).filter(Boolean)
    .map((part) => part.replace(/^\[(?:发票金额|发票信息|抬头税号|付款截图识别|查验单)\]\s*/, ''));
}

export function entryCheckBadgeData(e: WorkspaceEntry): EntryCardCheckBadge | null {
  if (!e.check_status || e.check_status === 'pass') return null;
  const lines = e.check_lines || [];
  const checkCategoryLabel = CHECK_CATEGORY_LABEL as Record<string, string | undefined>;
  if (e.check_status === 'warning') {
    const open = e.check_open || [];
    if (!open.length) return null;
    const describe = (line: CheckLine) => `${checkCategoryLabel[line.category] || '其他'}：${line.text}`;
    const labelOf = (id: string) => (id === 'other' ? '识别提醒' : (checkCategoryLabel[id] || '识别提醒'));
    const label = open.length === 1 ? labelOf(open[0]) : `${labelOf(open[0])}等 ${open.length} 类`;
    const pending = lines.filter((line) => !line.reviewed).map(describe);
    const tooltip = ['识别提醒', ...pending, lines.length ? '点击逐条核对' : ''].filter(Boolean).join('\n');
    return { kind: 'warning', status: 'warning', label, tooltip };
  }
  const checkLabelMap = CHECK_LABEL as Record<string, string | undefined>;
  const tooltip = lines.map((line) => line.text).join('\n');
  return {
    kind: 'other',
    status: e.check_status,
    label: checkLabelMap[e.check_status] || '',
    tooltip,
  };
}

// 卡片上的校验标记：识别提醒写出类别，点开可逐条核对；全部核对过后不占卡片视觉。
// 严重问题照旧，只显示不可点。
export function entryCheckBadge(e: WorkspaceEntry): string {
  const badge = entryCheckBadgeData(e);
  if (!badge) return '';
  if (badge.kind === 'warning') {
    return `<button type="button" class="badge warning badge-action" data-card-check data-tooltip="${esc(badge.tooltip)}">${esc(badge.label)}</button>`;
  }
  return `<span class="badge ${esc(badge.status)}"${badge.tooltip ? ` data-tooltip="${esc(badge.tooltip)}"` : ''}>${esc(badge.label)}</span>`;
}

// 待核对的按类别排在前面，已核对的排在后面；index 是在 check_lines 里的原位置。

export function entryModifiedTooltip(entry?: WorkspaceEntry | null): string {
  const fields = entry?.fields || {};
  const changes: string[] = [];
  for (const key of entry?.modified_fields || []) {
    const row = fields[key];
    const label = historyFieldLabel(key);
    if (row) {
      const before = key === 'paid_amount' ? fmtMoney(row.origin) : String(row.origin || '空');
      const after = key === 'paid_amount' ? fmtMoney(row.current) : String(row.current || '空');
      changes.push(`${label}：“${before}”→“${after}”`);
    } else {
      const current = entry?.[key as keyof WorkspaceEntry];
      changes.push(current && typeof current !== 'object' ? `${label}人工修改，当前为“${String(current)}”` : `${label}人工修改`);
    }
  }
  return changes.length ? `已修改：${changes.join('\n')}` : '当前保留人工修改结果，详情中可查看修改记录';
}
