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

function getValues(): BatchCreateValues {
  return {
    name: name.value,
    note: note.value,
    shared: shared.value,
  };
}

function focus(): void {
  nameInputRef.value?.focus();
}

defineExpose({ getValues, focus });
</script>

<template>
  <div class="form-row">
    <label>批次名称</label>
    <input id="bName" ref="nameInputRef" v-model="name" placeholder="如：7月第一批 / 张三这次的" />
  </div>
  <div class="form-row">
    <label>批次备注（可选）</label>
    <input id="bNote" v-model="note" placeholder="备注这批的用途或注意事项" />
  </div>
  <label v-if="canShare" class="hub-inline-check">
    <input
      id="bShared"
      v-model="shared"
      type="checkbox"
      @click="shared = ($event.target as HTMLInputElement).checked"
    />
    同时创建同名共享批次并同步
  </label>
</template>
