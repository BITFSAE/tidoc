import type {
  AttachmentRecord,
  EntryRecord,
  ExportPlan,
  GroupedDiagnosticItem,
  MaterialRole,
  OutputDefinition,
  OutputItemSpec,
  RememberedOutputs,
  SchemaDescription,
  SchemaDiagnostic,
  SchemaErrorLike,
  SchemaField,
  SchemaFormInstance,
  SchemeDefinition,
  SettingCatalogSpec,
  TitleProfile,
} from './types';
import { SchemaForm } from '../schema-form';

// 抬头没有指定颜色（neutral，方案里无处设置）时按顺序分配不同的颜色，供卡片底色区分；
// 方案明确指定的颜色保持不变，且不会被分给其他抬头。
export const TITLE_PALETTE = ['blue', 'green', 'purple', 'teal', 'amber', 'red'] as const;

export function titleColors(titles: TitleProfile[]): string[] {
  const explicit = new Set(titles.map((t) => t.color).filter((c): c is string => Boolean(c && c !== 'neutral')));
  const free = TITLE_PALETTE.filter((c) => !explicit.has(c));
  let next = 0;
  return titles.map((t) =>
    t.color && t.color !== 'neutral' ? t.color : free.length ? free[next++ % free.length] : 'neutral',
  );
}

export const labels: Record<string, string> = {
  'entry.default_title_id': '默认抬头',
  'entry.default_paid_to_invoice': '实付初值取发票总额',
  'entry.suggested_tags': '建议标签',
  'profile.reviewer_required': '审核人必填',
  'profile.reviewer_presentation': '审核人显示方式',
  'profile.default_view': '初始报账人视图',
  'payee.personnel_number_label': '人员编号名称',
  'print.default_outputs': '默认输出',
  'print.numbering': '材料编号',
  'print.image_layout': '图片布局',
  'print.content_order': '材料排序',
  'print.amount_basis': '金额口径',
  'print.payee_mode': '收款方式',
  'print.sort_by': '条目排序',
  'assist.cloud_ocr_visible': '显示发票云识别入口',
  'assist.verification_visible': '显示查验入口',
  'transfer.include_notes': '绑定包包含备注',
  'transfer.include_tags': '绑定包包含标签',
};

export const choiceLabels: Record<string, string> = {
  visible: '显示',
  advanced: '高级选项',
  hidden: '隐藏',
  self: '本人报账',
  delegate: '代填',
  invoice: '发票金额',
  paid: '实付金额',
  single: '统一收款',
  by_claimant: '分别收款',
  none: '不含收款信息',
  entry: '按条目',
  role: '按材料',
  selection: '当前选择顺序',
  invoice_date: '发票日期',
  invoice_no: '发票号',
  claimant: '报账人',
  seller: '销售方',
  created_at: '创建时间',
  local: '本地识别',
  cloud: '云识别',
  manual: '手动填写',
  a4_portrait_1: 'A4 纵向，每页 1 张',
  a4_portrait_2: 'A4 纵向，每页 2 张',
  a4_portrait_4: 'A4 纵向，每页 4 张',
  a4_landscape_1: 'A4 横向，每页 1 张',
  a4_landscape_2: 'A4 横向，每页 2 张',
  a4_landscape_4: 'A4 横向，每页 4 张',
};

export const SETTING_GROUPS: Array<{ title: string; keys: string[] }> = [
  { title: '条目录入', keys: ['entry.default_title_id', 'entry.default_paid_to_invoice', 'entry.suggested_tags'] },
  {
    title: '报账人与收款',
    keys: [
      'profile.default_view',
      'profile.reviewer_required',
      'profile.reviewer_presentation',
      'payee.personnel_number_label',
    ],
  },
  {
    title: '打印与导出',
    keys: [
      'print.default_outputs',
      'print.amount_basis',
      'print.payee_mode',
      'print.sort_by',
      'print.content_order',
      'print.numbering',
      'print.image_layout',
    ],
  },
  { title: '识别与查验', keys: ['assist.cloud_ocr_visible', 'assist.verification_visible'] },
  { title: '绑定包', keys: ['transfer.include_notes', 'transfer.include_tags'] },
];

