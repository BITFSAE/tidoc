<script setup lang="ts">
import { historyFieldLabel, historyValue } from '../workspace/common';
import type { FieldHistoryItem } from './types';

defineProps<{
  history: FieldHistoryItem[];
}>();
</script>

<template>
  <details class="detail-section minor-section">
    <summary>修改记录</summary>
    <div class="history-list">
      <div v-if="!history.length" class="attach-item" style="color:var(--ink-soft)">暂无修改记录</div>
      <div v-for="(h, idx) in history" :key="h.id ?? idx" class="hitem">
        <span class="h-time">{{ h.changed_at }}</span>
        <span class="h-field">{{ historyFieldLabel(h.field) }}</span>
        <span class="h-val">「{{ historyValue(h.field, h.old_value) }}」→「{{ historyValue(h.field, h.new_value) }}」</span>
      </div>
    </div>
  </details>
</template>
