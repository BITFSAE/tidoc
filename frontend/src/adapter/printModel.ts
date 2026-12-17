import type { OutputRowModel } from './ExportOutputItem.vue';
import {
  ADJUST_GROUPS,
  choiceLabels,
  configuredOutputs,
  defaultSelected,
  exportOutputRows,
  GENERIC_OUTPUTS,
  labels,
  MATERIAL_OUTPUTS,
  materialSplitOutputs,
  mergeMaterialMemory,
  OUTPUT_MEMORY_PREFIX,
  outputDescription,
  settingApplies,
  settingHelp,
} from './logic';
import type {
  EntryRecord,
  OutputDefinition,
  OutputItemSpec,
  PrintComponentStatus,
  RememberedOutputs,
  SchemaDescription,
  SchemeDefinition,
  SchemeRecord,
  SettingCatalogSpec,
} from './types';

export interface BindingInfo {
  binding: string;
  schemeId: string;
  revision: string;
  definition: SchemeDefinition;
  name: string;
}

export interface AdjustRowState {
  key: string;
  label: string;
  help: string;
  isBoolean: boolean;
  defaultDisplay: string;
  options: Array<{ value: string; label: string }>;
  selectedValue: string;
}

export interface AdjustGroupState {
  id: string;
  applies: (output: OutputDefinition) => boolean;
  binding: string;
  headerTitle: string;
  rows: AdjustRowState[];
}

export interface AdjustFormState {
  binding: string;
  definition: Pick<SchemeDefinition, 'outputs'>;
  groups: AdjustGroupState[];
}

export type ExtraFieldSectionModel =
  | {
      uid: string;
      kind: 'exportForm' | 'unbatchedForm';
      scope: 'export' | 'batch';
      binding: string;
      schemeId: string;
      revision: string;
      description: SchemaDescription;
    }
  | {
      uid: string;
      kind: 'batchBtn';
      batchId: string;
      label: string;
      schemeId: string;
      revision: string;
    };

export const scopeOf = (binding: string): string => (binding ? binding.split(':')[0] : 'generic');

export function canRenderOutputType(component: PrintComponentStatus, type: string): boolean {
  return (
    !['docx', 'pdf_bundle'].includes(type) ||
    Boolean(
      component.available &&
        component.ipc_versions?.includes(2) &&
        component.renderers?.includes(type),
    )
  );
}

export function buildPrintBindings(entries: EntryRecord[]): Map<string, BindingInfo> {
  const bindings = new Map<string, BindingInfo>();
  for (const entry of entries) {
    const definition = entry.adapter?.definition as SchemeDefinition | undefined | null;
    if (!definition || !entry.scheme_id) continue;
    const revision = entry.scheme_revision_id || '';
    const binding = `${entry.scheme_id}:${revision}`;
    if (!bindings.has(binding)) {
      bindings.set(binding, {
        binding,
        schemeId: entry.scheme_id,
        revision,
        definition,
        name: entry.adapter?.scheme_name || definition.manifest.name,
      });
    }
  }
  return bindings;
}

export function recallOutputMemory(scope: string): RememberedOutputs | null {
  try {
    const raw = localStorage.getItem(OUTPUT_MEMORY_PREFIX + scope);
    if (!raw) return null;
    const value = JSON.parse(raw) as RememberedOutputs;
    return value && Array.isArray(value.ids) ? value : null;
  } catch {
    return null;
  }
}

export function rememberOutputMemory(
  outputRows: OutputRowModel[],
  configuredByScope: Map<string, string[] | null>,
): void {
  const lastGen = recallOutputMemory('generic')?.ids || [];
  const materialIds = new Set(MATERIAL_OUTPUTS.map((output) => output.id));
  for (const scope of new Set(outputRows.map((r) => scopeOf(r.binding)))) {
    let chosenIds = outputRows
      .filter((r) => r.checked && scopeOf(r.binding) === scope)
      .map((r) => r.output.id);
    if (scope === 'generic') {
      const visible = new Set(
        outputRows
          .filter((r) => scopeOf(r.binding) === 'generic' && r.supported)
          .map((r) => r.output.id),
      );
      chosenIds = mergeMaterialMemory(chosenIds, lastGen, visible, materialIds);
    }
    try {
      localStorage.setItem(
        OUTPUT_MEMORY_PREFIX + scope,
        JSON.stringify({ ids: chosenIds, base: JSON.stringify(configuredByScope.get(scope) ?? null) }),
      );
    } catch {
      // ignore storage quota errors
    }
  }
}