export const settingHelp: Record<string, string> = {
  'entry.default_title_id': '新建或批量导入条目时自动带入；留空则跟随发票识别。新添加的抬头保存后才能选择。',
  'entry.default_paid_to_invoice': '新建或导入时用发票金额填写实付；关闭后留空，等待确认。',
  'entry.suggested_tags': '录入时可一键添加的常用标签，用顿号或逗号分隔。',
  'profile.default_view': '新建、导入条目时是默认本人报账，还是先选择报账人（代填）。',
  'profile.reviewer_required': '开启后，没有填写审核人的条目不会被判为材料齐备。',
  'profile.reviewer_presentation': '审核人输入框在条目表单里的位置。',
  'payee.personnel_number_label': '收款信息里该字段的叫法，例如学号、工号。',
  'print.default_outputs': '打印导出时默认勾选的内容，导出前仍可调整。',
  'print.amount_basis': '导出文档中的金额按发票金额还是实付金额填写。',
  'print.payee_mode': '导出文档里的收款信息：统一收款、按报账人分别收款，或不含收款信息。',
  'print.sort_by': '导出时条目的排列顺序。',
  'print.content_order': '材料 PDF 按条目逐条排列，还是按材料类型归并。',
  'print.numbering': '在合并后的材料 PDF 页面上标注编号。',
  'print.image_layout': '图片类材料在材料 PDF 里的纸张方向与每页张数。',
  'assist.cloud_ocr_visible': '在云识别窗口中提供发票识别。',
  'assist.verification_visible': '在条目里显示发票查验入口。',
  'transfer.include_notes': '导出绑定包时带上条目备注、材料备注及备注修改记录。',
  'transfer.include_tags': '关闭后，导出的绑定包不带条目标签。',
};

export const outputTypeLabels: Record<string, string> = {
  docx: 'Word 文档',
  pdf_bundle: '材料 PDF',
  xlsx: 'Excel 表格',
  attachment_zip: '附件整理包',
};

export const accountTypeLabels: Record<string, string> = {
  personal_bank: '个人银行账户',
  corporate_bank: '单位银行账户',
  none: '不使用账户',
};

export const TITLES_KEY = 'scheme:titles';
export const REQUIREMENT_PREFIX = 'scheme:requirement:';
export const REQUIREMENT_ROWS: ReadonlyArray<readonly [string, string, string]> = [
  ['payment_screenshot', '付款截图', '付款凭证图片。'],
  ['physical_image', '实物图', '物资照片。'],
  ['inspection_pdf', '查验单', '发票查验单 PDF。'],
  ['paid_amount', '实付金额', '实际支付金额；没有填写时条目不算材料齐备。'],
];

export const titleList = (titles?: TitleProfile[] | null): Array<{ name: string; tax_id: string }> =>
  (titles || []).map((t) => ({ name: t.name || '', tax_id: t.tax_id || '' }));

export const formatTime = (value: unknown): string => String(value || '').replace('T', ' ').slice(0, 16);

export const normalized = (value: unknown): string =>
  Array.isArray(value)
    ? JSON.stringify([...value].sort())
    : JSON.stringify(value === '' || value === undefined ? null : value);

export const sameValue = (a: unknown, b: unknown): boolean => normalized(a) === normalized(b);

export function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error && (error as SchemaErrorLike).message) {
    return String((error as SchemaErrorLike).message);
  }
  return error instanceof Error ? error.message : String(error);
}

export function groupedDiagnostics(items?: SchemaDiagnostic[] | null): GroupedDiagnosticItem[] {
  const grouped = new Map<string, GroupedDiagnosticItem>();
  for (const item of items || []) {
    const level: 'blocked' | 'warning' | 'info' = ['required', 'blocked'].includes(item.severity || '')
      ? 'blocked'
      : item.severity === 'warning'
        ? 'warning'
        : 'info';
    const key = JSON.stringify([level, item.code || '', item.message || '']);
    if (!grouped.has(key)) grouped.set(key, { ...item, level, sources: [] });
    grouped.get(key)!.sources.push(...(item.sources || [item]));
  }
  return [...grouped.values()];
}

export interface DiagnosticDisplayRow {
  message: string;
  scope: string;
  scopeTitle: string;
  missingFields: string;
}

