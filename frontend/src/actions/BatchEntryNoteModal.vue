<script setup lang="ts">
import { ref } from 'vue';

const props = defineProps<{
  initialValue: string;
}>();

const value = ref(props.initialValue);
const textareaRef = ref<HTMLTextAreaElement | null>(null);

function getValue(): string {
  return textareaRef.value?.value ?? value.value;
}

defineExpose({ getValue });
</script>

<template>
  <div class="form-row">
    <textarea
      id="batchEntryNote"
      ref="textareaRef"
      v-model="value"
      rows="4"
      placeholder="这条在本批次中的催办事项"
    />
  </div>
</template>
