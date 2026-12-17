import {
  choiceLabels,
  labels,
  needsPayee,
  outputTypeLabels,
  REQUIREMENT_PREFIX,
  REQUIREMENT_ROWS,
  sameValue,
  SETTING_GROUPS,
  settingApplies,
  settingHelp,
  supportsPayee,
} from './logic';
import type { SettingRowModel } from './SchemeSettingRow.vue';
import type { SchemeRecord, SettingCatalogSpec } from './types';

export interface RequirementRowState {
  key: string;
  fullKey: string;
  label: string;
  help: string;
  baseline: boolean;
  initial: boolean;
  value: boolean;
}

export interface FixedMaterialRow {
  id: string;
  label: string;
  help: string;
  state: string;
}

export interface SettingGroupSection {
  title: string;
  keys: string[];
}

export interface SchemeContentSection {
  title: string;
  items: Array<{ primary: string; secondary: string }>;
}

export function toRawSettingValue(kind: SettingRowModel['kind'], val: unknown): unknown {
  if (kind === 'select') return val ?? '';
  if (kind === 'boolean') return val === true;
  if (kind === 'multiselect') return Array.isArray(val) ? [...val] : [];
  if (kind === 'tags') return Array.isArray(val) ? val.join('、') : '';
  return val ?? '';
}

