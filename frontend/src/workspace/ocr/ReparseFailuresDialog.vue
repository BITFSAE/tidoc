<script setup lang="ts">
import { computed } from 'vue';
import type { ReparseFailure } from './types';

const props = defineProps<{
  failures: ReparseFailure[];
  labels: Record<string, string>;
  onOpen: (id: string) => void;
}>();

const rows = computed(() => (
  props.failures.map((row, index) => ({
    entryId: row.entry_id,
    label: props.labels[row.entry_id] || `第 ${index + 1} 个条目`,
    error: row.error || '未返回失败原因，请重试。',
  }))
));
</script>

<template>
  <p class="bindle-inline-note" style="margin-bottom:10px">核对原发票材料后可重试。</p>
  <div class="diagnostic-section is-blocked" role="alert">
    <b class="diagnostic-title">{{ rows.length }} 张发票识别失败</b>
    <ul class="diagnostic-list">
      <li v-for="(row, index) in rows" :key="`${row.entryId}:${index}`">
        <b>{{ row.label }}</b>
        <div>{{ row.error }}</div>
        <button type="button" class="link-btn" :data-reparse-failure="index" @click="onOpen(row.entryId)">打开详情</button>
      </li>
    </ul>
  </div>
</template>
