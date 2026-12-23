import { RailwayUI } from '../railway-ui';
import { preferenceState } from '../workspace/state';
import { fmtMoney } from '../workspace/common';
import { attachmentRoleId, verificationVisible } from '../workspace/entries';
import { inspectionCountText } from '../workspace/actions';
import type {
  AttachmentGroupSpec,
  EntryAttachment,
  EntryDetail,
  MaterialRole,
} from './types';

export const PAY_AI_STATUS: Record<string, string> = {
  recognized: '已识别',
  review: '需核对',
  unrecognized: '未识别到金额',
  error: '识别失败',
  pending: '未识别',
};

export const ATTACHMENT_TYPE_OPTS: ReadonlyArray<readonly [string, string]> = [
  ['payment_screenshot', '付款截图'],
  ['physical_image', '实物图'],
  ['invoice_pdf', '发票 PDF'],
  ['invoice_xml', '发票 XML'],
  ['inspection_pdf', '查验单 PDF'],
  ['other', '其他'],
];

export const BUILTIN_ROLE_HINTS: Record<string, string> = {
  invoice: '这里只补充同一张发票的 PDF 或 XML。另一张发票请单独新建条目。',
  payment_screenshot: '同一张发票分多次付款时，可一次选择多张付款截图。',
  physical_image: '可一次选择多张实物图。',
  inspection_pdf: '上传发票查验单 PDF。',
  other: '',
};

export interface PaymentBadgeInfo {
  warn: boolean;
  text: string;
  tip: string;
  suffix: string;
}

export function paymentAttachmentBadgeInfo(a: Partial<EntryAttachment>): PaymentBadgeInfo | null {
  if (!a.recognition_status) return null;
  const warn = a.recognition_status !== 'recognized';
  const text = String(a.recognized_value ? fmtMoney(a.recognized_value) : PAY_AI_STATUS[a.recognition_status] || '');
  const tip = `付款截图 AI 识别：${PAY_AI_STATUS[a.recognition_status] || a.recognition_status}${a.recognized_value ? ` ${fmtMoney(a.recognized_value)}` : ''}`;
  const suffix = warn && a.recognized_value ? ' · 需核对' : '';
  return { warn, text, tip, suffix };
}

export interface InspectionHintInfo {
  text: string;
  warn: boolean;
}

// 查验单正文里的次数写在文件名下面：第 2 次或以后、读不出次数、号码与条目不同都用提醒色。
export function inspectionAttachmentHintInfo(
  a: Partial<EntryAttachment>,
  entryInvoiceNo?: string,
): InspectionHintInfo | null {
  const info = a.inspection;
  if (!info) return null;
  const mismatch = !!(info.invoice_no && entryInvoiceNo && info.invoice_no !== entryInvoiceNo);
  const parts = [inspectionCountText(info)];
  if (!info.count) parts.push('请打开核对是否为第 1 次查验');
  if (mismatch) parts.push(`正文发票号码 ${info.invoice_no} 与条目不一致`);
  const warn = mismatch || !info.count || info.count > 1;
  return { text: parts.join(' · '), warn };
}

export function completenessLineText(detail: EntryDetail): string {
  // 缺哪些材料由「报账材料」分组逐项标注，这里只在齐全时给一句确认，避免重复。
  if (!detail.completeness?.ready) return '';
  const detailPaidRequired = typeof detail.paid_required === 'boolean'
    ? detail.paid_required
    : (detail.diagnostics || []).some(
      (d) => d.code === 'RULE_FIELD_REQUIRED' && ['entry.paid_amount', 'invoice.paid_amount'].includes(d.target || ''),
    );
  const hasPaid = !!(detail.fields?.paid_amount?.current || '').trim();
  const showPaid = (detailPaidRequired || hasPaid)
    && (!(typeof RailwayUI !== 'undefined' && RailwayUI.isRailway(detail)) || detailPaidRequired);
  // 识别提醒不影响材料齐备，但此时发票内容还没核对完，不能写「校验通过」。
  return detail.check_status === 'warning' && (detail.check_open || []).length
    ? `材料齐全${showPaid ? '、实付已填' : ''}；识别提醒还需要核对。`
    : `材料齐全${showPaid ? '、实付已填、' : '，'}校验通过。`;
}

