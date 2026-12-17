<script setup lang="ts">
import { computed, reactive } from 'vue';
import { Api } from '../api';
import { QR_STAGE_LABEL, type QrFetchResponse, type QrReport, type QrReportFailure } from '../qr-ticket';
import { toast } from '../workspace/common';
import { cleanupDroppedPaths } from '../workspace/drop';
import { asTransferErrorMessage } from './helpers';
import type { BatchScanResult } from './types';

const props = defineProps<{
  report: QrReport;
  standalone?: boolean;
}>();

const emit = defineEmits<{
  'retry-preview': [scan: BatchScanResult, label: string, paths: string[]];
}>();

type RetryState = 'idle' | 'retrying' | 'done';
const retryStates = reactive<Record<number, RetryState>>({});

const fetched = computed(() => props.report.fetched || []);
const failed = computed(() => props.report.failed || []);
const warned = computed(() => fetched.value.filter((item) => (item.warnings || []).length > 0));
const hasRows = computed(() => fetched.value.length > 0 || failed.value.length > 0);
const allSuccessClean = computed(() => hasRows.value && !failed.value.length && !warned.value.length);
const openableCount = computed(() => failed.value.filter((item) => Boolean(item.open_url)).length);

const summaryText = computed(() => {
  const parts: string[] = [];
  if (fetched.value.length) parts.push(`取回 ${fetched.value.length} 张`);
  if (failed.value.length) parts.push(`${failed.value.length} 张没有成功`);
  return parts.join('，');
});

function ticketLabel(item: { name?: string; invoice_no?: string }): string {
  return `${item.name || '图片'}${item.invoice_no ? ` · 发票号码 ${item.invoice_no}` : ''}`;
}

function failureTip(item: QrReportFailure): string {
  return [QR_STAGE_LABEL[item.stage], item.detail].filter(Boolean).join('：');
}

function retryButtonText(index: number): string {
  const state = retryStates[index];
  if (state === 'retrying') return '正在重试…';
  if (state === 'done') return '已取回';
  return '重试';
}

async function handleRetry(item: QrReportFailure, index: number): Promise<void> {
  if (!item.open_url || retryStates[index] === 'retrying' || retryStates[index] === 'done') return;
  retryStates[index] = 'retrying';
  let paths: string[] = [];
  try {
    const data = (await Api.fetchInvoiceByQr('', { retry_url: item.open_url })) as QrFetchResponse;
    paths = data.paths || [];
    if (!paths.length) throw new Error('没有取回发票文件，请稍后再试。');
    const scan = (await Api.scanFiles(paths)) as BatchScanResult;
    emit('retry-preview', scan, '二维码取票重试', paths);
    paths = [];
    retryStates[index] = 'done';
  } catch (error) {
    await cleanupDroppedPaths(paths);
    retryStates[index] = 'idle';
    toast(asTransferErrorMessage(error) || '取票失败，请稍后重试', 'err');
  }
}

function handleOpenUrl(item: QrReportFailure): void {
  if (!item.open_url) return;
  Api.openExternalUrl(item.open_url).catch((e: unknown) => toast(asTransferErrorMessage(e), 'err'));
}
</script>

<template>
  <template v-if="hasRows">
    <div v-if="allSuccessClean" class="hint ok qr-report-head">
      已从税务平台取回 {{ fetched.length }} 张发票的文件。<small v-if="report.duplicates">另有 {{ report.duplicates }} 张图片的发票号码重复，已合并。</small>
    </div>
    <div v-else class="qr-report" :class="{ 'has-error': failed.length > 0 }">
      <div v-if="!standalone || report.duplicates || openableCount > 0" class="qr-report-head">
        <template v-if="!standalone">二维码取票：{{ summaryText }}</template>
        <small v-if="report.duplicates">另有 {{ report.duplicates }} 张图片的发票号码重复，已合并。</small>
        <small v-if="openableCount > 0">下载 PDF / XML 后，把文件拖进软件即可。</small>
      </div>
      <div v-for="(item, index) in failed" :key="`fail-${index}`" class="qr-report-row err">
        <b>{{ ticketLabel(item) }}</b>
        <span :title="failureTip(item) || undefined">{{ item.error }}</span>
        <div v-if="item.open_url" class="qr-report-actions">
          <button
            type="button"
            class="btn small"
            :data-qr-retry="index"
            :disabled="retryStates[index] === 'retrying' || retryStates[index] === 'done'"
            :aria-busy="retryStates[index] === 'retrying' ? 'true' : undefined"
            @click="handleRetry(item, index)"
          >
            {{ retryButtonText(index) }}
          </button>
          <button
            type="button"
            class="btn small"
            :data-qr-open="index"
            @click="handleOpenUrl(item)"
          >
            在浏览器中打开
          </button>
        </div>
        <small v-else-if="item.code === 'platform_changed'">
          软件没能读出取票链接，可以用手机扫描这张二维码，在浏览器里下载发票文件后拖进软件。
        </small>
      </div>
      <div v-for="(item, index) in warned" :key="`warn-${index}`" class="qr-report-row warn">
        <b>{{ ticketLabel(item) }}</b>
        <span>{{ item.warnings.join('；') }}</span>
      </div>
    </div>
  </template>
</template>
