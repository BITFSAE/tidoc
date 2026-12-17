<script setup lang="ts">
import { computed } from 'vue';
import { buildDiagnosticSections } from './logic';
import type { EntryRecord, SchemaDiagnostic } from './types';

const props = withDefaults(
  defineProps<{
    items?: SchemaDiagnostic[] | null;
    entries?: EntryRecord[];
    blockedTitle?: string;
  }>(),
  {
    items: () => [],
    entries: () => [],
    blockedTitle: '需处理',
  },
);

const sections = computed(() =>
  buildDiagnosticSections(props.items, props.entries, props.blockedTitle),
);
</script>

<template>
  <section
    v-for="section in sections"
    :key="section.level"
    :class="['diagnostic-section', `is-${section.level}`]"
    :aria-label="section.label"
  >
    <b class="diagnostic-title">{{ section.title }}</b>
    <ul class="diagnostic-list">
      <li v-for="(row, index) in section.rows" :key="index">
        <span>{{ row.message }}</span>
        <small v-if="row.scope" :title="row.scopeTitle || undefined">{{ row.scope }}</small>
        <small v-if="row.missingFields">{{ row.missingFields }}</small>
      </li>
    </ul>
  </section>
</template>