export function isLiveEntryAttachment(attachment: EntryAttachment, entry: EntryDetail): boolean {
  return !attachment.role_definition_revision_id
    || attachment.role_definition_revision_id === entry.scheme_revision_id;
}

export function sortedEntryMaterialRoles(entry: EntryDetail): MaterialRole[] {
  return (entry.material_roles || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0));
}

export function buildAttachmentGroups(
  entry: EntryDetail,
  railway: boolean,
): { groups: AttachmentGroupSpec[]; loose: EntryAttachment[] } {
  const atts = entry.attachments || [];
  const roles = sortedEntryMaterialRoles(entry);
  const verifyOnline = verificationVisible(entry) && !railway;

  if (roles.length) {
    const requiredRoleIds = new Set(
      roles
        .filter((role) => (typeof role.required === 'boolean' ? role.required : (role.min_count || 0) > 0))
        .map((role) => role.id),
    );
    (entry.diagnostics || []).forEach((d) => {
      if (d.code && ['MATERIAL_REQUIRED', 'RULE_MATERIAL_REQUIRED'].includes(d.code) && d.target) {
        requiredRoleIds.add(d.target);
      }
    });

    const shownIds = new Set<string>();
    const groups: AttachmentGroupSpec[] = [];
    for (const role of roles) {
      const list = atts.filter((a) => isLiveEntryAttachment(a, entry) && attachmentRoleId(a) === role.id);
      const required = requiredRoleIds.has(role.id);
      // 隐藏的角色只在已有材料时出现；实物图与"其他材料"沿用"必需或已有才显示"，方案自定义的材料总是显示以便添加。
      if (role.presentation === 'hidden' && !list.length) continue;
      if (['physical_image', 'other'].includes(role.id) && !list.length && !required && !role.quick_action) continue;
      shownIds.add(role.id);
      const custom = role.id.startsWith('custom:');
      const label = role.label || role.id;
      groups.push({
        key: role.id,
        label,
        list,
        required,
        hint: BUILTIN_ROLE_HINTS[role.id] ?? `上传${label}${role.extensions?.length ? `（${role.extensions.join(' ')}）` : ''}。`,
        addType: role.id === 'invoice' ? 'invoice_pdf' : custom ? 'other' : role.id,
        roleId: custom ? role.id : '',
        online: role.id === 'inspection_pdf' && verifyOnline,
      });
    }
    const loose = atts.filter((a) => !(isLiveEntryAttachment(a, entry) && shownIds.has(attachmentRoleId(a))));
    return { groups, loose };
  }

  const reqs = preferenceState.materialRequirements || {};
  const legacyGroup = (key: string, label: string, types: string[], hint: string): AttachmentGroupSpec => ({
    key,
    label,
    list: atts.filter((a) => types.includes(a.type)),
    required: key in reqs ? reqs[key] !== false : false,
    hint,
    addType: types[0],
    roleId: '',
    online: key === 'inspection_pdf',
  });

  const groups: AttachmentGroupSpec[] = [
    legacyGroup('invoice', '发票', ['invoice_pdf', 'invoice_xml'], BUILTIN_ROLE_HINTS.invoice),
    legacyGroup('payment_screenshot', '付款截图', ['payment_screenshot'], BUILTIN_ROLE_HINTS.payment_screenshot),
  ];
  if (reqs.physical_image || atts.some((a) => a.type === 'physical_image')) {
    groups.push(legacyGroup('physical_image', '实物图', ['physical_image'], BUILTIN_ROLE_HINTS.physical_image));
  }
  groups.push(legacyGroup('inspection_pdf', '查验单', ['inspection_pdf'], BUILTIN_ROLE_HINTS.inspection_pdf));
  if (atts.some((a) => a.type === 'other')) {
    groups.push(legacyGroup('other', '其他', ['other'], ''));
  }
  return { groups, loose: [] };
}
