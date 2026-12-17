<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { fmtMoney } from '../workspace/common';
import {
  entryInspectionCount,
  formatVerificationBatchSummary,
  isEntryCompleteForVerification,
  isEntryInspectionFlagged,
  verificationBatchAutoLabel,
  verificationBatchStateLabel,
  verificationPlanNote,
  verificationWaitingText,
} from './helpers';
import type { ActionEntryLike, VerificationBatchItem, VerificationBatchJob } from './types';

const props = defineProps<{
  entries: ActionEntryLike[];
  aiReady: boolean;
  onOpenDevSettings: () => void;
  onPlanChange: (runnableCount: number) => void;
}>();

const concurrency = ref(2);
const replaceExisting = ref(false);
const running = ref(false);
const summaryText = ref('');
const jobItemByEntry = ref<Record<string, VerificationBatchItem>>({});

const concurrencySelectRef = ref<HTMLSelectElement | null>(null);
const replaceBoxRef = ref<HTMLInputElement | null>(null);

const reverifiableEntries = computed(() => (
  props.entries.filter((entry) => isEntryCompleteForVerification(entry) && entryInspectionCount(entry) > 0)
));
const reverifiableCount = computed(() => reverifiableEntries.value.length);
const reverifiableFlaggedCount = computed(() => (
  reverifiableEntries.value.filter(isEntryInspectionFlagged).length
));

const runnableEntries = computed(() => (
  props.entries.filter((entry) => !verificationPlanNote(entry, replaceExisting.value))
));
const runnableCount = computed(() => runnableEntries.value.length);

watch(runnableCount, (count) => {
  props.onPlanChange(count);
}, { immediate: true });

const rows = computed(() => props.entries.map((entry) => {
  const item = jobItemByEntry.value[entry.id];
  if (item) {
    const label = verificationBatchStateLabel(item.state);
    const detail = item.state === 'verifying'
      ? `${verificationBatchAutoLabel(item.auto_state || '')}${item.attempts ? ` · 第 ${item.attempts} 次` : ''}`
      : (item.message || label);
    return {
      entry,
      muted: item.state === 'skipped',
      done: item.state === 'done',
      failed: item.state === 'failed',
      stateText: detail,
      stateTitle: item.state === 'failed' ? detail : '',
    };
  }
  const note = verificationPlanNote(entry, replaceExisting.value);
  return {
    entry,
    muted: !!note,
    done: false,
    failed: false,
    stateText: note || verificationWaitingText(entry),
    stateTitle: '',
  };
}));

function getSelectedEntryIds(): string[] {
  const replace = getReplaceExisting();
  return props.entries
    .filter((entry) => !verificationPlanNote(entry, replace))
    .map((entry) => entry.id);
}

function getConcurrency(): number {
  return Number(concurrencySelectRef.value?.value ?? concurrency.value) || 2;
}

function getReplaceExisting(): boolean {
  return !!(replaceBoxRef.value?.checked ?? replaceExisting.value);
}

function getRunnableCount(): number {
  return getSelectedEntryIds().length;
}

function setRunning(nextRunning: boolean): void {
  running.value = nextRunning;
}

function applyJobProgress(job: VerificationBatchJob, skippedHere: number): void {
  const nextMap: Record<string, VerificationBatchItem> = { ...jobItemByEntry.value };
  for (const item of job.items || []) {
    nextMap[item.entry_id] = item;
  }
  jobItemByEntry.value = nextMap;
  summaryText.value = formatVerificationBatchSummary(job, skippedHere);
}

function setSummary(text: string): void {
  summaryText.value = text;
}

defineExpose({
  getSelectedEntryIds,
  getConcurrency,
  getReplaceExisting,
  getRunnableCount,
  setRunning,
  applyJobProgress,
  setSummary,
});
</script>

<template>
  <div class="hint">
    <template v-if="aiReady">
      AI 自动识别验证码，每条最多 10 次；验证码图片会上传到 AI 服务商，按量计费。
    </template>
    <template v-else>
      尚未保存 AI 识别 Key，请先在「设置 → 开发者选项 → 付款截图 AI 识别」填写。
      <button type="button" class="link-btn" data-open-dev-settings @click="onOpenDevSettings()">
        打开设置
      </button>
    </template>
  </div>

  <div class="verification-batch-head">
    <label>
      同时查验
      <select
        ref="concurrencySelectRef"
        v-model.number="concurrency"
        data-batch-concurrency
        :disabled="running"
      >
        <option :value="1">1 个窗口</option>
        <option :value="2">2 个窗口</option>
        <option :value="3">3 个窗口</option>
        <option :value="4">4 个窗口</option>
      </select>
    </label>
    <span data-batch-count>共 {{ entries.length }} 条，可立即查验 {{ runnableCount }} 条</span>
  </div>

  <label v-if="reverifiableCount" class="verification-batch-replace">
    <input
      ref="replaceBoxRef"
      v-model="replaceExisting"
      type="checkbox"
      data-batch-replace
      :disabled="running"
    />
    <span>
      已有查验单的 {{ reverifiableCount }} 条也重新查验{{ reverifiableFlaggedCount ? `（${reverifiableFlaggedCount} 条的查验单有提醒）` : '' }}，成功后替换原查验单
    </span>
    <small>同日重验会增加查验次数并记入「识别提醒」，且需再付验证码费用；未成功条目保留原查验单。</small>
  </label>

  <div class="verification-batch-list" data-batch-list>
    <div
      v-for="row in rows"
      :key="row.entry.id"
      class="verification-batch-row"
      :class="{ muted: row.muted, done: row.done, failed: row.failed }"
      :data-batch-row="row.entry.id"
    >
      <span class="verification-batch-name">{{ row.entry.invoice_no || row.entry.seller || '未识别销售方' }}</span>
      <span class="verification-batch-amount">{{ row.entry.total ? fmtMoney(row.entry.total) : '' }}</span>
      <span class="verification-batch-state" :title="row.stateTitle">{{ row.stateText }}</span>
    </div>
  </div>

  <div
    class="verification-batch-summary"
    :class="{ hidden: !summaryText }"
    data-batch-summary
  >
    {{ summaryText }}
  </div>
</template>