export interface DiagnosticDisplaySection {
  level: 'blocked' | 'warning' | 'info';
  title: string;
  label: string;
  rows: DiagnosticDisplayRow[];
}

export function buildDiagnosticSections(
  items: SchemaDiagnostic[] | null | undefined,
  entries: EntryRecord[] = [],
  blockedTitle = '需处理',
): DiagnosticDisplaySection[] {
  const grouped = groupedDiagnostics(items);
  const known = new Map(entries.map((entry) => [entry.id, entry]));
  const sectionLabels: Record<'blocked' | 'warning' | 'info', string> = {
    blocked: blockedTitle,
    warning: '提醒',
    info: '提示',
  };
  const payeeFields: Record<string, string> = {
    'payee.name': '收款人姓名',
    'payee.bank_name': '开户行',
    'payee.account_number': '账号',
  };

  const sections: DiagnosticDisplaySection[] = [];
  for (const level of ['blocked', 'warning', 'info'] as const) {
    const list = grouped.filter((item) => item.level === level);
    if (!list.length) continue;
    const rows: DiagnosticDisplayRow[] = list.map((item) => {
      const ids = [
        ...new Set(
          item.sources
            .map((source) => source.entry_id || (source.target && known.has(source.target) ? source.target : null))
            .filter((x): x is string => Boolean(x)),
        ),
      ];
      const names = ids.map((id) => known.get(id)?.invoice_no).filter((x): x is string => Boolean(x));
      const scope =
        ids.length === 1 ? (names[0] ? '发票 ' + names[0] : '1 个条目') : ids.length > 1 ? `涉及 ${ids.length} 个条目` : '';
      const missing =
        item.code === 'MISSING_PAYEE_FIELD'
          ? [...new Set(item.sources.map((source) => (source.target ? payeeFields[source.target] : undefined)).filter((x): x is string => Boolean(x)))]
          : [];
      return {
        message: item.message || item.code || '',
        scope,
        scopeTitle: names.length ? names.join('、') : '',
        missingFields: missing.length ? `需补充：${missing.join('、')}` : '',
      };
    });
    sections.push({
      level,
      label: sectionLabels[level],
      title: `${sectionLabels[level]} · ${list.length} 项`,
      rows,
    });
  }
  return sections;
}

export function buildOutputSettingsSpec(
  definition: Pick<SchemeDefinition, 'scheme' | 'effective_settings'>,
  catalog: Record<string, SettingCatalogSpec>,
  keys: string[],
  values: Record<string, unknown> = {},
): { description: SchemaDescription; catalog: Record<string, SettingCatalogSpec> } {
  const fields: SchemaField[] = keys.map((key) => {
    const spec = catalog[key];
    const policy = definition.scheme.settings[key] || {};
    const fixed = 'fixed' in policy || policy.editable === false;
    return {
      id: key,
      label: labels[key] || key,
      type: 'select',
      editable: !fixed,
      presentation: 'visible',
      options: (spec.type === 'boolean' ? ['true', 'false'] : spec.enum || []).map((value) => ({
        value,
        label: value === 'true' ? '开启' : value === 'false' ? '关闭' : choiceLabels[value] || value,
      })),
      help: fixed ? '由方案固定。' : '留空沿用方案或批次设置。',
    };
  });
  const shown: Record<string, unknown> = { ...values };
  for (const key of keys) {
    const policy = definition.scheme.settings[key] || {};
    if ('fixed' in policy || policy.editable === false) {
      shown[key] = policy.fixed ?? definition.effective_settings?.[key] ?? policy.default;
    }
  }
  const description: SchemaDescription = {
    fields,
    values: Object.fromEntries(
      Object.entries(shown).map(([key, value]) => [key, typeof value === 'boolean' ? String(value) : value]),
    ),
  };
  return { description, catalog };
}

export function normalizeOutputSettingsValues(
  rawValues: Record<string, unknown>,
  catalog: Record<string, SettingCatalogSpec>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(rawValues)
      .filter(([, value]) => value !== null)
      .map(([key, value]) => [key, catalog[key].type === 'boolean' ? value === 'true' : value]),
  );
}

