import { RailwayUI, type RailwayEntry } from '../railway-ui';
import { type Profile } from '../api';
import { HubUI } from '../hub-ui';
import type { TidocEntry } from '../hub/types';
import type { EntryCardBatchBadge, EntryCardViewModel, WorkspaceBatch, WorkspaceEntry } from '../entries/types';
import { profileState, filterState, selectionState, batchState, preferenceState } from './state';
import { uiIcon, TITLE_CLASS, fmtMoney, dateShort, fmtCreatedMinute, iconPencil, iconNote } from './common';
import { actualBatchId } from './filters';
import { batchSharedInfo } from './batches';
import { inspectionCardBadge } from './actions';
import {
  isBatchReimbursed,
  isEntryReimbursed,
  entryMaterialRole,
  verificationVisible,
  entryHasPaidDifference,
  entryHasManualChanges,
  entryCheckBadgeData,
  entryModifiedTooltip,
} from './entryRules';

export function buildEntryCardModel(e: WorkspaceEntry): EntryCardViewModel {
  const railway = typeof RailwayUI !== 'undefined' && RailwayUI.isRailway(e as unknown as RailwayEntry);
  const titleMap = TITLE_CLASS as Record<string, string>;
  const tcls = titleMap[e.title || ''] || '';
  const selectedSet = selectionState.selected;
  const selected = selectedSet.has(e.id);
  const fields = e.fields || {};
  const notesCur = fields.notes ? (fields.notes.current || '') : '';
  const actualCur = fields.actual_item_name ? (fields.actual_item_name.current || '') : '';
  const paidCur = fields.paid_amount ? String(fields.paid_amount.current ?? '') : '';
  const paidDiff = entryHasPaidDifference(e);
  const hasManualChanges = entryHasManualChanges(e);
  const modifiedTooltip = hasManualChanges ? entryModifiedTooltip(e) : '';

  const profiles = profileState.profiles as Profile[];
  const profileById = profileState.profileById as Record<string, Profile | undefined>;
  const filterProfileVal = filterState.profileFilter || '';
  const ownerProfile = (profiles.length > 1 && !filterProfileVal) ? profileById[e.profile_id || ''] : undefined;
  const owner = ownerProfile
    ? {
      id: e.profile_id || '',
      name: ownerProfile.name,
      tooltip: ownerProfile.reviewer ? `审核人：${ownerProfile.reviewer} · 点击编辑` : '点击编辑报账人',
    }
    : null;

  const reimbLocked = isEntryReimbursed(e);
  const focusedBatchId = actualBatchId();
  const allBatches = e.batches || [];
  const cachedBatches: WorkspaceBatch[] = batchState.batches || [];
  const otherBatches = allBatches.filter((batch) => batch.id !== focusedBatchId);
  const batchBadges: EntryCardBatchBadge[] = otherBatches.map((batch) => {
    const shared = !!batchSharedInfo(batch);
    const cachedBatch = cachedBatches.find((item) => item.id === batch.id);
    const reimbursed = batch.reimbursement_stage === 'reimbursed' || (!!cachedBatch && isBatchReimbursed(cachedBatch));
    const reimbDate = batch.reimbursement_date || cachedBatch?.reimbursement_date || '';
    const labelPrefix = `${batch.archived ? '已归档' : ''}${shared ? '共享批次' : '报账批次'}`;
    const tooltip = reimbursed
      ? `已报销批次：${batch.name}${reimbDate ? `（${reimbDate}）` : ''}`
      : `${labelPrefix}：${batch.name}`;
    return {
      id: batch.id,
      name: batch.name,
      archived: !!batch.archived,
      shared,
      reimbursed,
      tooltip,
      sharedIcon: shared ? uiIcon('cloud', 11) : '',
      reimbIcon: reimbursed ? uiIcon('checkCircle', 11, 'badge-reimb-ico') : '',
    };
  });

  const itemTitle = actualCur || (e.items && e.items[0] && (e.items[0].actual_name || e.items[0].name)) || '未填物资名称';
  const currentBatch = batchState.currentBatch as WorkspaceBatch | null;
  const batchNote = currentBatch?.entry_notes?.[e.id] || '';

  const hasRoles = !!e.material_roles?.length;
  const quickRole = (roleId: string): boolean => {
    if (!hasRoles) return true;
    const role = entryMaterialRole(e, roleId);
    return !!role && role.presentation !== 'hidden' && !!role.quick_action;
  };
  const roleRequired = (roleId: string): boolean => {
    const role = entryMaterialRole(e, roleId);
    if (!role) return false;
    return typeof role.required === 'boolean'
      ? role.required
      : ((role.min_count || 0) > 0 || (e.diagnostics || []).some((d) => ['MATERIAL_REQUIRED', 'RULE_MATERIAL_REQUIRED'].includes(d.code || '') && d.target === roleId));
  };
  const paidRequired = typeof e.paid_required === 'boolean'
    ? e.paid_required
    : (e.diagnostics || []).some((d) => d.code === 'RULE_FIELD_REQUIRED' && ['entry.paid_amount', 'invoice.paid_amount'].includes(d.target || ''));
  const physicalRole = entryMaterialRole(e, 'physical_image');
  const materialReqs = preferenceState.materialRequirements as Record<string, boolean | undefined>;
  const showPhysicalAction = hasRoles
    ? !!physicalRole && physicalRole.presentation !== 'hidden'
      && (!!e.has_physical || !!physicalRole.quick_action || (typeof physicalRole.required === 'boolean' ? physicalRole.required : (physicalRole.min_count || 0) > 0))
    : !!(materialReqs.physical_image || e.has_physical);

  const paymentCount = Number(e.attachment_types?.payment_screenshot || 0);
  const onlineVerify = verificationVisible(e) && !railway;
  const inspectionBadge = inspectionCardBadge(e);
  const inspectTooltip = (inspectionBadge.tip ? `${inspectionBadge.tip}。` : '') + (onlineVerify
    ? (e.has_inspection ? '左键重新查验或补充；右键打开已有查验单' : '打开官网查验并自动归档 PDF')
    : (e.has_inspection ? '左键补充查验单 PDF；右键打开已有查验单' : '添加查验单 PDF'));

  return {
    id: e.id,
    railway,
    railwayEntry: e as unknown as RailwayEntry,
    titleClass: tcls,
    selected,
    ariaLabel: `${itemCardLabel(e)}，${e.title ? `${e.title}，` : ''}${fmtMoney(e.total)}`,
    titleTooltip: entryTitleTooltip(e),
    showTitleDot: filterState.groupBy !== 'title' && !filterState.activeTitle,
    hasTitle: !!e.title,
    itemTitle,
    owner,
    hasBatches: allBatches.length > 0,
    batchBadges,
    hubBadgeHtml: typeof HubUI !== 'undefined' && typeof HubUI.badgeHtml === 'function'
      ? HubUI.badgeHtml(e as unknown as TidocEntry)
      : '',
    checkBadge: entryCheckBadgeData(e),
    hasManualChanges,
    modifiedTooltip,
    ocrPending: !!e.ocr_pending,
    sellerText: e.seller || '未识别销售方',
    sellerTooltip: e.seller || '',
    invoiceNoText: e.invoice_no || '无发票号',
    invoiceDateText: dateShort(e.invoice_date || ''),
    createdAtText: preferenceState.showCreatedAt && e.created_at ? fmtCreatedMinute(e.created_at) : '',
    notesCur,
    tags: Array.isArray(e.tags) ? e.tags : [],
    batchNote,
    hubCardNoteHtml: typeof HubUI !== 'undefined' && typeof HubUI.cardNoteHtml === 'function'
      ? HubUI.cardNoteHtml(e as unknown as TidocEntry)
      : '',
    totalText: String(fmtMoney(e.total)),
    paidDiff,
    paidCur,
    paidText: String(fmtMoney(paidCur)),
    reimbLocked,
    hasInvoice: !!e.has_invoice,
    invoiceTooltip: e.has_invoice ? '左键补充发票 PDF；右键打开已有材料' : '添加发票 PDF',
    showPaidAction: !railway || paidRequired || paidDiff,
    paidTooltip: paidCur ? '已填写实付金额；点击修改' : '填写实付金额',
    showPayAction: quickRole('payment_screenshot') && (!railway || roleRequired('payment_screenshot') || !!e.has_payment),
    hasPayment: !!e.has_payment,
    paymentCount,
    payTooltip: e.has_payment ? `已有 ${paymentCount} 张付款截图；左键继续添加，右键打开最近一张` : '添加付款截图',
    showInspectAction: quickRole('inspection_pdf') && (!railway || roleRequired('inspection_pdf') || !!e.has_inspection),
    hasInspection: !!e.has_inspection,
    inspectTooltip,
    inspectionBadgeHtml: inspectionBadge.html || '',
    onlineVerify,
    customActions: (e.material_roles || [])
      .filter(role => role.id.startsWith('custom:') && quickRole(role.id))
      .sort((a, b) => (a.order || 0) - (b.order || 0))
      .map(role => {
        const count = e.role_counts?.[role.id] || 0;
        const label = role.label || role.id;
        const title = count ? `已有 ${count} 份${label}；左键继续添加，右键打开最近一份` : `添加${label}`;
        return { id: role.id, label, count, title };
      }),
    showPhysicalAction,
    hasPhysical: !!e.has_physical,
    physicalTooltip: e.has_physical ? '左键继续添加实物图；右键打开已有实物图' : '添加实物图',
    showHubApprove: typeof HubUI !== 'undefined' && typeof HubUI.canQuickApprove === 'function' && HubUI.canQuickApprove(e as unknown as TidocEntry),
    showHubReturn: typeof HubUI !== 'undefined' && typeof HubUI.canQuickReturn === 'function' && HubUI.canQuickReturn(e as unknown as TidocEntry),
    pencilIconHtml: iconPencil(11),
    noteIconHtml: iconNote(12),
  };
}

