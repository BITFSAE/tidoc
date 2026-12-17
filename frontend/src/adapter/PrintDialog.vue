<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { Api } from '../api';
import { taskProgress } from '../app';
import { SchemaForm } from '../schema-form';
import DiagnosticsList from './DiagnosticsList.vue';
import ExportOutputItem, { type OutputRowModel } from './ExportOutputItem.vue';
import {
  ADJUST_GROUPS,
  afterCheck,
  choiceLabels,
  configuredOutputs,
  defaultSelected,
  errorMessage,
  exportOutputRows,
  exportRowState,
  GENERIC_OUTPUTS,
  labels,
  MATERIAL_OUTPUTS,
  materialSplitOutputs,
  mergeMaterialMemory,
  OUTPUT_MEMORY_PREFIX,
  outputDescription,
  PDF_PAGE_LAYOUT_OPTS,
  runStep,
  settingApplies,
  settingHelp,
  splitDiagnostics,
} from './logic';
import { syncNativeSelects } from '../mount';
import type {
  EntryRecord,
  ExportGroupInfo,
  ExportPlan,
  ModalApi,
  OutputDefinition,
  OutputItemSpec,
  PayeeRecord,
  PrintComponentStatus,
  RememberedOutputs,
  SchemaDiagnostic,
  SchemaFormInstance,
  SchemeDefinition,
  SchemeRecord,
  SettingCatalogSpec,
} from './types';

interface BindingInfo {
  binding: string;
  schemeId: string;
  revision: string;
  definition: SchemeDefinition;
  name: string;
}

type OutputRowState = OutputRowModel;

interface AdjustRowState {
  key: string;
  label: string;
  help: string;
  isBoolean: boolean;
  defaultDisplay: string;
  options: Array<{ value: string; label: string }>;
  selectedValue: string;
}

interface AdjustGroupState {
  id: string;
  applies: (output: OutputDefinition) => boolean;
  binding: string;
  headerTitle: string;
  rows: AdjustRowState[];
}

interface AdjustFormState {
  binding: string;
  definition: Pick<SchemeDefinition, 'outputs'>;
  groups: AdjustGroupState[];
}

const props = defineProps<{
  ids: string[];
  entries: EntryRecord[];
  initialPeople: PayeeRecord[];
  component: PrintComponentStatus;
  liveSchemes: Map<string, SchemeRecord>;
  hostEl: HTMLElement;
  getModal: () => ModalApi | null;
  onSyncFooter: (state: {
    noteText: string;
    runDisabled: boolean;
    runText: string;
    cancelDisabled: boolean;
    cancelText: string;
  }) => void;
  onOpenPayees: (schemeId: string | undefined, onClose: () => Promise<void>) => void;
  onEditFields: (scope: string, ownerId: string, schemeId: string, revisionId: string) => void;
  onOpenJobs: (focusId: string | null) => Promise<void>;
}>();

const people = ref<PayeeRecord[]>(props.initialPeople);
const exportDate = ref(new Date().toLocaleDateString('sv'));
const selectedPayeeId = ref('');
const errorMsg = ref('');
const errorRef = ref<HTMLElement | null>(null);
const statusRef = ref<HTMLElement | null>(null);
const fieldsBlockRef = ref<HTMLElement | null>(null);

const canRender = (type: string): boolean =>
  !['docx', 'pdf_bundle'].includes(type) ||
  Boolean(
    props.component.available &&
      props.component.ipc_versions?.includes(2) &&
      props.component.renderers?.includes(type),
  );

const supportsSkipTails = Boolean(
  props.component.pdf_features?.includes('skip_blank_inspection_tails'),
);
const supportsPageLayout = Boolean(props.component.pdf_features?.includes('page_layout'));
const allRailway =
  Boolean(props.entries.length) && props.entries.every((e) => e.invoice_type === 'railway');
const anyRailway = props.entries.some((e) => e.invoice_type === 'railway');