export function outputSettingsForm(
  definition: Pick<SchemeDefinition, 'scheme' | 'effective_settings'>,
  catalog: Record<string, SettingCatalogSpec>,
  keys: string[],
  values: Record<string, unknown> = {},
): SchemaFormInstance {
  const { description } = buildOutputSettingsSpec(definition, catalog, keys, values);
  const form = SchemaForm.create(description);
  return {
    ...form,
    values() {
      return normalizeOutputSettingsValues(form.values(), catalog);
    },
  };
}

// ---- 打印导出决策逻辑 -----------------------------------------------------
export const GENERIC_OUTPUTS: OutputDefinition[] = [
  { id: 'generic_overview', label: '总览 Excel', type: 'xlsx', payee_mode: 'none' },
  { id: 'generic_attachments', label: '附件整理包', type: 'attachment_zip', payee_mode: 'none' },
  { id: 'generic_materials', label: '材料 PDF', type: 'pdf_bundle', payee_mode: 'none' },
];

export const MATERIAL_OUTPUTS: OutputDefinition[] = (
  [
    ['invoice', '发票'],
    ['payment_screenshot', '付款截图'],
    ['inspection_pdf', '查验单'],
    ['physical_image', '实物图'],
    ['other', '其他材料'],
  ] as const
).map(([role, label]) => ({
  id: 'generic_pdf_' + role,
  label: label + ' PDF',
  type: 'pdf_bundle',
  payee_mode: 'none',
  pdf: { include_roles: [role] },
}));

export const MATERIAL_ROLE_OF_TYPE: Record<string, string> = {
  invoice_pdf: 'invoice',
  invoice_xml: 'invoice',
  payment_screenshot: 'payment_screenshot',
  physical_image: 'physical_image',
  inspection_pdf: 'inspection_pdf',
};

export const MATERIAL_ORDER: Record<string, number> = {
  invoice: 0,
  payment_screenshot: 1,
  physical_image: 2,
  inspection_pdf: 3,
  other: 4,
};

export const PDF_PAGE_LAYOUT_OPTS: ReadonlyArray<readonly [string, string]> = [
  ['preserve', '原尺寸（每页 1 张）'],
  ['a4_landscape_1', 'A4 横版 · 每页 1 张'],
  ['a4_landscape_2', 'A4 横版 · 每页 2 张'],
  ['a4_landscape_4', 'A4 横版 · 每页 4 张'],
  ['a4_portrait_1', 'A4 竖版 · 每页 1 张'],
  ['a4_portrait_2', 'A4 竖版 · 每页 2 张'],
  ['a4_portrait_4', 'A4 竖版 · 每页 4 张'],
];

export const ADJUST_GROUPS: Array<{
  id: string;
  keys: string[];
  applies: (output: OutputDefinition) => boolean;
}> = [
  { id: 'common', keys: ['print.amount_basis', 'print.sort_by'], applies: () => true },
  {
    id: 'pdf',
    keys: ['print.numbering', 'print.image_layout', 'print.content_order'],
    applies: (output) => output.type === 'pdf_bundle',
  },
];

export const OUTPUT_MEMORY_PREFIX = 'tidoc.export.outputs.';

export const needsPayee = (output: OutputDefinition): boolean =>
  !!output.payee_mode && output.payee_mode !== 'none';

export function outputPayeeMode(definition: SchemeDefinition | null | undefined, output: OutputDefinition): string {
  if (!needsPayee(output)) return 'none';
  const configured = String(definition?.effective_settings?.['print.payee_mode'] ?? 'none');
  const declaredByScheme = !!definition?.scheme?.settings?.['print.payee_mode'];
  return declaredByScheme || configured !== 'none' ? configured : output.payee_mode || 'none';
}

export function payeeModes(definition?: SchemeDefinition | null): Set<string> {
  const modes = new Set((definition?.outputs || []).map((output) => outputPayeeMode(definition, output)));
  modes.delete('none');
  return modes;
}

export const supportsPayee = (definition?: SchemeDefinition | null): boolean =>
  (definition?.outputs || []).some(needsPayee);

export const usesPayee = (definition?: SchemeDefinition | null): boolean =>
  payeeModes(definition).size > 0;

