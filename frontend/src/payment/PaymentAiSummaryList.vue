<script setup lang="ts">
import { computed } from 'vue';
import { fmtMoney } from '../app';
import type { PaymentAiJobState, PaymentAiSummaryEntry } from './types';

const props = defineProps<{
  job?: PaymentAiJobState | null;
}>();

const emit = defineEmits<{
  gotoEntry: [entryId: string];
}>();

interface SummaryRowView {
  entryId: string;
  label: string;
  state: 'warn' | 'ok';
  icon: string;
  note: string;
}

const rows = computed<SummaryRowView[]>(() => {
  return (props.job?.entries || []).map((row: PaymentAiSummaryEntry) => {
    const bits = [`${row.count} 张`];
    if (row.recognized_total) bits.push(`合计 ${fmtMoney(row.recognized_total)}`);
    if (row.applied) bits.push(`已填实付 ${fmtMoney(row.applied)}`);
    const notes = row.notes || [];
    return {
      entryId: row.entry_id,
      label: row.label,
      state: notes.length ? 'warn' : 'ok',
      icon: notes.length ? '!' : '✓',
      note: [...bits, ...notes].join(' · '),
    };
  });
});
</script>

<template>
  <button
    v-for="row in rows"
    :key="row.entryId"
    class="ocr-summary-row"
    :class="row.state"
    :data-ocr-goto="row.entryId"
    @click="emit('gotoEntry', row.entryId)"
  >
    <span class="ocr-summary-icon">{{ row.icon }}</span>
    <span class="ocr-summary-label">{{ row.label }}</span>
    <span class="ocr-summary-note">{{ row.note }}</span>
  </button>
</template>
