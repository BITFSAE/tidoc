<script setup lang="ts">
import HtmlFragment from '../entries/HtmlFragment';
import { uiIcon } from '../workspace/common';
import type { BatchMenuEntry } from './types';

defineProps<{
  entries: BatchMenuEntry[];
  onSelect: (entry: Extract<BatchMenuEntry, { kind: 'item' }>) => Promise<void> | void;
}>();

function iconHtml(name?: string): string {
  return name ? uiIcon(name, 14) : '';
}
</script>

<template>
  <template v-for="entry in entries" :key="entry.id">
    <div v-if="entry.kind === 'sep'" class="menu-sep" role="separator"></div>
    <button
      v-else
      type="button"
      :class="{ danger: entry.danger, 'is-disabled': entry.disabled }"
      :title="entry.title || undefined"
      :aria-disabled="entry.disabled ? 'true' : undefined"
      :onclick.prop="() => onSelect(entry)"
    >
      <HtmlFragment v-if="iconHtml(entry.icon)" :html="iconHtml(entry.icon)" />
      <span>{{ entry.label }}</span>
    </button>
  </template>
</template>