export function settingApplies(key: string, definition?: SchemeDefinition | null): boolean {
  if (key === 'assist.payment_ocr') return false;
  const outputs = definition?.outputs || [];
  if (key === 'print.payee_mode' || key === 'payee.personnel_number_label') return supportsPayee(definition);
  if (['print.numbering', 'print.image_layout', 'print.content_order'].includes(key)) {
    return outputs.some((output) => output.type === 'pdf_bundle');
  }
  if (key === 'entry.default_title_id') return (definition?.scheme?.titles || []).length > 0;
  return true;
}

export function materialSplitOutputs(entries: EntryRecord[] | null | undefined): OutputDefinition[] {
  const builtin = new Map(
    MATERIAL_OUTPUTS.map((output, index) => [output.pdf!.include_roles![0], { output, index }]),
  );
  const printable = /\.(pdf|png|jpe?g)$/i;
  const found = new Map<string, { definition: MaterialRole | null; printable: boolean; invoicePdf: boolean }>();
  for (const entry of entries || []) {
    const roles = new Map((entry.material_roles || []).map((role) => [role.id, role]));
    for (const attachment of entry.attachments || []) {
      const role = attachment.role_id || MATERIAL_ROLE_OF_TYPE[attachment.type] || 'other';
      if (!builtin.has(role)) continue;
      const item = found.get(role) || { definition: null, printable: false, invoicePdf: false };
      if (!item.definition && roles.has(role)) item.definition = roles.get(role) || null;
      if (
        printable.test(String(attachment.original_name || '')) ||
        printable.test(String(attachment.stored_path || ''))
      ) {
        item.printable = true;
      }
      if (attachment.type === 'invoice_pdf') item.invoicePdf = true;
      found.set(role, item);
    }
  }
  return [...found.entries()]
    .filter(([role, item]) => item.printable && (role !== 'invoice' || item.invoicePdf))
    .sort(
      ([a], [b]) =>
        (found.get(a)!.definition?.order ?? MATERIAL_ORDER[a]) -
          (found.get(b)!.definition?.order ?? MATERIAL_ORDER[b]) ||
        MATERIAL_ORDER[a] - MATERIAL_ORDER[b],
    )
    .map(([role]) => ({ ...builtin.get(role)!.output }));
}

