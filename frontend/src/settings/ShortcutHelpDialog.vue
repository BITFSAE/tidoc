<script setup lang="ts">
import type { ShortcutHelpRow } from './types';

defineProps<{
  rows: ShortcutHelpRow[];
}>();
</script>

<template>
  <div class="shortcut-list">
    <div v-for="[keys, label] in rows" :key="keys">
      <kbd>{{ keys }}</kbd>
      <span>{{ label }}</span>
    </div>
  </div>
</template>
