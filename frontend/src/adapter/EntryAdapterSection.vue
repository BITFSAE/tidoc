<script setup lang="ts">
import { computed } from 'vue';
import DiagnosticsList from './DiagnosticsList.vue';
import type { EntryAdapterSource, EntryRecord, SchemeDefinition } from './types';

const props = defineProps<{
  entry: EntryRecord;
  locked: boolean;
  onEditFields: () => void;
  onRebind: () => void;
}>();

const lockTitle = computed(() => props.locked ? '所属批次已报销锁定，不可修改' : undefined);

const materialCodes = new Set(['MATERIAL_REQUIRED', 'RULE_MATERIAL_REQUIRED', 'INVOICE_BLOCKED']);

const hasFields = computed(() => {
  const def = props.entry.adapter?.definition as SchemeDefinition | undefined | null;
  return (def?.fields || []).some((f) => f.scope === 'entry');
});
const notices = computed(() =>
  (props.entry.diagnostics || []).filter((d) => !d.code || !materialCodes.has(d.code)),
);
const sources = computed(() => props.entry.adapter_sources || []);
const history = computed(() => props.entry.extension_history || []);

function sourceFieldLabel(source: EntryAdapterSource, fieldId: string): string {
  const field = (source.definition?.fields || []).find((f) => f.id === fieldId);
  return field?.label || fieldId;
}

function historyKindLabel(kind: string): string {
  if (kind === 'rebind') return '规则变更';
  if (kind === 'material') return '材料角色变更';
  return '附加信息变更';
}
</script>

<template>
  <summary>
    报账方案 · {{ entry.adapter?.scheme_name || '未选择' }}
    <template v-if="notices.length">&nbsp;<span class="badge warning">待处理</span></template>
  </summary>
  <div>
    <button v-if="hasFields" type="button" class="btn small ghost" :disabled="locked" :title="lockTitle" @click="onEditFields">
      填写报账信息
    </button>
    <button type="button" class="btn small ghost" :disabled="locked" :title="lockTitle" @click="onRebind">更改方案</button>
  </div>
  <DiagnosticsList :items="notices" :entries="[entry]" />
  <details v-for="(source, sIdx) in sources" :key="sIdx">
    <summary>来源报账信息 · {{ source.definition?.manifest?.name || '外部方案' }}</summary>
    <p v-for="(record, rIdx) in source.extension_values || []" :key="rIdx" class="hint">
      {{ sourceFieldLabel(source, record.field_id) }}：{{ JSON.stringify(record.value) }}
    </p>
  </details>
  <p v-for="(item, hIdx) in history" :key="hIdx" class="hint">
    {{ historyKindLabel(String(item.kind || '')) }} · {{ item.changed_at }}
  </p>
</template>
