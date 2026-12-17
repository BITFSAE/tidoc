<script setup lang="ts">
import { ref } from 'vue';
import type { Batch } from '../api';
import type { BatchFormValues } from './types';

const props = defineProps<{
  batch: Batch;
  reimbursed: boolean;
  onOpenBatchFields: () => void;
}>();

const name = ref(props.batch.name || '');
const note = ref(props.batch.note || '');
const nameInputRef = ref<HTMLInputElement | null>(null);
const noteInputRef = ref<HTMLTextAreaElement | null>(null);

function getValues(): BatchFormValues {
  return {
    name: nameInputRef.value?.value ?? name.value,
    note: noteInputRef.value?.value ?? note.value,
  };
}

defineExpose({ getValues });
</script>

<template>
  <div class="form-row">
    <label>批次名称</label>
    <input id="bName" ref="nameInputRef" v-model="name" />
  </div>
  <div class="form-row">
    <label>批次备注（可选）</label>
    <textarea
      id="bNote"
      ref="noteInputRef"
      v-model="note"
      rows="3"
      style="width:100%;font-family:inherit;font-size:13px;padding:10px;border-radius:9px;border:1px solid var(--line);resize:vertical"
    />
  </div>
  <button
    v-if="!reimbursed"
    type="button"
    class="btn ghost"
    @click="onOpenBatchFields()"
  >
    批次报账信息
  </button>
</template>
