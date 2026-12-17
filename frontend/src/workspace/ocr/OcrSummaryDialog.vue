<script setup lang="ts">
import { computed } from 'vue';
import PaymentAiSummaryList from '../../payment/PaymentAiSummaryList.vue';
import type { PaymentAiJobState } from '../../payment-ai-ui';
import { OCR_FIELD_LABEL } from '../common';
import type { OcrSkippedRow, OcrSummaryRow } from './types';

const props = defineProps<{
  rows: OcrSummaryRow[] | null;
  skipped: OcrSkippedRow[] | null;
  paymentJob: PaymentAiJobState | null;
  entryLabels: Record<string, string>;
  onGotoEntry: (entryId: string) => void;
}>();

const hasInvoice = computed(() => props.rows !== null);
const hasPayment = computed(() => Boolean(props.paymentJob?.entries?.length));
const both = computed(() => hasInvoice.value && hasPayment.value);

function labelFor(entryId: string): string {
  return props.entryLabels[entryId] || '条目';
}

function okNote(row: OcrSummaryRow): string {
  const bits: string[] = [];
  if (row.applied_fields?.length) {
    bits.push(`已补齐 ${row.applied_fields.map((f) => OCR_FIELD_LABEL[f] || f).join('、')}`);
  }
  if (row.items_replaced) bits.push('明细已按识别结果修复');
  if (row.local_preferred_fields?.length) {
    bits.push(`已保留软件识别的 ${row.local_preferred_fields.map((f) => OCR_FIELD_LABEL[f] || f).join('、')}`);
  }
  if (row.pending_count) bits.push(`${row.pending_count} 项差异待确认`);
  if (!bits.length) bits.push('与当前数据一致');
  return bits.join(' · ');
}
</script>

<template>
  <template v-if="hasInvoice">
    <div v-if="both" class="cloud-summary-title">发票</div>
    <div class="ocr-summary-list">
      <div v-if="!rows?.length" class="hint">没有识别结果。</div>
      <template v-for="row in rows || []" :key="row.entry_id">
        <div v-if="!row.ok" class="ocr-summary-row err">
          <span class="ocr-summary-icon">✗</span>
          <span class="ocr-summary-label">{{ labelFor(row.entry_id) }}</span>
          <span class="ocr-summary-note">{{ row.error || '识别失败' }}</span>
        </div>
        <button
          v-else
          type="button"
          class="ocr-summary-row"
          :class="row.pending_count ? 'warn' : 'ok'"
          :data-ocr-goto="row.entry_id"
          @click="onGotoEntry(row.entry_id)"
        >
          <span class="ocr-summary-icon">{{ row.pending_count ? '!' : '✓' }}</span>
          <span class="ocr-summary-label">{{ labelFor(row.entry_id) }}</span>
          <span class="ocr-summary-note">{{ okNote(row) }}</span>
        </button>
      </template>
    </div>
    <div v-if="skipped?.length" class="ocr-summary-list muted-list">
      <div v-for="item in skipped" :key="item.entry_id" class="ocr-summary-row muted">
        <span class="ocr-summary-icon">–</span>
        <span class="ocr-summary-label">{{ labelFor(item.entry_id) }}</span>
        <span class="ocr-summary-note">{{ item.reason || '跳过' }}</span>
      </div>
    </div>
  </template>

  <template v-if="hasPayment">
    <div v-if="both" class="cloud-summary-title">付款截图</div>
    <div class="ocr-summary-list" data-payment-summary>
      <PaymentAiSummaryList :job="paymentJob" @goto-entry="onGotoEntry" />
    </div>
  </template>
</template>