// 卡片的抬头提示；不在方案抬头列表里时注明（工具栏筛选也有对应的提示点）。
export function entryTitleTooltip(entry: Pick<WorkspaceEntry, 'title' | 'title_profile'>): string {
  const name = entry.title || '';
  if (!name) return '抬头：未填写';
  const titleProfiles = profileState.titleProfiles as Array<{ name?: string }>;
  const configured = !!entry.title_profile || titleProfiles.some((title) => title.name === name);
  return configured ? `抬头：${name}` : `抬头：${name}（方案里没有这个抬头）`;
}

export function itemCardLabel(entry: WorkspaceEntry): string {
  if (typeof RailwayUI !== 'undefined' && RailwayUI.isRailway(entry as unknown as RailwayEntry)) {
    const rail = entry as unknown as RailwayEntry;
    return `${RailwayUI.route(rail)}，乘车人 ${RailwayUI.facts(rail).passenger_name || '未识别'}，发票号 ${entry.invoice_no || '无'}`;
  }
  const fields = entry.fields || {};
  const actual = fields.actual_item_name?.current;
  const item = actual || entry.items?.[0]?.actual_name || entry.items?.[0]?.name || '未填物资名称';
  return `${item}，${entry.seller || '未识别销售方'}，发票号 ${entry.invoice_no || '无'}`;
}
