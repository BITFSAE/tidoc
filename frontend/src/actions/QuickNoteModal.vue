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
  <div class="form-row" style="margin-top:14px">
    <label>条目备注</label>
    <textarea
      id="qnInput"
      ref="textareaRef"
      v-model="value"
      rows="5"
      style="width:100%;font-family:inherit;font-size:13px;padding:10px;border-radius:9px;border:1px solid var(--line);resize:vertical"
    />
  </div>
</template>