export function buildPrintOutputRows(
  entries: EntryRecord[],
  bindings: Map<string, BindingInfo>,
  liveSchemes: Map<string, SchemeRecord>,
  component: PrintComponentStatus,
): {
  rows: OutputRowModel[];
  materialOutputs: OutputDefinition[];
  separateInitiallyOpen: boolean;
  configuredByScope: Map<string, string[] | null>;
} {
  const supportsSkipTails = Boolean(component.pdf_features?.includes('skip_blank_inspection_tails'));
  const supportsPageLayout = Boolean(component.pdf_features?.includes('page_layout'));
  const allRailway = Boolean(entries.length) && entries.every((e) => e.invoice_type === 'railway');
  const anyRailway = entries.some((e) => e.invoice_type === 'railway');
  const configuredByScope = new Map<string, string[] | null>();

  const items: OutputItemSpec[] = [];
  for (const { binding, schemeId, definition, name } of bindings.values()) {
    const remembered = recallOutputMemory(scopeOf(binding));
    const currentDefinition = liveSchemes.get(schemeId)?.definition;
    configuredByScope.set(scopeOf(binding), configuredOutputs(currentDefinition));
    for (const output of definition.outputs || []) {
      items.push({
        output,
        binding,
        definition,
        checked: defaultSelected(definition, output, remembered, currentDefinition),
        name,
      });
    }
  }

  const lastGeneric = recallOutputMemory('generic')?.ids || [];
  const materialOutputs = materialSplitOutputs(entries);
  const separateInitiallyOpen = materialOutputs.some((output) => lastGeneric.includes(output.id));

  let rowCounter = 0;
  const makeRow = (
    section: 'main' | 'material',
    output: OutputDefinition,
    binding: string,
    checked: boolean,
    definition: SchemeDefinition | null,
    label: string,
    alternatives: OutputItemSpec[] = [],
  ): OutputRowModel => {
    const supported = canRenderOutputType(component, output.type);
    const includesInspection = (
      output.pdf?.roles ||
      output.pdf?.include_roles || ['inspection_pdf']
    ).includes('inspection_pdf');
    const showPageLayout =
      output.type === 'pdf_bundle' &&
      supportsPageLayout &&
      (anyRailway ||
        Boolean(output.pdf?.page_layout && output.pdf.page_layout !== 'preserve') ||
        alternatives.some(
          (choice) =>
            Boolean(choice.output?.pdf?.page_layout && choice.output.pdf.page_layout !== 'preserve'),
        ));
    const showSkipTailsRow =
      output.type === 'pdf_bundle' && (includesInspection || alternatives.length > 0);
    const selectedAltIndex = Math.max(
      0,
      alternatives.findIndex((c) => c.output.id === output.id && c.binding === binding),
    );
    return {
      uid: `out-${++rowCounter}`,
      section,
      checked: Boolean(checked && supported),
      supported,
      label,
      output,
      binding,
      definition,
      alternatives,
      selectedAltIndex,
      showPageLayout,
      pageLayoutValue: output.pdf?.page_layout || (allRailway ? 'a4_landscape_4' : 'preserve'),
      pageLayoutCustomized: false,
      showSkipTailsRow,
      skipTailsChecked: supportsSkipTails,
    };
  };

  const mainRows: OutputRowModel[] = [];
  for (const spec of exportOutputRows(items)) {
    let { output, binding, definition, checked = false } = spec;
    const alts = spec.alternatives || [];
    if (!checked && alts.some((choice) => lastGeneric.includes(choice.output.id))) {
      const matched = alts.find((choice) => lastGeneric.includes(choice.output.id))!;
      output = matched.output;
      binding = matched.binding;
      definition = matched.definition;
      checked = true;
    } else if (!binding) {
      checked = lastGeneric.includes(output.id);
    }
    const label =
      spec.label || (bindings.size > 1 && binding ? `${spec.name} · ${output.label}` : output.label);
    mainRows.push(makeRow('main', output, binding, checked, definition, label, alts));
  }

  const materialRows = materialOutputs.map((output) =>
    makeRow('material', output, '', lastGeneric.includes(output.id), null, output.label),
  );

  return {
    rows: [...mainRows, ...materialRows],
    materialOutputs,
    separateInitiallyOpen,
    configuredByScope,
  };
}

export function rowModeLabel(row: OutputRowModel): string {
  if (row.output.type === 'pdf_bundle') return '材料范围';
  if (row.output.type === 'attachment_zip') return '整理方式';
  return '表格内容';
}

export function altChoiceLabel(choice: OutputItemSpec): string {
  if (choice.output.type === 'pdf_bundle') {
    return choice.binding
      ? `${outputDescription(choice.output, choice.definition).replace(/^拼接/, '')}（方案）`
      : '全部材料';
  }
  if (choice.output.type === 'attachment_zip') {
    const groupBy = choice.output.attachments?.group_by || ['title', 'entry'];
    return groupBy.includes('claimant')
      ? '按报账人（方案）'
      : `按每个条目${choice.binding ? '（方案）' : ''}`;
  }
  return choice.binding ? '方案列' : '通用列';
}

