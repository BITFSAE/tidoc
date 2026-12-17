<script setup lang="ts">
import { ref } from 'vue';

const props = defineProps<{
  oldTag: string;
}>();

const value = ref(props.oldTag);
const inputRef = ref<HTMLInputElement | null>(null);

function getValue(): string {
  return inputRef.value?.value ?? value.value;
}

defineExpose({ getValue });
</script>

<template>
  <div class="form-row">
    <input id="renameTagInput" ref="inputRef" v-model="value" />
  </div>
</template>
