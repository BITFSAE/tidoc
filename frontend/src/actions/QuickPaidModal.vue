<script setup lang="ts">
import { ref } from 'vue';

const props = defineProps<{
  initialValue: string;
}>();

const value = ref(props.initialValue);
const inputRef = ref<HTMLInputElement | null>(null);

function getValue(): string {
  return inputRef.value?.value ?? value.value;
}

defineExpose({ getValue });
</script>

<template>
  <div class="form-row">
    <label>实付金额</label>
    <input
      id="qpInput"
      ref="inputRef"
      v-model="value"
      type="number"
      step="0.01"
      placeholder="例如 128.50"
    />
  </div>
</template>
