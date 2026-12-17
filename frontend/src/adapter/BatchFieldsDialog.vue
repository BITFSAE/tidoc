<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue';
import { Api } from '../api';
import { toast } from '../app';
import { errorMessage } from './logic';
import type { BatchRecord, PayeeRecord, SchemaFormInstance, SchemeRecord } from './types';

export interface BatchBindingSectionData {
  id: string;
  revision: string;
  scheme: SchemeRecord;
  hasBatchFields: boolean;
  hasSinglePayee: boolean;
  selectedPayeeId: string;
}

const props = defineProps<{
  batch: BatchRecord;
  sections: BatchBindingSectionData[];
  people: PayeeRecord[];
  outputSettingsForm: SchemaFormInstance | null;
  onEditFields: (scope: string, ownerId: string, schemeId: string, revisionId: string) => void;
}>();

const outputHostRef = ref<HTMLElement | null>(null);
const errorMsg = ref('');
const errorRef = ref<HTMLElement | null>(null);

onMounted(() => {
  if (outputHostRef.value && props.outputSettingsForm) {
    outputHostRef.value.replaceChildren(props.outputSettingsForm.root);
  }
});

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
  if (!props.outputSettingsForm) return;
  try {
    const updated = await Api.updateBatchOutputSettings(
      props.batch.id,
      props.outputSettingsForm.values(),
      props.batch.updated_at || null,
    );
    props.batch.updated_at = updated.updated_at;
    toast('已保存', 'ok');
  } catch (e) {
    props.outputSettingsForm.errors(e);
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
      <span style="display: contents">
        <select
          :value="sec.selectedPayeeId"
          @change="onPayeeChange(sec.id, ($event.target as HTMLSelectElement).value)"
        >
          <option value="">沿用方案选择</option>
          <option v-for="p in people" :key="p.id" :value="p.id">
            {{ p.name }}{{ p.account_number ? ' · 尾号 ' + p.account_number.slice(-4) : '' }}
          </option>
        </select>
      </span>
    </label>
  </div>

  <details v-if="outputSettingsForm" class="schema-advanced">
    <summary>批次输出设置</summary>
    <div ref="outputHostRef"></div>
    <button type="button" class="btn ghost" @click="saveOutputSettings">保存批次输出设置</button>
  </details>
</template>
