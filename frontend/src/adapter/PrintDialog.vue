<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue';
import { Api } from '../api';
import { taskProgress } from '../app';
import SchemaFormView from '../schema/SchemaFormView.vue';
import type { SchemaFormExposed } from '../schema/types';
import SelectField from '../select/SelectField.vue';
import type { SelectOptionItem } from '../select/types';
import OverviewColumns from './OverviewColumns.vue';
import { readHiddenColumns, saveHiddenColumns } from './overviewColumns';
import DiagnosticsList from './DiagnosticsList.vue';
import ExportOutputItem, { type OutputRowModel } from './ExportOutputItem.vue';
import PrintAdjustSection from './PrintAdjustSection.vue';
import {
  afterCheck,
  errorMessage,
  exportRowState,
  runStep,
  splitDiagnostics,
} from './logic';
import {
  buildAdjustForms,
  buildExtraFieldSections,
  buildPrintBindings,
  buildPrintOutputRows,
  collectPrintOptions,
  isAdjustGroupHidden,
  rememberOutputMemory,
  rowHasExtras,
  type AdjustFormState,
  type ExtraFieldSectionModel,
} from './printModel';
import type {
  EntryRecord,
  ExportGroupInfo,
  ExportPlan,
  ModalApi,
  PayeeRecord,
  PrintComponentStatus,
  SchemaDiagnostic,
  SchemeRecord,
} from './types';