export function mergeMaterialMemory(
  chosen: string[],
  last: string[],
  visible: Set<string>,
  materialIds: Set<string>,
): string[] {
  const ids = [...chosen];
  for (const id of last) {
    if (!visible.has(id) && materialIds.has(id) && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

export function exportOutputRows(items: OutputItemSpec[]): OutputItemSpec[] {
  const rows: OutputItemSpec[] = items.map((item): OutputItemSpec => ({ ...item, alternatives: [] }));
  for (const generic of GENERIC_OUTPUTS) {
    const matches = rows.filter((item) => item.output.type === generic.type);
    const fallback: OutputItemSpec = { output: generic, binding: '', definition: null };
    if (matches.length) {
      const primary = matches[0];
      const output = primary.output;
      const effSettings = primary.definition?.effective_settings || {};
      const policies = primary.definition?.scheme?.settings || {};
      const effective = (key: string, defaultVal: unknown, declared: unknown) =>
        key in policies || (effSettings[key] ?? defaultVal) !== defaultVal
          ? (effSettings[key] ?? defaultVal)
          : (declared ?? defaultVal);
      const sameOverview =
        matches.length === 1 &&
        output.type === 'xlsx' &&
        !output.columns?.length &&
        !output.group_by?.length &&
        !output.when &&
        !output.required_fields?.length &&
        (output.rows || 'invoice_summary') === 'invoice_summary' &&
        outputPayeeMode(primary.definition, output) === 'none' &&
        effective('print.amount_basis', 'invoice', output.amount_basis) === 'invoice' &&
        effective('print.sort_by', 'selection', output.sort_by) === 'selection' &&
        (['freeze_header', 'filter', 'totals'] as const).every(
          (key) => (output.xlsx?.[key] ?? (key === 'totals' ? output.totals : undefined) ?? true) === true,
        );
      if (!sameOverview) {
        primary.alternatives = [
          { output: primary.output, binding: primary.binding, definition: primary.definition },
          fallback,
        ];
      }
      if (matches.length === 1) primary.label = generic.label;
    } else {
      rows.push({ ...fallback, alternatives: [] });
    }
  }
  return rows;
}

export function outputDescription(output: OutputDefinition, definition?: SchemeDefinition | null): string {
  if (output.type === 'pdf_bundle') {
    const roles = output.pdf?.roles || output.pdf?.include_roles;
    const names = new Map<string, string>([
      ['invoice', '发票'],
      ['payment_screenshot', '付款截图'],
      ['inspection_pdf', '查验单'],
      ['physical_image', '实物图'],
      ['other', '其他材料'],
      ...(definition?.materials || []).map((role): [string, string] => [role.id, role.label || role.id]),
    ]);
    return roles
      ? '拼接' + roles.map((role) => names.get(role) || '自定义材料').join('、')
      : definition
        ? '按方案指定的材料范围拼接'
        : '拼接全部可打印材料';
  }
  if (output.type === 'attachment_zip') {
    const grouping = output.attachments?.group_by || ['title', 'entry'];
    return grouping.includes('claimant') ? '按抬头、报账人整理原文件' : '按抬头、每个条目整理原文件';
  }
  if (output.type === 'xlsx') {
    return output.columns?.length ? '按方案指定的列汇总' : '汇总条目、金额、材料状态和备注';
  }
  return '';
}

export const configuredOutputs = (definition?: SchemeDefinition | null): string[] | null => {
  const configured = definition?.effective_settings?.['print.default_outputs'] ?? definition?.scheme?.default_outputs ?? null;
  return Array.isArray(configured) ? configured.map(String) : null;
};

export function defaultSelected(
  definition: SchemeDefinition | null | undefined,
  output: OutputDefinition,
  remembered: RememberedOutputs | null | undefined,
  currentDefinition: SchemeDefinition | null | undefined = definition,
): boolean {
  const configured = configuredOutputs(currentDefinition);
  const ids =
    configured ??
    (remembered && Array.isArray(remembered.ids) && remembered.base === 'null' ? remembered.ids : null);
  return ids != null ? ids.includes(output.id) : !!output.default_selected;
}

export const usesExportDate = ({ output, binding }: Pick<OutputItemSpec, 'output' | 'binding'>): boolean =>
  !!binding && ['docx', 'xlsx'].includes(output.type);

export function exportRowState(
  selected: Array<Pick<OutputItemSpec, 'definition' | 'output' | 'binding'>>,
): { date: boolean; payee: boolean; byClaimantOnly: boolean } {
  const modes = selected
    .map((item) => outputPayeeMode(item.definition, item.output))
    .filter((mode) => mode !== 'none');
  return {
    date: selected.some(usesExportDate),
    payee: modes.length > 0,
    byClaimantOnly: modes.length > 0 && !modes.includes('single'),
  };
}

export const runStep = (plan: ExportPlan | null | undefined, warned: boolean): 'execute' | 'check' =>
  plan && plan.ok && warned ? 'execute' : 'check';

export function afterCheck(candidate: ExportPlan | null | undefined): 'stop' | 'warn' | 'execute' {
  if (!candidate || !candidate.ok) return 'stop';
  return (candidate.diagnostics || []).some((d) => d.severity === 'warning') ? 'warn' : 'execute';
}

export function splitDiagnostics(
  candidate: { diagnostics?: SchemaDiagnostic[] } | null | undefined,
): { blocking: GroupedDiagnosticItem[]; warnings: GroupedDiagnosticItem[] } {
  const list = groupedDiagnostics(candidate?.diagnostics);
  return {
    blocking: list.filter((d) => d.level === 'blocked'),
    warnings: list.filter((d) => d.level !== 'blocked'),
  };
}

export function roleAttachments(entry: EntryRecord, roleId: string): AttachmentRecord[] {
  return (entry.attachments || []).filter(
    (a) =>
      (a.role_id || (['invoice_pdf', 'invoice_xml'].includes(a.type) ? 'invoice' : a.type)) === roleId &&
      (!a.role_definition_revision_id || a.role_definition_revision_id === entry.scheme_revision_id),
  );
}

export function reviewerRequiredFor(effectiveSettings: Record<string, unknown>): boolean {
  return effectiveSettings['profile.reviewer_required'] === true;
}