export function rowHasExtras(row: OutputRowModel): boolean {
  return row.alternatives.length > 0 || row.showPageLayout || row.showSkipTailsRow;
}

export function rowIncludesInspection(row: OutputRowModel): boolean {
  return (
    row.output.pdf?.roles ||
    row.output.pdf?.include_roles || ['inspection_pdf']
  ).includes('inspection_pdf');
}

function buildAdjustRow(
  definition: Pick<SchemeDefinition, 'scheme' | 'outputs' | 'effective_settings'>,
  catalog: Record<string, SettingCatalogSpec>,
  key: string,
  defaultLabel = '方案',
): AdjustRowState | null {
  const spec = catalog[key];
  const policy = definition.scheme.settings[key] || {};
  if (
    !spec ||
    !settingApplies(key, definition as SchemeDefinition) ||
    'fixed' in policy ||
    policy.editable === false
  ) {
    return null;
  }
  const isBoolean = spec.type === 'boolean';
  const nameOf = (value: unknown) =>
    value === true || value === 'true'
      ? '开启'
      : value === false || value === 'false'
        ? '关闭'
        : choiceLabels[String(value)] || String(value ?? '');
  return {
    key,
    label: labels[key] || key,
    help: settingHelp[key] || '',
    isBoolean,
    defaultDisplay: `${nameOf(definition.effective_settings?.[key])}（${defaultLabel}）`,
    options: (isBoolean ? ['true', 'false'] : spec.enum || []).map((val) => ({
      value: val,
      label: nameOf(val),
    })),
    selectedValue: '',
  };
}

export function buildAdjustForms(
  bindings: Map<string, BindingInfo>,
  liveSchemes: Map<string, SchemeRecord>,
  materialOutputs: OutputDefinition[],
): AdjustFormState[] {
  const forms: AdjustFormState[] = [];
  for (const { binding, schemeId, definition, name } of bindings.values()) {
    const scheme = liveSchemes.get(schemeId);
    const catalog = scheme?.settings_catalog || scheme?.settings_descriptions || {};
    const groups: AdjustGroupState[] = [];
    for (const group of ADJUST_GROUPS) {
      const rows = group.keys
        .map((key) => buildAdjustRow(definition, catalog, key))
        .filter((r): r is AdjustRowState => Boolean(r));
      if (!rows.length) continue;
      groups.push({
        id: group.id,
        applies: group.applies,
        binding,
        headerTitle: bindings.size > 1 && groups.length === 0 ? name : '',
        rows,
      });
    }
    forms.push({ binding, definition, groups });
  }

  const genericCatalog =
    ([...liveSchemes.values()][0]?.settings_catalog as Record<string, SettingCatalogSpec> | undefined) ||
    {};
  const genericDefinition: Pick<SchemeDefinition, 'scheme' | 'outputs' | 'effective_settings'> = {
    scheme: { settings: {}, titles: [] },
    outputs: [...GENERIC_OUTPUTS, ...materialOutputs],
    effective_settings: Object.fromEntries(
      Object.entries(genericCatalog).map(([key, spec]) => [key, spec.default]),
    ),
  };
  const genericGroups: AdjustGroupState[] = [];
  for (const group of ADJUST_GROUPS) {
    const rows = group.keys
      .map((key) => buildAdjustRow(genericDefinition, genericCatalog, key, '默认'))
      .filter((r): r is AdjustRowState => Boolean(r));
    if (!rows.length) continue;
    genericGroups.push({
      id: group.id,
      applies: group.applies,
      binding: '',
      headerTitle: bindings.size > 1 && genericGroups.length === 0 ? '通用输出' : '',
      rows,
    });
  }
  forms.push({ binding: '', definition: genericDefinition, groups: genericGroups });
  return forms;
}

export function isAdjustRowHidden(
  group: AdjustGroupState,
  rowKey: string,
  selectedRows: OutputRowModel[],
): boolean {
  const matching = selectedRows.filter(
    (item) => item.binding === group.binding && group.applies(item.output),
  );
  if (rowKey === 'print.amount_basis') {
    return !matching.some((item) => ['docx', 'xlsx'].includes(item.output.type));
  }
  if (rowKey === 'print.image_layout') {
    return !matching.some(({ output }) =>
      (output.pdf?.roles || output.pdf?.include_roles || ['payment_screenshot']).some(
        (role) => !['invoice', 'inspection_pdf'].includes(role),
      ),
    );
  }
  return false;
}

export function isAdjustGroupHidden(
  group: AdjustGroupState,
  selectedRows: OutputRowModel[],
): boolean {
  const matching = selectedRows.filter(
    (item) => item.binding === group.binding && group.applies(item.output),
  );
  if (!matching.length) return true;
  return group.rows.every((r) => isAdjustRowHidden(group, r.key, selectedRows));
}

