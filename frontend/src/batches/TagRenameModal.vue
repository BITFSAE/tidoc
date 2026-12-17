<script setup lang="ts">
import { ref } from 'vue';

const props = defineProps<{
  oldTag: string;
}>();

const value = ref(props.oldTag);
const inputRef = ref<HTMLInputElement | null>(null);

function getValue(): string {
  return value.value;
}

function focus(): void {
  const input = inputRef.value;
  if (!input) return;
  input.focus();
  input.select();
}

defineExpose({ getValue, focus });
</script>

<template>
  <div class="form-row">
    <input id="renameTagInput" ref="inputRef" v-model="value" />
  </div>
</template>
