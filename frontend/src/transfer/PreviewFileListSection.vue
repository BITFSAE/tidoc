<script setup lang="ts">
import type { PreviewFileListItem } from './types';

defineProps<{
  title: string;
  description?: string;
  descriptionClass?: string;
  items: PreviewFileListItem[];
}>();
</script>

<template>
  <div v-if="items.length" class="detail-section" style="margin-top:16px">
    <h3>{{ title }}<span class="h3-line" /></h3>
    <div
      v-if="description"
      :class="descriptionClass || 'hint'"
      :style="{ marginBottom: descriptionClass === 'bindle-inline-note' ? '8px' : '10px' }"
    >
      {{ description }}
    </div>
    <div class="bi-muted-list">
      <div v-for="(item, idx) in items" :key="`${item.path}:${idx}`" class="bi-file">
        <span class="attach-type">{{ item.typeLabel }}</span>
        <span class="bi-name" :data-tooltip-overflow="item.name">{{ item.name }}</span>
        <span v-if="item.extraWarning" class="bi-warning">{{ item.extraWarning }}</span>
        <span v-if="item.warning" class="bi-warning">{{ item.warning }}</span>
      </div>
    </div>
  </div>
</template>
