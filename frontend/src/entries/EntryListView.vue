<script setup lang="ts">
import ArchivedMatchBar from './ArchivedMatchBar.vue';
import EntryCard from './EntryCard.vue';
import EntryGroupSection from './EntryGroupSection.vue';
import type {
  ArchivedMatchBarModel,
  EntryCardItem,
  EntryGroupHandlers,
  EntryGroupViewModel,
} from './types';

defineProps<{
  empty: boolean;
  grouped: boolean;
  items: EntryCardItem[];
  groups: EntryGroupViewModel[];
  groupHandlers: EntryGroupHandlers;
  archivedMatch: ArchivedMatchBarModel | null;
  onJumpArchived: (mode: 'keep' | 'clear') => void;
}>();
</script>

<template>
  <template v-if="!empty">
    <template v-if="grouped">
      <EntryGroupSection
        v-for="group in groups"
        :key="group.collapseKey"
        :group="group"
        :handlers="groupHandlers"
      />
    </template>
    <template v-else>
      <EntryCard
        v-for="item in items"
        :key="item.id"
        :model="item.model"
        :handlers="item.handlers"
      />
    </template>
    <ArchivedMatchBar
      v-if="archivedMatch"
      :model="archivedMatch"
      :on-jump="onJumpArchived"
    />
  </template>
</template>
