<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ApiError } from '../api';
import HtmlFragment from '../entries/HtmlFragment';
import { uiIcon } from '../workspace/common';
import { REIMB_HISTORY_STAGE_LABELS } from '../workspace/entries';
import type {
  BatchReimbDialogState,
  BatchReimbFormValues,
  BatchReimbursementHistoryItem,
  BatchReimbursementHistoryResponse,
} from './types';

const props = defineProps<{
  state: BatchReimbDialogState;
  loadHistory: () => Promise<BatchReimbursementHistoryResponse>;
}>();

const dateValue = ref(
  !props.state.isReimbursed && props.state.canMark
    ? (props.state.curDate || props.state.defaultDate)
    : props.state.curDate,
);
const noteValue = ref(
  props.state.isReimbursed && props.state.canManage && !props.state.isArchived
    ? props.state.curNote
    : '',
);
const alsoArchiveValue = ref(false);
const historyDetailsRef = ref<HTMLDetailsElement | null>(null);

const historyLoaded = ref(false);
const historyLoading = ref(false);
const historyError = ref('');
const historyNeedsUpgrade = ref(false);
const historyRows = ref<BatchReimbursementHistoryItem[]>([]);

const checkCircleIconHtml = uiIcon('checkCircle', 12);
const stageLabels = computed(() => REIMB_HISTORY_STAGE_LABELS as Record<string, string>);
const showEditFields = computed(() => (
  (!props.state.isReimbursed && props.state.canMark)
  || (props.state.isReimbursed && props.state.canManage && !props.state.isArchived)
));

function fromStageLabel(item: BatchReimbursementHistoryItem): string {
  return item.from_stage ? (stageLabels.value[item.from_stage] || item.from_stage) : '初始';
}

function toStageLabel(item: BatchReimbursementHistoryItem): string {
  const stage = item.to_stage || '';
  return stageLabels.value[stage] || stage;
}

function formatHistoryTime(changedAt?: string): string {
  return String(changedAt || '').replace('T', ' ').replace('Z', '').slice(0, 16);
}

async function handleHistoryToggle(): Promise<void> {
  if (!historyDetailsRef.value?.open || historyLoaded.value || historyLoading.value) return;
  historyLoading.value = true;
  historyError.value = '';
  try {
    const res = await props.loadHistory();
    historyLoaded.value = true;
    historyNeedsUpgrade.value = !!res?.needs_upgrade;
    historyRows.value = res?.history || [];
  } catch (err) {
    historyError.value = (err as ApiError).message || String(err);
  } finally {
    historyLoading.value = false;
  }
}

function getFormValues(): BatchReimbFormValues {
  return {
    date: dateValue.value.trim(),
    note: noteValue.value.trim(),
    alsoArchive: alsoArchiveValue.value,
  };
}

defineExpose({ getFormValues });
</script>

<template>
  <div class="reimb-dialog">
    <p v-if="!state.isReimbursed && state.canMark" class="reimb-inline-note">
      将「<b>{{ state.batch.name }}</b>」整批标为已报销后，批次将锁定（不可移动、删除或改金额，仍可改备注和标签，查看/导出/打印不受影响）。
    </p>
    <p v-if="state.syncError" class="reimb-inline-note is-warn">
      最近一次同步未成功，当前显示最后已知状态（未收到新更新）。
    </p>
    <p v-if="!state.isReimbursed && state.canMark && state.precheckWarnText" class="reimb-inline-note is-warn">
      {{ state.precheckWarnText }}
    </p>

    <div v-if="!state.isReimbursed && !state.canMark" class="reimb-readonly-summary">
      <div class="reimb-readonly-head">
        <span class="batch-stage-pill is-organizing"><span>整理中</span></span>
      </div>
      <p class="reimb-inline-note">{{ state.statusReason }}</p>
    </div>

    <div v-if="state.isReimbursed" class="reimb-readonly-summary">
      <div class="reimb-readonly-head">
        <span class="batch-stage-pill is-reimbursed">
          <HtmlFragment v-if="checkCircleIconHtml" :html="checkCircleIconHtml" />
          <span>已报销</span>
        </span>
        <span v-if="state.curDate" class="reimb-meta-text">日期 {{ state.curDate }}</span>
        <span v-if="state.batch.reimbursement_updated_by" class="reimb-meta-text">操作人 {{ state.batch.reimbursement_updated_by }}</span>
      </div>
      <p v-if="state.curNote" class="reimb-readonly-note">备注：{{ state.curNote }}</p>
      <p v-if="!state.canManage" class="reimb-inline-note">{{ state.statusReason }}</p>
    </div>

    <div v-if="showEditFields" class="form-grid compact">
      <div class="form-row">
        <label for="reimbDate">报销日期（可选）</label>
        <input id="reimbDate" v-model="dateValue" type="date" />
      </div>
      <div class="form-row">
        <label for="reimbNote">报销备注（可选）</label>
        <input
          id="reimbNote"
          v-model="noteValue"
          :placeholder="state.isReimbursed ? '如：财务单号、到账说明或撤回原因' : '如：财务单号、到账说明'"
        />
      </div>
    </div>

    <label v-if="!state.isReimbursed && state.canMark" class="hub-inline-check">
      <input
        id="reimbAlsoArchive"
        v-model="alsoArchiveValue"
        type="checkbox"
        @click="alsoArchiveValue = ($event.target as HTMLInputElement).checked"
      />
      {{ state.alsoArchiveLabel }}
    </label>

    <template v-if="state.isReimbursed && state.canManage && state.isArchived">
      <p class="reimb-inline-note">撤回已报销后将自动恢复到「在办」。</p>
      <div class="form-row">
        <label for="reimbNote">撤回原因（可选）</label>
        <input id="reimbNote" v-model="noteValue" placeholder="如：误标、需补充材料" />
      </div>
    </template>

    <details
      id="reimbHistoryDetails"
      ref="historyDetailsRef"
      class="detail-section minor-section"
      @toggle="handleHistoryToggle"
    >
      <summary>变更记录</summary>
      <div id="reimbHistoryBox" class="reimb-history-box">
        <span v-if="historyLoading" class="reimb-meta-text">正在读取变更记录…</span>
        <span v-else-if="historyError" class="reimb-meta-text">读取失败：{{ historyError }}</span>
        <span v-else-if="!historyLoaded" class="reimb-meta-text">展开后读取变更记录…</span>
        <span v-else-if="!historyRows.length" class="reimb-meta-text">
          {{ historyNeedsUpgrade ? '服务端较旧，暂无共享变更记录。' : '暂无报销状态变更记录。' }}
        </span>
        <template v-else>
          <p v-if="historyNeedsUpgrade" class="reimb-inline-note">服务端版本较旧，仅显示本机保存的记录。</p>
          <div class="reimb-history-list">
            <div v-for="(item, idx) in historyRows" :key="idx" class="reimb-history-row">
              <div class="reimb-history-main">
                <b>{{ fromStageLabel(item) }} → {{ toStageLabel(item) }}</b>
                <span v-if="item.stage_date"> · 日期 {{ item.stage_date }}</span>
                <span v-if="item.note"> · {{ item.note }}</span>
              </div>
              <div class="reimb-history-meta">{{ item.actor_name || '本机' }} · {{ formatHistoryTime(item.changed_at) }}</div>
            </div>
          </div>
        </template>
      </div>
    </details>
  </div>
</template>
