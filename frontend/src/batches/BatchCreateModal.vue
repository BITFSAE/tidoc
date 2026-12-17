<script setup lang="ts">
import { ref } from 'vue';
import type { BatchCreateValues } from './types';

defineProps<{
  canShare: boolean;
}>();

const name = ref('');
const note = ref('');
const shared = ref(false);
const nameInputRef = ref<HTMLInputElement | null>(null);
const noteInputRef = ref<HTMLInputElement | null>(null);
const sharedInputRef = ref<HTMLInputElement | null>(null);

function getValues(): BatchCreateValues {
  return {
    name: nameInputRef.value?.value ?? name.value,
    note: noteInputRef.value?.value ?? note.value,
    shared: !!(sharedInputRef.value?.checked ?? shared.value),
  };
}

defineExpose({ getValues });
</script>

<template>
  <div class="form-row">
    <label>批次名称</label>
    <input id="bName" ref="nameInputRef" v-model="name" placeholder="如：7月第一批 / 张三这次的" />
  </div>
  <div class="form-row">
    <label>批次备注（可选）</label>
    <input id="bNote" ref="noteInputRef" v-model="note" placeholder="备注这批的用途或注意事项" />
  </div>
  <label v-if="canShare" class="hub-inline-check">
    <input id="bShared" ref="sharedInputRef" v-model="shared" type="checkbox" />
    同时创建同名共享批次并同步
  </label>
</template>
