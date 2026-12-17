<script setup lang="ts">
import { computed, nextTick, onUnmounted, reactive, ref, watch } from 'vue';
import { Api } from '../api';
import SelectField from '../select/SelectField.vue';
import type { SelectOptionItem } from '../select/types';
import DiagnosticsList from './DiagnosticsList.vue';
import { errorMessage } from './logic';
import type { EntryRecord, RebindPlan, RebindPlanEntry, SchemeDefinition, SchemeRecord } from './types';

interface MappingSource {
  kind: 'fields' | 'materials';
  id: string;
  label: string;
  type?: string;
}

const props = defineProps<{
  ids: string[];
  entries: EntryRecord[];
  schemes: SchemeRecord[];
  onSyncButtons: (state: { previewDisabled: boolean; submitDisabled: boolean }) => void;
}>();

const selectedSchemeId = ref(props.schemes[0]?.id || '');
const targetScheme = ref<SchemeRecord | null>(null);
const mappingValues = reactive<Record<string, string>>({});
const plan = ref<RebindPlan | null>(null);
const errorMsg = ref('');
const errorRef = ref<HTMLElement | null>(null);

let active = true;
let formVersion = 0;
let mappingRequest = 0;
let mappingLoading = false;
let previewBusy = false;

onUnmounted(() => {
  active = false;
});

const schemeOptions = computed<SelectOptionItem[]>(() =>
  props.schemes.map((s) => ({ value: s.id, label: s.name })),
);

const statusTextMap: Record<string, string> = {
  complete: '齐备',
  partial: '待补充',
  draft: '草稿',
};

const sources = computed<MappingSource[]>(() => {
  const map = new Map<string, MappingSource>();
  for (const entry of props.entries) {
    const definition = entry.adapter?.definition as SchemeDefinition | undefined | null;
    for (const field of definition?.fields || []) {
      if (field.scope === 'entry') {
        map.set(`fields:${field.id}`, {
          kind: 'fields',
          id: field.id,
          label: field.label,
          type: field.type,
        });
      }
    }
    for (const role of entry.material_roles || []) {
      if (role.id !== 'invoice') {
        map.set(`materials:${role.id}`, {
          kind: 'materials',
          id: role.id,
          label: role.label || role.id,
        });
      }
    }
  }
  return [...map.values()];
});

function candidatesFor(source: MappingSource): Array<{ id: string; label?: string }> {
  const def = targetScheme.value?.definition;
  if (!def) return [];
  if (source.kind === 'fields') {
    return (def.fields || []).filter((f) => f.scope === 'entry' && f.type === source.type);
  }
  return (def.materials || []).filter((r) => r.id !== 'invoice' && r.reclassifiable !== false);
}

function candidateOptions(source: MappingSource): SelectOptionItem[] {
  return [
    { value: '', label: '按稳定标识保留；不兼容时保留为历史信息' },
    ...candidatesFor(source).map((item) => ({
      value: item.id,
      label: item.label || item.id,
    })),
  ];
}

function syncButtons(): void {
  props.onSyncButtons({
    previewDisabled: mappingLoading || previewBusy,
    submitDisabled: !plan.value || !plan.value.ok,
  });
}

function setError(error: unknown): void {
  errorMsg.value = errorMessage(error);
  nextTick(() => errorRef.value?.focus());
}

async function redrawMappings(): Promise<void> {
  const request = ++mappingRequest;
  const schemeId = selectedSchemeId.value;
  formVersion++;
  plan.value = null;
  mappingLoading = true;
  syncButtons();
  try {
    const target = await Api.schemeDetails(schemeId);
    if (request !== mappingRequest || schemeId !== selectedSchemeId.value) return;
    formVersion++;
    targetScheme.value = target;
    for (const key of Object.keys(mappingValues)) delete mappingValues[key];
  } catch (e) {
    setError(e);
  } finally {
    if (request === mappingRequest) {
      mappingLoading = false;
      syncButtons();
    }
  }
}

function collectMappings(): { fields: Record<string, string>; materials: Record<string, string> } {
  const value: { fields: Record<string, string>; materials: Record<string, string> } = {
    fields: {},
    materials: {},
  };
  for (const source of sources.value) {
    const chosen = mappingValues[`${source.kind}:${source.id}`];
    if (chosen) value[source.kind][source.id] = chosen;
  }
  return value;
}

function invalidate(): void {
  formVersion++;
  plan.value = null;
  syncButtons();
}

watch(selectedSchemeId, () => {
  redrawMappings();
});

function formatEntryTransition(e: RebindPlanEntry): string {
  const entry = props.entries.find((item) => item.id === e.entry_id);
  const oldLabel = statusTextMap[e.old_status] || e.old_status;
  const newLabel = statusTextMap[e.status] || e.status;
  return `${entry?.invoice_no || e.entry_id}：${oldLabel} → ${newLabel}`;
}

async function runPreview(): Promise<void> {
  plan.value = null;
  previewBusy = true;
  syncButtons();
  const version = formVersion;
  try {
    const candidate = await Api.previewRebind(
      props.ids,
      selectedSchemeId.value,
      null,
      collectMappings(),
    );
    if (version !== formVersion || !active) return;
    plan.value = candidate;
  } catch (e) {
    setError(e);
  } finally {
    previewBusy = false;
    syncButtons();
  }
}

// Initial load
redrawMappings();

defineExpose({
  runPreview,
  getPlan: () => plan.value,
  setError,
});
</script>

<template>
  <div v-if="errorMsg" ref="errorRef" class="schema-errors" tabindex="-1" role="alert">
    {{ errorMsg }}
  </div>
  <p class="hint">预览规则变化。发票原始信息及材料保留。</p>
  <label class="form-row">
    目标方案
    <SelectField
      v-model="selectedSchemeId"
      :options="schemeOptions"
      data-rebind-scheme
      aria-label="目标方案"
      block
    />
  </label>
  <details class="schema-advanced">
    <summary>字段和材料对应关系</summary>
    <div data-rebind-mappings>
      <template v-if="targetScheme">
        <label v-for="source in sources" :key="`${source.kind}:${source.id}`" class="form-row">
          {{ source.label }}
          <SelectField
            :data-rebind-kind="source.kind"
            :data-rebind-source="source.id"
            :model-value="mappingValues[`${source.kind}:${source.id}`] || ''"
            :options="candidateOptions(source)"
            :aria-label="source.label"
            block
            @update:model-value="mappingValues[`${source.kind}:${source.id}`] = $event"
            @change="invalidate()"
          />
        </label>
      </template>
    </div>
  </details>
  <div data-rebind-preview>
    <template v-if="plan">
      <DiagnosticsList :items="plan.diagnostics || []" :entries="entries" />
      <p v-for="e in plan.entries || []" :key="e.entry_id" class="hint">
        {{ formatEntryTransition(e) }}
      </p>
    </template>
  </div>
</template>