export function getNormalizedSettingValue(item: SettingRowModel): unknown {
  if (item.kind === 'select') {
    const s = String(item.rawValue ?? '');
    return s === '' ? null : s;
  }
  if (item.kind === 'boolean') return item.rawValue === true;
  if (item.kind === 'multiselect') {
    return Array.isArray(item.rawValue) ? [...item.rawValue] : [];
  }
  if (item.kind === 'tags') {
    return [
      ...new Set(
        String(item.rawValue ?? '')
          .split(/[、,，;；\n]+/)
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ];
  }
  return String(item.rawValue ?? '').trim() || null;
}

export function buildRequirementRows(scheme: SchemeRecord): RequirementRowState[] {
  const reqCurrent = scheme.requirements || {};
  const reqBaseline = scheme.requirements_baseline || {};
  const declared = Array.isArray(scheme.definition.declared_materials)
    ? new Set(scheme.definition.declared_materials)
    : null;
  const hiddenMaterials = new Set(
    (scheme.definition.materials || [])
      .filter(
        (role) =>
          role.presentation === 'hidden' ||
          (declared && !declared.has(role.id) && !((role.min_count || 0) > 0)),
      )
      .map((role) => role.id),
  );
  return REQUIREMENT_ROWS.filter(
    ([key]) => key in reqCurrent && !hiddenMaterials.has(key),
  ).map(([key, label, help]) => ({
    key,
    fullKey: REQUIREMENT_PREFIX + key,
    label,
    help,
    baseline: reqBaseline[key] === true,
    initial: reqCurrent[key] === true,
    value: reqCurrent[key] === true,
  }));
}

export function buildSettingItems(nextScheme: SchemeRecord): {
  items: Record<string, SettingRowModel>;
  visibleKeys: string[];
  advancedOpen: boolean;
} {
  const descriptions: Record<string, SettingCatalogSpec> =
    nextScheme.settings_descriptions || nextScheme.settings_catalog || {};
  const policies = nextScheme.definition.scheme.settings || {};
  const visibleKeys = Object.keys(descriptions).filter(
    (key) => policies[key]?.presentation !== 'hidden' && settingApplies(key, nextScheme.definition),
  );
  const items: Record<string, SettingRowModel> = {};

  for (const key of visibleKeys) {
    let spec = descriptions[key];
    const policy = policies[key] || {};
    const locked = 'fixed' in policy || policy.editable === false;
    let declaredPayeeMode: string | null = null;
    if (
      key === 'print.payee_mode' &&
      supportsPayee(nextScheme.definition) &&
      !nextScheme.definition.scheme.settings?.[key]
    ) {
      const payeeOutput = nextScheme.definition.outputs.find(needsPayee);
      declaredPayeeMode = payeeOutput?.payee_mode || null;
      const unset = !spec.value || spec.value === 'none';
      spec = {
        ...spec,
        value: unset ? declaredPayeeMode : spec.value,
        default: declaredPayeeMode,
        enum: (spec.enum || []).filter((item) => item !== 'none'),
      };
    }
    const rawBaseline = locked
      ? spec.value
      : (nextScheme.settings_baseline?.[key] ?? spec.default ?? null);
    const baseline =
      declaredPayeeMode && (rawBaseline === 'none' || rawBaseline == null)
        ? declaredPayeeMode
        : rawBaseline;
    const initial = spec.value;

    let kind: SettingRowModel['kind'] = 'text';
    let options: Array<{ value: string; label: string }> | undefined;
    let stacked = false;
    let placeholder = '';

    if (key === 'entry.default_title_id' || spec.type === 'select') {
      kind = 'select';
      options =
        key === 'entry.default_title_id'
          ? [
              { value: '', label: '跟随发票识别' },
              ...nextScheme.definition.scheme.titles.map((t) => ({
                value: t.id || '',
                label: t.short_name || t.name,
              })),
            ]
          : (spec.enum || []).map((item) => ({ value: item, label: choiceLabels[item] || item }));
    } else if (spec.type === 'boolean') {
      kind = 'boolean';
    } else if (
      key === 'print.default_outputs' ||
      (spec.type === 'multiselect' && key !== 'entry.suggested_tags')
    ) {
      kind = 'multiselect';
      stacked = true;
      options =
        key === 'print.default_outputs'
          ? nextScheme.definition.outputs.map((o) => ({ value: o.id, label: o.label }))
          : (spec.enum || []).map((item) => ({ value: item, label: choiceLabels[item] || item }));
    } else if (key === 'entry.suggested_tags') {
      kind = 'tags';
      stacked = true;
      placeholder = '例如：差旅、办公、已报销';
    } else {
      kind = 'text';
      if (spec.default) placeholder = String(spec.default);
    }

    items[key] = {
      key,
      label: labels[key] || spec.label || key,
      help: settingHelp[key] || '',
      locked,
      baseline,
      initial,
      kind,
      options,
      placeholder,
      stacked,
      rawValue: toRawSettingValue(kind, initial),
    };
  }

  const advancedOpen = visibleKeys
    .filter((key) => policies[key]?.presentation === 'advanced')
    .some((key) => !sameValue(getNormalizedSettingValue(items[key]), items[key].initial));

  return { items, visibleKeys, advancedOpen };
}

export function buildSchemeChips(scheme: SchemeRecord): string[] {
  const manifest = scheme.definition.manifest;
  return [
    `版本 ${scheme.package_version}`,
    `${scheme.definition.scheme.titles.length} 个抬头`,
    `${scheme.definition.materials.length} 类材料`,
    `${scheme.definition.outputs.length} 项输出`,
    ...(manifest.author ? [`作者 ${manifest.author}`] : []),
  ];
}

export function buildFixedMaterials(scheme: SchemeRecord): FixedMaterialRow[] {
  const builtin = ['invoice', 'payment_screenshot', 'physical_image', 'inspection_pdf'];
  const rows: FixedMaterialRow[] = [
    { id: 'invoice', label: '发票', help: '发票 PDF 或 XML；始终必需。', state: '必需' },
  ];
  for (const role of scheme.definition.materials || []) {
    if (role.presentation === 'hidden') continue;
    if (builtin.includes(role.id) || (role.id === 'other' && !((role.min_count || 0) > 0))) continue;
    const need = (role.min_count || 0) > 0 ? `必需，至少 ${role.min_count} 份` : '可选';
    rows.push({
      id: role.id,
      label: role.label || role.id,
      help: '由方案规定，不能在这里修改。',
      state: need + (role.max_count != null ? `，最多 ${role.max_count} 份` : ''),
    });
  }
  return rows;
}

export function buildGroupedSettingSections(
  scheme: SchemeRecord,
  visibleKeys: string[],
): SettingGroupSection[] {
  const policies = scheme.definition.scheme.settings || {};
  const grouped = new Set(SETTING_GROUPS.flatMap((g) => g.keys));
  const advSet = new Set(
    visibleKeys.filter((key) => policies[key]?.presentation === 'advanced'),
  );
  const mainKeys = (keys: string[]) =>
    keys.filter((key) => visibleKeys.includes(key) && !advSet.has(key));
  return [
    ...SETTING_GROUPS.map((g) => ({
      title: g.title === '报账人与收款' && !supportsPayee(scheme.definition) ? '报账人' : g.title,
      keys: mainKeys(g.keys),
    })),
    {
      title: '其他设置',
      keys: mainKeys(visibleKeys.filter((key) => !grouped.has(key))),
    },
  ].filter((g) => g.keys.length > 0);
}

export function buildContentSections(scheme: SchemeRecord): SchemeContentSection[] {
  const def = scheme.definition;
  return [
    {
      title: '输出',
      items: def.outputs.map((o) => ({
        primary: o.label,
        secondary: outputTypeLabels[o.type] || o.type,
      })),
    },
    {
      title: '条件规则',
      items: def.rules.map((r) => ({ primary: r.message, secondary: '' })),
    },
  ].filter((s) => s.items.length > 0);
}

export function buildSchemeUpdatePayload(params: {
  isTitlesDirty: boolean;
  normalizedTitles: Array<{ name: string; tax_id: string }>;
  requirementRows: RequirementRowState[];
  visibleKeys: string[];
  settingItems: Record<string, SettingRowModel>;
}): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  const clear: string[] = [];
  const changes: Record<string, unknown> = {};
  const requirements: Record<string, boolean> = {};

  if (params.isTitlesDirty) {
    changes.titles = params.normalizedTitles;
  }
  for (const row of params.requirementRows) {
    if (!sameValue(row.value, row.initial)) {
      requirements[row.key] = row.value;
    }
  }
  for (const key of params.visibleKeys) {
    const item = params.settingItems[key];
    if (!item) continue;
    const value = getNormalizedSettingValue(item);
    if (sameValue(value, item.initial)) continue;
    if (sameValue(value, item.baseline)) clear.push(key);
    else values[key] = value;
  }
  if (Object.keys(requirements).length) changes.material_requirements = requirements;

  return {
    ...changes,
    settings: values,
    clear,
  };
}
