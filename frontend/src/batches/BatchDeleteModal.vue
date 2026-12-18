<script setup lang="ts">
import { ref, watch } from 'vue';
import type { Batch } from '../api';

const props = defineProps<{
  batch: Batch;
  count: number;
  onToggle: (deleteEntries: boolean) => void;
}>();

const deleteEntries = ref(false);

watch(deleteEntries, (checked) => {
  props.onToggle(checked);
});

function isDeleteEntries(): boolean {
  return deleteEntries.value;
}

defineExpose({ isDeleteEntries });
</script>

<template>
  <div class="batch-delete-confirm">
    <div class="batch-delete-copy">
      <b>{{ batch.name }}</b>
      <p>{{ count ? `${count} 个条目会移到「未进批次」，条目及其材料会保留。` : '这个批次中没有条目。' }}</p>
      <p v-if="batch.shared_batch" class="hub-inline-note">
        这里只删除本机批次。共享批次及已上传的条目会保留，需要撤回时请先在条目中操作。
      </p>
    </div>
    <label v-if="count" class="batch-delete-option" :class="{ 'is-selected': deleteEntries }">
      <input
        v-model="deleteEntries"
        type="checkbox"
        name="batchDeleteEntries"
        @click="deleteEntries = ($event.target as HTMLInputElement).checked"
      />
      <span><b>同时永久删除条目</b><small>将删除 {{ count }} 个条目及其全部材料，此操作不可恢复。</small></span>
    </label>
  </div>
</template>
