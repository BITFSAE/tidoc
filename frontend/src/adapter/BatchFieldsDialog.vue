<script setup lang="ts">
import { computed, nextTick, reactive, ref } from 'vue';
import { Api } from '../api';
import { toast } from '../app';
import SchemaFormView from '../schema/SchemaFormView.vue';
import type { SchemaFormExposed } from '../schema/types';
import SelectField from '../select/SelectField.vue';
import type { SelectOptionItem } from '../select/types';
import { errorMessage, normalizeOutputSettingsValues } from './logic';
import type {
  BatchRecord,
  PayeeRecord,
  SchemaDescription,
  SchemeRecord,
  SettingCatalogSpec,
} from './types';

export interface BatchBindingSectionData {
  id: string;
  revision: string;
  scheme: SchemeRecord;
  hasBatchFields: boolean;
  hasSinglePayee: boolean;
  selectedPayeeId: string;
}

export interface OutputSettingsSpec {
  description: SchemaDescription;
  catalog: Record<string, SettingCatalogSpec>;
}

const props = defineProps<{
  batch: BatchRecord;
  sections: BatchBindingSectionData[];
  people: PayeeRecord[];
  outputSettingsSpec: OutputSettingsSpec | null;
  onEditFields: (scope: string, ownerId: string, schemeId: string, revisionId: string) => void;
}>();

const outputFormRef = ref<SchemaFormExposed | null>(null);
const errorMsg = ref('');
const errorRef = ref<HTMLElement | null>(null);
const payeeSelections = reactive<Record<string, string>>(
  Object.fromEntries(props.sections.map((sec) => [sec.id, sec.selectedPayeeId])),
);
const payeeOptions = computed<SelectOptionItem[]>(() => [
  { value: '', label: '沿用方案选择' },
  ...props.people.map((p) => ({
    value: p.id,
    label: `${p.name}${p.account_number ? ' · 尾号 ' + p.account_number.slice(-4) : ''}`,
  })),
]);

function setError(error: unknown): void {
  errorMsg.value = errorMessage(error);
  nextTick(() => errorRef.value?.focus());
}

async function onPayeeChange(schemeId: string, value: string): Promise<void> {
  try {
    await Api.setBatchPayee(props.batch.id, schemeId, value || null);
    toast('已保存批次收款对象', 'ok');
  } catch (e) {
    setError(e);
  }
}

async function saveOutputSettings(): Promise<void> {
  if (!props.outputSettingsSpec || !outputFormRef.value) return;
  try {
    const payload = normalizeOutputSettingsValues(
      outputFormRef.value.values(),
      props.outputSettingsSpec.catalog,
    );
    const updated = await Api.updateBatchOutputSettings(
      props.batch.id,
      payload,
      props.batch.updated_at || null,
    );
    props.batch.updated_at = updated.updated_at;
    toast('已保存', 'ok');
  } catch (e) {
    outputFormRef.value.errors(e);
  }
}
</script>

<template>
  <div v-if="errorMsg" ref="errorRef" class="schema-errors" tabindex="-1" role="alert">
    {{ errorMsg }}
  </div>
  <div v-for="sec in sections" :key="`${sec.id}:${sec.revision}`" class="detail-section">
    <h3>
      {{ sec.scheme.name }}{{ sec.revision && sec.revision !== sec.scheme.revision_id ? ' · 历史版本' : '' }}
    </h3>
    <button
      v-if="sec.hasBatchFields"
      type="button"
      class="btn ghost"
      @click="onEditFields('batch', batch.id, sec.id, sec.revision)"
    >
      填写批次信息
    </button>
    <label v-if="sec.hasSinglePayee" class="form-row">
      本批次收款对象
      <SelectField
        v-model="payeeSelections[sec.id]"
        :options="payeeOptions"
        aria-label="本批次收款对象"
        block
        @change="onPayeeChange(sec.id, $event)"
      />
    </label>
  </div>

  <details v-if="outputSettingsSpec" class="schema-advanced">
    <summary>批次输出设置</summary>
    <SchemaFormView ref="outputFormRef" :description="outputSettingsSpec.description" />
    <button type="button" class="btn ghost" @click="saveOutputSettings">保存批次输出设置</button>
  </details>
</template>