const bindings = new Map<string, BindingInfo>();
for (const entry of props.entries) {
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

const scopeOf = (binding: string): string => (binding ? binding.split(':')[0] : 'generic');
const configuredByScope = new Map<string, string[] | null>();

function recall(scope: string): RememberedOutputs | null {
  try {
    const raw = localStorage.getItem(OUTPUT_MEMORY_PREFIX + scope);
    if (!raw) return null;
    const value = JSON.parse(raw) as RememberedOutputs;
    return value && Array.isArray(value.ids) ? value : null;
  } catch {
    return null;
  }
}

const items: OutputItemSpec[] = [];
for (const { binding, schemeId, definition, name } of bindings.values()) {
  const remembered = recall(scopeOf(binding));
  const currentDefinition = props.liveSchemes.get(schemeId)?.definition;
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

const lastGeneric = recall('generic')?.ids || [];
const materialOutputs = materialSplitOutputs(props.entries);
const separateInitiallyOpen = materialOutputs.some((output) => lastGeneric.includes(output.id));

let rowCounter = 0;
function makeOutputRow(
  section: 'main' | 'material',
  output: OutputDefinition,
  binding: string,
  checked: boolean,
  definition: SchemeDefinition | null,
  label: string,
  alternatives: OutputItemSpec[] = [],
): OutputRowState {
  const supported = canRender(output.type);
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
}

const mainRows: OutputRowState[] = [];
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
  mainRows.push(makeOutputRow('main', output, binding, checked, definition, label, alts));
}

const materialRows: OutputRowState[] = materialOutputs.map((output) =>
  makeOutputRow('material', output, '', lastGeneric.includes(output.id), null, output.label),
);

const outputRows = reactive<OutputRowState[]>([...mainRows, ...materialRows]);

function rowModeLabel(row: OutputRowState): string {
  if (row.output.type === 'pdf_bundle') return '材料范围';
  if (row.output.type === 'attachment_zip') return '整理方式';
  return '表格内容';
}

function altChoiceLabel(choice: OutputItemSpec): string {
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

function onModeChange(row: OutputRowState, nextIndex: number): void {
  const next = row.alternatives[nextIndex];
  if (!next) return;
  row.selectedAltIndex = nextIndex;
  row.output = next.output;
  row.binding = next.binding;
  row.definition = next.definition;
  if (row.showPageLayout && !row.pageLayoutCustomized) {
    row.pageLayoutValue =
      next.output.pdf?.page_layout || (allRailway ? 'a4_landscape_4' : 'preserve');
  }
  invalidate();
}

function rowHasExtras(row: OutputRowState): boolean {
  return row.alternatives.length > 0 || row.showPageLayout || row.showSkipTailsRow;
}

function rowIncludesInspection(row: OutputRowState): boolean {
  return (
    row.output.pdf?.roles ||
    row.output.pdf?.include_roles || ['inspection_pdf']
  ).includes('inspection_pdf');
}

// 补充信息：导出时填写 & 批次信息
const exportForms: Array<{ binding: string; form: SchemaFormInstance }> = [];
const batchForms: Array<{ binding: string; form: SchemaFormInstance }> = [];
const extraFieldNodes: Array<{ kind: 'form'; node: HTMLElement } | { kind: 'batchBtn'; batchId: string; label: string; schemeId: string; revision: string } | { kind: 'unbatched'; node: HTMLElement }> = [];

function bindFieldForm(
  form: SchemaFormInstance,
  scope: string,
  schemeId: string,
  revision: string,
): void {
  let request = 0;
  form.root.addEventListener('change', async () => {
    const mine = ++request;
    try {
      const next = await Api.previewFormDescription(
        scope,
        'export-preview',
        form.values(),
        schemeId,
        revision,
      );
      if (mine === request) form.refreshVisibility(next);
    } catch (e) {
      form.errors(e);
    }
  });
}

for (const { binding, schemeId, revision, definition } of bindings.values()) {
  const fields = (definition.fields || []).filter((f) => f.scope === 'export');
  if (fields.length) {
    const form = SchemaForm.create({
      fields,
      values: Object.fromEntries(fields.map((f) => [f.id, f.default ?? null])),
    });
    bindFieldForm(form, 'export', schemeId, revision);
    exportForms.push({ binding, form });
    extraFieldNodes.push({ kind: 'form', node: form.root });
  }
  const bFields = (definition.fields || []).filter((f) => f.scope === 'batch');
  if (bFields.length) {
    const inScheme = props.entries.filter(
      (e) => e.scheme_id === schemeId && e.scheme_revision_id === revision,
    );
    const batches = new Map(inScheme.flatMap((e) => e.batches || []).map((b) => [b.id, b]));
    for (const batch of batches.values()) {
      extraFieldNodes.push({
        kind: 'batchBtn',
        batchId: batch.id,
        label: `填写「${batch.name}」的批次信息`,
        schemeId,
        revision,
      });
    }
    if (inScheme.some((e) => !e.batches?.length)) {
      const form = SchemaForm.create({
        fields: bFields,
        values: Object.fromEntries(bFields.map((f) => [f.id, f.default ?? null])),
      });
      const holder = document.createElement('div');
      holder.innerHTML = '<p class="bindle-inline-note">未进批次条目（仅用于本次导出）</p>';
      holder.append(form.root);
      bindFieldForm(form, 'batch', schemeId, revision);
      batchForms.push({ binding, form });
      extraFieldNodes.push({ kind: 'unbatched', node: holder });
    }
  }
}

// 扩展选项调整表单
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

const adjustForms = reactive<AdjustFormState[]>([]);
for (const { binding, schemeId, definition, name } of bindings.values()) {
  const scheme = props.liveSchemes.get(schemeId);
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
  adjustForms.push({ binding, definition, groups });
}

const genericCatalog =
  ([...props.liveSchemes.values()][0]?.settings_catalog as Record<string, SettingCatalogSpec> | undefined) ||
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
adjustForms.push({ binding: '', definition: genericDefinition, groups: genericGroups });

// Reactive state for export UI
const selectedRows = computed(() => outputRows.filter((r) => r.checked));
const rowVisibility = computed(() =>
  exportRowState(
    selectedRows.value.map((r) => ({
      output: r.output,
      binding: r.binding,
      definition: r.definition,
    })),
  ),
);

function isAdjustRowHidden(group: AdjustGroupState, rowKey: string): boolean {
  const matching = selectedRows.value.filter(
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

function isAdjustGroupHidden(group: AdjustGroupState): boolean {
  const matching = selectedRows.value.filter(
    (item) => item.binding === group.binding && group.applies(item.output),
  );
  if (!matching.length) return true;
  return group.rows.every((r) => isAdjustRowHidden(group, r.key));
}

const hasAnyAdjustVisible = computed(
  () =>
    adjustForms.some((f) => f.groups.some((g) => !isAdjustGroupHidden(g))) ||
    outputRows.some((r) => r.checked && rowHasExtras(r)),
);

const hasAnyExtraContent = computed(
  () =>
    outputRows.some((r) => rowHasExtras(r)) ||
    adjustForms.some((f) => f.groups.some((g) => g.rows.length > 0)),
);

const payeeNoteText = computed(() => {
  if (rowVisibility.value.byClaimantOnly) return '按报账人分别收款';
  if (!people.value.length) return '未填写收款信息，生成时留空';
  return '';
});

// Diagnostics, plan, and filenames
const outputNames = reactive<Record<string, string>>({});
const invalidNames = ref<Set<string>>(new Set());
const previewGroups = ref<ExportGroupInfo[]>([]);
const statusDiagnostics = ref<SchemaDiagnostic[]>([]);

const statusSplit = computed(() => splitDiagnostics({ diagnostics: statusDiagnostics.value }));
const statusDisplayItems = computed(() => [
  ...statusSplit.value.blocking,
  ...statusSplit.value.warnings,
]);

function rowGroups(row: OutputRowState): ExportGroupInfo[] {
  if (!row.checked) return [];
  return previewGroups.value.filter(
    (group) =>
      group.output_id === row.output.id &&
      (group.scheme_id ? `${group.scheme_id}:${group.revision_id}` : '') === row.binding,
  );
}

function onNameInput(groupId: string, value: string): void {
  outputNames[groupId] = value;
  if (invalidNames.value.has(groupId)) {
    const next = new Set(invalidNames.value);
    next.delete(groupId);
    invalidNames.value = next;
  }
  invalidate(false);
}

let plan: ExportPlan | null = null;
const checking = ref(false);
const generating = ref(false);
const warned = ref(false);
const runText = ref('生成');
const cancelDisabled = ref(false);
const cancelText = ref('取消');
let formVersion = 0;
let namesTimer = 0;
let namesRequest = 0;

function syncFooter(): void {
  props.onSyncFooter({
    noteText: selectedRows.value.length ? '' : '请先勾选要生成的内容',
    runDisabled: !selectedRows.value.length || checking.value || generating.value,
    runText: runText.value,
    cancelDisabled: cancelDisabled.value,
    cancelText: cancelText.value,
  });
}

watch(
  [() => selectedRows.value.length, checking, generating, runText, cancelDisabled, cancelText],
  syncFooter,
  { immediate: true },
);

function setError(error: unknown): void {
  errorMsg.value = errorMessage(error);
  nextTick(() => errorRef.value?.focus());
}

function remember(): void {
  const lastGen = recall('generic')?.ids || [];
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

function collect(): Record<string, unknown> {
  const outputOptions: Record<string, Record<string, Record<string, unknown>>> = {};
  const genericOutputOptions: Record<string, Record<string, unknown>> = {};

  for (const { binding, definition, groups } of adjustForms) {
    for (const output of definition.outputs || []) {
      const configured: Record<string, unknown> = {};
      for (const group of groups) {
        if (!group.applies(output)) continue;
        for (const row of group.rows) {
          if (isAdjustGroupHidden(group) || isAdjustRowHidden(group, row.key)) continue;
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

  for (const row of outputRows) {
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
    date: exportDate.value,
    payee_id: selectedPayeeId.value || null,
    output_options_by_binding: outputOptions,
    output_options: genericOutputOptions,
    output_names_by_group: { ...outputNames },
    batch_fields_by_binding: Object.fromEntries(batchForms.map(({ binding, form }) => [binding, form.values()])),
    export_fields_by_binding: Object.fromEntries(exportForms.map(({ binding, form }) => [binding, form.values()])),
    output_ids_by_binding: Object.fromEntries(
      [...bindings.keys()].map((binding) => [
        binding,
        selectedRows.value.filter((r) => r.binding === binding).map((r) => r.output.id),
      ]),
    ),
  };
}

async function morphAsync(applyState: () => void): Promise<void> {
  const m = props.getModal();
  const box = m?.mask ? (m.mask.querySelector('.modal') as HTMLElement | null) : null;
  const before = box?.offsetHeight ?? 0;
  applyState();
  await nextTick();
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!box || !box.animate || reducedMotion || !box.isConnected) return;
  const after = box.offsetHeight;
  if (Math.abs(after - before) < 4) return;
  box.animate([{ height: `${before}px` }, { height: `${after}px` }], {
    duration: 200,
    easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
  });
  m?.body.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });
}

function applyNames(candidate: ExportPlan | null): void {
  previewGroups.value = candidate?.groups || [];
  invalidNames.value = new Set(
    (candidate?.diagnostics || [])
      .filter((item) => item.code === 'INVALID_OUTPUT_FILENAME' && item.group_id)
      .map((item) => item.group_id!),
  );
}

async function showStatus(candidate: ExportPlan): Promise<void> {
  await morphAsync(() => {
    statusDiagnostics.value = candidate.diagnostics || [];
    applyNames(candidate);
  });
  const { blocking } = splitDiagnostics(candidate);
  const badName =
    blocking.some((item) => item.code === 'INVALID_OUTPUT_FILENAME') &&
    (props.hostEl.querySelector('[data-output-name][aria-invalid]') as HTMLElement | null);
  if (badName) badName.focus({ preventScroll: true });
  else if (blocking.length) statusRef.value?.focus({ preventScroll: true });
  statusRef.value?.scrollIntoView({ block: 'nearest' });
}

function stopNamePreview(): void {
  clearTimeout(namesTimer);
  namesRequest++;
}

function loadNames(): void {
  stopNamePreview();
  const request = namesRequest;
  if (!selectedRows.value.length) {
    morphAsync(() => applyNames(null));
    return;
  }
  namesTimer = window.setTimeout(async () => {
    if (request !== namesRequest || !props.hostEl.isConnected || checking.value || generating.value) {
      return;
    }
    const version = formVersion;
    try {
      const candidate = await Api.previewExport(
        props.ids,
        selectedRows.value.map((r) => r.output.id),
        collect(),
      );
      Api.cancelExport(candidate.plan_id).catch(() => {});
      if (
        request === namesRequest &&
        version === formVersion &&
        props.hostEl.isConnected &&
        !checking.value &&
        !generating.value
      ) {
        await morphAsync(() => applyNames(candidate));
      }
    } catch {
      // ignore preview error while typing/selecting
    }
  }, 200);
}

function invalidate(reloadNames = true): void {
  formVersion++;
  const previous = plan;
  plan = null;
  warned.value = false;
  runText.value = '生成';
  if (statusDiagnostics.value.length) {
    morphAsync(() => {
      statusDiagnostics.value = [];
    });
  }
  if (previous) Api.cancelExport(previous.plan_id).catch(() => {});
  if (reloadNames) loadNames();
}



function onHostChange(event: Event): void {
  const target = event.target as HTMLElement | null;
  if (!target?.matches('[data-output-name]')) invalidate();
}

async function check(): Promise<ExportPlan | null> {
  stopNamePreview();
  const version = formVersion;
  checking.value = true;
  runText.value = '检查中…';
  try {
    const candidate = await Api.previewExport(
      props.ids,
      selectedRows.value.map((r) => r.output.id),
      collect(),
    );
    if (version !== formVersion || !props.hostEl.isConnected) {
      await Api.cancelExport(candidate.plan_id).catch(() => {});
      return null;
    }
    plan = candidate;
    await showStatus(candidate);
    return candidate;
  } catch (e) {
    setError(e);
    return null;
  } finally {
    checking.value = false;
    runText.value = warned.value ? '仍然生成' : '生成';
    if (!plan && props.hostEl.isConnected) loadNames();
  }
}

async function execute(): Promise<void> {
  if (!plan) return;
  stopNamePreview();
  const planId = plan.plan_id;
  generating.value = true;
  cancelText.value = '取消生成';
  const disabledStates = new Map<
    HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement,
    boolean
  >(
    [
      ...props.hostEl.querySelectorAll<
        HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement
      >('input,select,textarea,button'),
    ].map((control) => [control, control.disabled]),
  );
  for (const control of disabledStates.keys()) control.disabled = true;

  const progress = taskProgress('正在准备生成材料…');
  let polling = false;
  const timer = window.setInterval(async () => {
    if (polling || !generating.value) return;
    polling = true;
    try {
      const state = await Api.getExportProgress(planId);
      if (state && generating.value) {
        progress.update(
          cancelDisabled.value
            ? '正在取消，等待当前步骤结束…'
            : `${state.message || ''}${state.total ? ` ${state.completed}/${state.total}` : ''}`,
        );
      }
    } catch {
      // ignore polling hiccup
    } finally {
      polling = false;
    }
  }, 400);

  try {
    const result = await Api.runExport(planId);
    if (result.status !== 'completed') {
      setError({
        message: result.status === 'cancelled' ? '已取消生成。' : '生成失败。',
        diagnostics: result.diagnostics,
      });
      statusDiagnostics.value = result.diagnostics || [];
      plan = null;
      return;
    }
    remember();
    plan = null;
    props.getModal()?.close();
    await props.onOpenJobs(result.job_id || result.id || null);
  } catch (e) {
    setError(e);
  } finally {
    clearInterval(timer);
    generating.value = false;
    progress.close();
    cancelDisabled.value = false;
    cancelText.value = '取消';
    if (props.hostEl.isConnected) {
      for (const [control, disabled] of disabledStates) control.disabled = disabled;
      runText.value = '生成';
      warned.value = false;
    }
  }
}

async function handleRun(): Promise<void> {
  if (runStep(plan, warned.value) === 'check') {
    if (plan) {
      Api.cancelExport(plan.plan_id).catch(() => {});
      plan = null;
    }
    const next = afterCheck(await check());
    if (next === 'stop') return;
    if (next === 'warn') {
      warned.value = true;
      runText.value = '仍然生成';
      return;
    }
  }
  await execute();
}

async function handleCancel(): Promise<void> {
  if (plan) await Api.cancelExport(plan.plan_id);
  if (generating.value) {
    cancelDisabled.value = true;
    cancelText.value = '正在取消…';
  } else {
    props.getModal()?.close();
  }
}

function managePayees(): void {
  props.onOpenPayees(props.entries[0]?.scheme_id ?? undefined, async () => {
    const nextPeople = await Api.listPayees();
    people.value = nextPeople;
    if (!nextPeople.some((p) => p.id === selectedPayeeId.value)) {
      selectedPayeeId.value = '';
    }
    syncNativeSelects(props.hostEl);
    invalidate();
  });
}

function cleanup(): void {
  stopNamePreview();
  if (plan) Api.cancelExport(plan.plan_id).catch(() => {});
}

onMounted(() => {
  if (fieldsBlockRef.value) {
    for (const item of extraFieldNodes) {
      if (item.kind === 'form' || item.kind === 'unbatched') {
        fieldsBlockRef.value.append(item.node);
      } else {
        const btn = document.createElement('button');
        btn.className = 'btn ghost small';
        btn.textContent = item.label;
        btn.onclick = () => props.onEditFields('batch', item.batchId, item.schemeId, item.revision);
        fieldsBlockRef.value.append(btn);
      }
    }
  }
  props.hostEl.addEventListener('change', onHostChange);
  syncNativeSelects(props.hostEl);
  loadNames();
});

onUnmounted(() => {
  props.hostEl.removeEventListener('change', onHostChange);
});

defineExpose({
  handleRun,
  handleCancel,
  cleanup,
});
</script>

<template>
  <div v-if="errorMsg" ref="errorRef" class="schema-errors" tabindex="-1" role="alert">
      {{ errorMsg }}
    </div>

    <section class="settings-block">
      <div class="settings-block-title">生成内容</div>
      <ExportOutputItem
        v-for="row in outputRows.filter((r) => r.section === 'main')"
        :key="row.uid"
        :row="row"
        :groups="rowGroups(row)"
        :output-names="outputNames"
        :invalid-names="invalidNames"
        include-binding-attr
        @update:checked="row.checked = $event"
        @name-input="onNameInput"
      />
    </section>

    <details
      v-if="materialOutputs.length"
      :open="separateInitiallyOpen"
      class="settings-block export-more"
    >
      <summary>按材料分别拼接</summary>
      <ExportOutputItem
        v-for="row in outputRows.filter((r) => r.section === 'material')"
        :key="row.uid"
        :row="row"
        :groups="rowGroups(row)"
        :output-names="outputNames"
        :invalid-names="invalidNames"
        @update:checked="row.checked = $event"
        @name-input="onNameInput"
      />
    </details>

    <section class="settings-block" :hidden="!rowVisibility.date && !rowVisibility.payee">
      <div class="settings-row" :hidden="!rowVisibility.date">
        <div class="settings-row-copy"><b>文档日期</b></div>
        <input v-model="exportDate" type="date" data-export-date />
      </div>
      <div class="settings-row" :hidden="!rowVisibility.payee">
        <div class="settings-row-copy">
          <b>收款对象</b>
          <span
            v-if="payeeNoteText"
            :class="{ 'export-warn': !people.length && !rowVisibility.byClaimantOnly }"
          >
            {{ payeeNoteText }}
          </span>
        </div>
        <div class="settings-row-control">
          <div :hidden="rowVisibility.byClaimantOnly">
            <span style="display: contents">
              <select v-model="selectedPayeeId" data-export-payee aria-label="本次收款对象">
                <option value="">沿用批次或方案默认</option>
                <option v-for="p in people" :key="p.id" :value="p.id">
                  {{ p.name }}{{ p.account_number ? ' · 尾号 ' + p.account_number.slice(-4) : '' }}
                </option>
              </select>
            </span>
          </div>
          <button type="button" class="btn small ghost" @click="managePayees">管理收款信息</button>
        </div>
      </div>
    </section>

    <section
      v-if="extraFieldNodes.length"
      ref="fieldsBlockRef"
      class="settings-block export-fields"
    >
      <div class="settings-block-title">补充信息</div>
    </section>

    <details
      v-if="hasAnyExtraContent"
      class="settings-block export-more"
      :hidden="!hasAnyAdjustVisible"
    >
      <summary title="材料范围、整理方式与排版">扩展选项</summary>

      <div
        v-for="row in outputRows.filter(rowHasExtras)"
        :key="`extra-${row.uid}`"
        class="export-output-settings export-adjust-grid"
        :hidden="!row.checked"
      >
        <div class="settings-block-title">{{ row.label }}</div>
        <label
          v-if="row.alternatives.length"
          class="settings-row export-output-mode"
          :title="outputDescription(row.output, row.definition)"
        >
          <span class="settings-row-copy"><b>{{ rowModeLabel(row) }}</b></span>
          <span class="settings-row-control">
            <span style="display: contents">
              <select
                :value="String(row.selectedAltIndex)"
                :aria-label="`${row.label}的生成方式`"
                @change="onModeChange(row, Number(($event.target as HTMLSelectElement).value))"
              >
                <option
                  v-for="(choice, idx) in row.alternatives"
                  :key="idx"
                  :value="String(idx)"
                >
                  {{ altChoiceLabel(choice) }}
                </option>
              </select>
            </span>
          </span>
        </label>

        <label
          v-if="row.showPageLayout"
          class="settings-row export-output-mode"
          :hidden="!row.checked"
        >
          <span class="settings-row-copy"><b>PDF 页面拼版</b></span>
          <span class="settings-row-control">
            <span style="display: contents">
              <select
                v-model="row.pageLayoutValue"
                :aria-label="`${row.label}的页面拼版`"
                @change="row.pageLayoutCustomized = true"
              >
                <option v-for="[val, text] in PDF_PAGE_LAYOUT_OPTS" :key="val" :value="val">
                  {{ text }}
                </option>
              </select>
            </span>
          </span>
        </label>

        <div
          v-if="row.showSkipTailsRow"
          class="export-pdf-options"
          :hidden="!row.checked || !rowIncludesInspection(row)"
        >
          <label
            :class="['settings-row', 'export-output', { 'is-disabled': !supportsSkipTails }]"
            title="只剔除查验单的空白尾页，至少保留第一页；原始材料保留。可取消勾选以保留全部页面。"
          >
            <input
              v-model="row.skipTailsChecked"
              type="checkbox"
              data-skip-blank-inspection-tails
              :aria-labelledby="`skip-tails-label-${row.uid}`"
              :aria-describedby="`skip-tails-help-${row.uid}`"
              :disabled="!supportsSkipTails"
            />
            <span class="settings-row-copy">
              <b :id="`skip-tails-label-${row.uid}`">剔除查验单空白尾页</b>
              <span :id="`skip-tails-help-${row.uid}`" :class="{ 'sr-only': supportsSkipTails }">
                {{
                  supportsSkipTails
                    ? '原始材料保留；打印前请核对生成的 PDF。'
                    : '需要更新打印导出组件后使用。'
                }}
              </span>
            </span>
          </label>
        </div>
      </div>

      <template v-for="(form, fIdx) in adjustForms" :key="`af-${fIdx}`">
        <div
          v-for="(group, gIdx) in form.groups"
          :key="`${group.binding}-${group.id}-${gIdx}`"
          class="export-adjust-grid"
          :hidden="isAdjustGroupHidden(group)"
        >
          <div v-if="group.headerTitle" class="settings-block-title">{{ group.headerTitle }}</div>
          <div
            v-for="row in group.rows"
            :key="row.key"
            class="settings-row"
            :data-adjust-key="row.key"
            :title="row.help"
            :hidden="isAdjustRowHidden(group, row.key)"
          >
            <div class="settings-row-copy"><b>{{ row.label }}</b></div>
            <div class="settings-row-control">
              <span style="display: contents">
                <select v-model="row.selectedValue" :aria-label="row.label">
                  <option value="">{{ row.defaultDisplay }}</option>
                  <option v-for="opt in row.options" :key="opt.value" :value="opt.value">
                    {{ opt.label }}
                  </option>
                </select>
              </span>
            </div>
          </div>
        </div>
      </template>
    </details>

    <div ref="statusRef" class="export-status" data-export-status role="status" tabindex="-1">
      <DiagnosticsList
        v-if="statusDisplayItems.length"
        :items="statusDisplayItems"
        :entries="entries"
        blocked-title="无法生成，请先处理"
      />
    </div>
</template>
