<script setup lang="ts">
import { ref } from 'vue';

const props = defineProps<{
  initialValue: string;
}>();

const value = ref(props.initialValue);

function getValue(): string {
  return value.value;
}

defineExpose({ getValue });
</script>

<template>
  <div class="form-row">
    <textarea
      id="batchEntryNote"
      v-model="value"
      rows="4"
      placeholder="这条在本批次中的催办事项"
    />
  </div>
</template>
