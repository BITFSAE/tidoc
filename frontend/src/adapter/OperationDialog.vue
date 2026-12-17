<script setup lang="ts">
import { ref } from 'vue';

const props = defineProps<{
  initialMessage: string;
}>();

const statusText = ref(props.initialMessage);

function setStatus(text: string): void {
  statusText.value = text;
}

defineExpose({ setStatus });
</script>

<template>
  <p class="hint" role="status">{{ statusText }}</p>
</template>
