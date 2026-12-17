<script setup lang="ts">
import { ref } from 'vue';

const props = defineProps<{
  initialValue: string;
}>();

const value = ref(props.initialValue);

function onInput(event: Event): void {
  value.value = (event.target as HTMLInputElement).value;
}

function getValue(): string {
  return value.value;
}

defineExpose({ getValue });
</script>

<template>
  <div class="form-row">
    <label>实付金额</label>
    <input
      id="qpInput"
      :value="value"
      type="number"
      step="0.01"
      placeholder="例如 128.50"
      @input="onInput"
    />
  </div>
</template>
