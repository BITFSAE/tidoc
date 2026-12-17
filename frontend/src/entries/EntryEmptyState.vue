<script setup lang="ts">
import ArchivedMatchBar from './ArchivedMatchBar.vue';
import type { EntryEmptyKind, EntryEmptyStateViewModel } from './types';

defineProps<{
  model: EntryEmptyStateViewModel;
  onAction: (kind: EntryEmptyKind) => void;
  onJumpArchived: (mode: 'keep' | 'clear') => void;
}>();
</script>

<template>
  <div id="emptyIllus" class="empty-illus">
    <svg
      v-if="model.kind === 'archived-filtered' || model.kind === 'filtered-empty'"
      viewBox="0 0 48 48"
      width="44"
      height="44"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <circle cx="21" cy="21" r="13" />
      <path d="m31 31 7 7M16 21h10M21 16v10" />
    </svg>
    <svg
      v-else-if="model.kind === 'archived-empty' || model.kind === 'active-all-archived'"
      viewBox="0 0 48 48"
      width="44"
      height="44"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M7 17h34v24H7z" />
      <path d="M5 11h38v6H5zM18 25h12" />
    </svg>
    <svg
      v-else-if="model.kind === 'warning-all-reviewed'"
      viewBox="0 0 48 48"
      width="44"
      height="44"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <circle cx="24" cy="24" r="16" />
      <path d="m16.5 24.5 5 5 10-11" />
    </svg>
    <svg
      v-else
      viewBox="0 0 48 48"
      width="42"
      height="42"
      fill="none"
      stroke="currentColor"
      stroke-width="1.6"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M9 14h22l6 6v22a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V16a2 2 0 0 1 2-2z" />
      <path d="M31 14v6h6M14 26h16M14 32h12M14 38h8" />
      <path d="M9 14l3-5h18l3 5" opacity=".6" />
    </svg>
  </div>
  <h2 id="emptyTitle" class="empty-title">{{ model.title }}</h2>
  <p id="emptySub" class="empty-sub">{{ model.subtitle }}</p>
  <button id="emptyNew" class="btn primary" @click="onAction(model.kind)">{{ model.actionLabel }}</button>
  <ArchivedMatchBar
    v-if="model.archivedMatch"
    :model="model.archivedMatch"
    :on-jump="onJumpArchived"
  />
</template>