export function buildExtraFieldSections(
  entries: EntryRecord[],
  bindings: Map<string, BindingInfo>,
): ExtraFieldSectionModel[] {
  const sections: ExtraFieldSectionModel[] = [];
  let seq = 0;
  for (const { binding, schemeId, revision, definition } of bindings.values()) {
    const fields = (definition.fields || []).filter((f) => f.scope === 'export');
    if (fields.length) {
      sections.push({
        uid: `extra-${++seq}`,
        kind: 'exportForm',
        scope: 'export',
        binding,
        schemeId,
        revision,
        description: {
          fields,
          values: Object.fromEntries(fields.map((f) => [f.id, f.default ?? null])),
        },
      });
    }
    const bFields = (definition.fields || []).filter((f) => f.scope === 'batch');
    if (bFields.length) {
      const inScheme = entries.filter(
        (e) => e.scheme_id === schemeId && e.scheme_revision_id === revision,
      );
      const batches = new Map(inScheme.flatMap((e) => e.batches || []).map((b) => [b.id, b]));
      for (const batch of batches.values()) {
        sections.push({
          uid: `extra-${++seq}`,
          kind: 'batchBtn',
          batchId: batch.id,
          label: `填写「${batch.name}」的批次信息`,
          schemeId,
          revision,
        });
      }
      if (inScheme.some((e) => !e.batches?.length)) {
        sections.push({
          uid: `extra-${++seq}`,
          kind: 'unbatchedForm',
          scope: 'batch',
          binding,
          schemeId,
          revision,
          description: {
            fields: bFields,
            values: Object.fromEntries(bFields.map((f) => [f.id, f.default ?? null])),
          },
        });
      }
    }
  }
  return sections;
}

export function collectPrintOptions(params: {
  exportDate: string;
  selectedPayeeId: string;
  outputNames: Record<string, string>;
  outputRows: OutputRowModel[];
  selectedRows: OutputRowModel[];
  adjustForms: AdjustFormState[];
  bindings: Map<string, BindingInfo>;
  batchFieldValues: Record<string, Record<string, unknown>>;
  exportFieldValues: Record<string, Record<string, unknown>>;
}): Record<string, unknown> {
  const outputOptions: Record<string, Record<string, Record<string, unknown>>> = {};
  const genericOutputOptions: Record<string, Record<string, unknown>> = {};

  for (const { binding, definition, groups } of params.adjustForms) {
    for (const output of definition.outputs || []) {
      const configured: Record<string, unknown> = {};
      for (const group of groups) {
        if (!group.applies(output)) continue;
        for (const row of group.rows) {
          if (
            isAdjustGroupHidden(group, params.selectedRows) ||
            isAdjustRowHidden(group, row.key, params.selectedRows)
          ) {
            continue;
          }
          if (row.selectedValue === '') continue;
          const value = row.isBoolean ? row.selectedValue === 'true' : row.selectedValue;
          const name = row.key.slice('print.'.length);
          if (group.id === 'pdf') {
            ((configured.pdf as Record<string, unknown>) ||= {})[name] = value;
          } else {
            configured[name] = value;
          }
        }
      }
      (binding ? (outputOptions[binding] ||= {}) : genericOutputOptions)[output.id] = configured;
    }
  }

  for (const row of params.outputRows) {
    if (!row.showSkipTailsRow && !row.showPageLayout) continue;
    const owner = row.binding ? (outputOptions[row.binding] ||= {}) : genericOutputOptions;
    if (row.showSkipTailsRow) {
      ((owner[row.output.id] ||= {}).pdf as Record<string, unknown> | undefined) ??= {};
      (owner[row.output.id].pdf as Record<string, unknown>).skip_blank_inspection_tails =
        row.checked && row.skipTailsChecked;
    }
    if (row.showPageLayout && row.checked) {
      ((owner[row.output.id] ||= {}).pdf as Record<string, unknown> | undefined) ??= {};
      (owner[row.output.id].pdf as Record<string, unknown>).page_layout = row.pageLayoutValue;
    }
  }

  return {
    date: params.exportDate,
    payee_id: params.selectedPayeeId || null,
    output_options_by_binding: outputOptions,
    output_options: genericOutputOptions,
    output_names_by_group: { ...params.outputNames },
    batch_fields_by_binding: params.batchFieldValues,
    export_fields_by_binding: params.exportFieldValues,
    output_ids_by_binding: Object.fromEntries(
      [...params.bindings.keys()].map((binding) => [
        binding,
        params.selectedRows.filter((r) => r.binding === binding).map((r) => r.output.id),
      ]),
    ),
  };
}
