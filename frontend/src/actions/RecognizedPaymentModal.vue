<script setup lang="ts">
defineProps<{
  amountSummary: string;
  notes: string;
  invoiceTotalText: string;
  invoiceMatchesSum: boolean;
}>();
</script>

<template>
  <div class="hint">识别到付款金额：{{ amountSummary }}</div>
  <div v-if="notes" class="hint warn">{{ notes }}</div>
  <div v-if="invoiceTotalText" class="hint">
    发票金额：{{ invoiceTotalText }}{{ invoiceMatchesSum ? '' : '，与截图金额不一致，请确认。' }}
  </div>
</template>