const props = defineProps<{
  ids: string[];
  entries: EntryRecord[];
  initialPeople: PayeeRecord[];
  component: PrintComponentStatus;
  liveSchemes: Map<string, SchemeRecord>;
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
const payeeOptions = computed<SelectOptionItem[]>(() => [
  { value: '', label: '沿用批次或方案默认' },
  ...people.value.map((p) => ({
    value: p.id,
    label: `${p.name}${p.account_number ? ' · 尾号 ' + p.account_number.slice(-4) : ''}`,
  })),
]);
const rootRef = ref<HTMLDivElement | null>(null);
const errorMsg = ref('');
const errorRef = ref<HTMLElement | null>(null);
const statusRef = ref<HTMLElement | null>(null);

const supportsSkipTails = Boolean(
  props.component.pdf_features?.includes('skip_blank_inspection_tails'),
);
const allRailway =
  Boolean(props.entries.length) && props.entries.every((e) => e.invoice_type === 'railway');

const bindings = buildPrintBindings(props.entries);
const builtOutputs = buildPrintOutputRows(
  props.entries,
  bindings,
  props.liveSchemes,
  props.component,
);
const outputRows = reactive<OutputRowModel[]>(builtOutputs.rows);
const adjustForms = reactive<AdjustFormState[]>(
  buildAdjustForms(bindings, props.liveSchemes, builtOutputs.materialOutputs),
);
const extraSections = buildExtraFieldSections(props.entries, bindings);

const extraFormRefs = new Map<string, SchemaFormExposed>();
const extraVisibilityRequests = new Map<string, number>();

function registerExtraForm(uid: string, instance: unknown): void {
  if (instance && typeof (instance as SchemaFormExposed).values === 'function') {
    extraFormRefs.set(uid, instance as SchemaFormExposed);
  } else {
    extraFormRefs.delete(uid);
  }
}

async function onExtraFieldChange(
  section: Extract<ExtraFieldSectionModel, { kind: 'exportForm' | 'unbatchedForm' }>,
  values: Record<string, unknown>,
): Promise<void> {
  invalidate();
  const form = extraFormRefs.get(section.uid);
  if (!form) return;
  const reqId = (extraVisibilityRequests.get(section.uid) || 0) + 1;
  extraVisibilityRequests.set(section.uid, reqId);
  try {
    const next = await Api.previewFormDescription(
      section.scope,
      'export-preview',
      values,
      section.schemeId,
      section.revision,
    );
    if (extraVisibilityRequests.get(section.uid) === reqId) {
      form.refreshVisibility(next);
    }
  } catch (e) {
    if (extraVisibilityRequests.get(section.uid) === reqId) {
      form.errors(e);
    }
  }
}

function onModeChange(row: OutputRowModel, nextIndex: number): void {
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

const selectedRows = computed(() => outputRows.filter((r) => r.checked));
const standardSheets = computed(() => selectedRows.value.filter(
  r => r.output.type === 'xlsx' && !r.output.columns?.length,
));
const showRailwayColumns = computed(() =>
  standardSheets.value.some(r => r.output.id === 'generic_overview') &&
  props.entries.some(e => e.invoice_type === 'railway'),
);
const hiddenColumns = ref(readHiddenColumns());
const rowVisibility = computed(() =>
  exportRowState(
    selectedRows.value.map((r) => ({
      output: r.output,
      binding: r.binding,
      definition: r.definition,
    })),
  ),
);
const hasAnyAdjustVisible = computed(
  () =>
    adjustForms.some((f) => f.groups.some((g) => !isAdjustGroupHidden(g, selectedRows.value))) ||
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

const outputNames = reactive<Record<string, string>>({});
const invalidNames = ref<Set<string>>(new Set());
const previewGroups = ref<ExportGroupInfo[]>([]);
const statusDiagnostics = ref<SchemaDiagnostic[]>([]);

const statusSplit = computed(() => splitDiagnostics({ diagnostics: statusDiagnostics.value }));
const statusDisplayItems = computed(() => [
  ...statusSplit.value.blocking,
  ...statusSplit.value.warnings,
]);

function rowGroups(row: OutputRowModel): ExportGroupInfo[] {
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

function collect(): Record<string, unknown> {
  const exportFieldValues: Record<string, Record<string, unknown>> = {};
  const batchFieldValues: Record<string, Record<string, unknown>> = {};
  for (const sec of extraSections) {
    if (sec.kind === 'exportForm') {
      exportFieldValues[sec.binding] = extraFormRefs.get(sec.uid)?.values() || {};
    } else if (sec.kind === 'unbatchedForm') {
      batchFieldValues[sec.binding] = extraFormRefs.get(sec.uid)?.values() || {};
    }
  }
  const options = collectPrintOptions({
    exportDate: exportDate.value,
    selectedPayeeId: selectedPayeeId.value,
    outputNames,
    outputRows,
    selectedRows: selectedRows.value,
    adjustForms,
    bindings,
    batchFieldValues,
    exportFieldValues,
  });
  return standardSheets.value.length && hiddenColumns.value.length
    ? { ...options, excluded_overview_columns: hiddenColumns.value }
    : options;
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
    (rootRef.value?.querySelector('[data-output-name][aria-invalid]') as HTMLElement | null);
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
    if (request !== namesRequest || !rootRef.value?.isConnected || checking.value || generating.value) {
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
        rootRef.value?.isConnected &&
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
  if (!target?.matches('[data-output-name]') && !target?.closest('.schema-form')) invalidate();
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
    if (version !== formVersion || !rootRef.value?.isConnected) {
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
    if (!plan && rootRef.value?.isConnected) loadNames();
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
      ...(rootRef.value?.querySelectorAll<
        HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement
      >('input,select,textarea,button') || []),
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
    if (standardSheets.value.length) saveHiddenColumns(hiddenColumns.value);
    rememberOutputMemory(outputRows, builtOutputs.configuredByScope);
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
    if (rootRef.value?.isConnected) {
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
    invalidate();
  });
}

function cleanup(): void {
  stopNamePreview();
  if (plan) Api.cancelExport(plan.plan_id).catch(() => {});
}

onMounted(() => {
  loadNames();
});

defineExpose({
  handleRun,
  handleCancel,
  cleanup,
});
</script>

<template>
  <div ref="rootRef" class="settings-shell export-dialog" @change="onHostChange">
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

  <OverviewColumns
    v-if="standardSheets.length"
    v-model="hiddenColumns"
    @update:model-value="invalidate(false)"
    @change.stop
    :railway="showRailwayColumns"
  />

  <details
    v-if="builtOutputs.materialOutputs.length"
    :open="builtOutputs.separateInitiallyOpen"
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
          <SelectField
            v-model="selectedPayeeId"
            :options="payeeOptions"
            :hidden="rowVisibility.byClaimantOnly"
            data-export-payee
            aria-label="本次收款对象"
            block
            @change="invalidate()"
          />
        </div>
        <button type="button" class="btn small ghost" @click="managePayees">管理收款信息</button>
      </div>
    </div>
  </section>

  <section v-if="extraSections.length" class="settings-block export-fields">
    <div class="settings-block-title">补充信息</div>
    <template v-for="sec in extraSections" :key="sec.uid">
      <SchemaFormView
        v-if="sec.kind === 'exportForm'"
        :ref="(el) => registerExtraForm(sec.uid, el)"
        :description="sec.description"
        @change="onExtraFieldChange(sec, $event)"
      />
      <button
        v-else-if="sec.kind === 'batchBtn'"
        type="button"
        class="btn ghost small"
        @click="onEditFields('batch', sec.batchId, sec.schemeId, sec.revision)"
      >
        {{ sec.label }}
      </button>
      <div v-else>
        <p class="bindle-inline-note">未进批次条目（仅用于本次导出）</p>
        <SchemaFormView
          :ref="(el) => registerExtraForm(sec.uid, el)"
          :description="sec.description"
          @change="onExtraFieldChange(sec, $event)"
        />
      </div>
    </template>
  </section>

  <PrintAdjustSection
    :output-rows="outputRows"
    :adjust-forms="adjustForms"
    :selected-rows="selectedRows"
    :has-any-adjust-visible="hasAnyAdjustVisible"
    :has-any-extra-content="hasAnyExtraContent"
    :supports-skip-tails="supportsSkipTails"
    @mode-change="onModeChange"
    @adjust-change="invalidate()"
  />

  <div ref="statusRef" class="export-status" data-export-status role="status" tabindex="-1">
    <DiagnosticsList
      v-if="statusDisplayItems.length"
      :items="statusDisplayItems"
      :entries="entries"
      blocked-title="无法生成，请先处理"
    />
  </div>
  </div>
</template>
