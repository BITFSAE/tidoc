<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ApiError, Batch } from '../api';
import { uiIcon } from '../workspace/common';
import { REIMB_HISTORY_STAGE_LABELS } from '../workspace/entries';
import type {
  BatchReimbFormValues,
  BatchReimbHistoryResponse,
  BatchReimbHistoryRow,
} from './types';

const props = defineProps<{
  batch: Batch;
  isReimbursed: boolean;
  isArchived: boolean;
  canManage: boolean;
  canMark: boolean;
  curDate: string;
  curNote: string;
  defaultDate: string;
  statusReason: string;
  syncError: boolean;
  precheckWarnText: string;
  alsoArchiveLabel: string;
  loadHistory: () => Promise<BatchReimbHistoryResponse>;
}>();

const dateValue = ref(!props.isReimbursed && props.canMark ? (props.curDate || props.defaultDate) : props.curDate);
const noteValue = ref(props.isReimbursed && props.canManage && !props.isArchived ? props.curNote : '');
const alsoArchiveValue = ref(false);

const dateInputRef = ref<HTMLInputElement | null>(null);
const noteInputRef = ref<HTMLInputElement | null>(null);
const alsoArchiveRef = ref<HTMLInputElement | null>(null);
const historyDetailsRef = ref<HTMLDetailsElement | null>(null);

const historyLoaded = ref(false);
const historyLoading = ref(false);
const historyError = ref('');
const historyNeedsUpgrade = ref(false);
const historyRows = ref<BatchReimbHistoryRow[]>([]);

const checkCircleIconHtml = uiIcon('checkCircle', 12);

const stageLabels = computed(() => REIMB_HISTORY_STAGE_LABELS as Record<string, string>);

function fromStageLabel(item: BatchReimbHistoryRow): string {
  return item.from_stage ? (stageLabels.value[item.from_stage] || item.from_stage) : '初始';
}

function toStageLabel(item: BatchReimbHistoryRow): string {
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
  } catch (e) {
    historyError.value = (e as ApiError).message || String(e);
  } finally {
    historyLoading.value = false;
  }
}

function getFormValues(): BatchReimbFormValues {
  return {
    date: (dateInputRef.value?.value ?? dateValue.value).trim(),
    note: (noteInputRef.value?.value ?? noteValue.value).trim(),
    alsoArchive: !!(alsoArchiveRef.value?.checked ?? alsoArchiveValue.value),
  };
}

defineExpose({ getFormValues });
</script>

<template>
  <template v-if="!isReimbursed">
    <template v-if="canMark">
      <p class="reimb-inline-note">
        将「<b>{{ batch.name }}</b>」整批标为已报销后，批次将锁定（不可移动、删除或改金额，仍可改备注和标签，查看/导出/打印不受影响）。
      </p>
      <p v-if="syncError" class="reimb-inline-note is-warn">
        最近一次同步未成功，当前显示最后已知状态（未收到新更新）。
      </p>
      <p v-if="precheckWarnText" class="reimb-inline-note is-warn">{{ precheckWarnText }}</p>
      <div class="form-grid compact">
        <div class="form-row">
          <label for="reimbDate">报销日期（可选）</label>
          <input id="reimbDate" ref="dateInputRef" v-model="dateValue" type="date" />
        </div>
        <div class="form-row">
          <label for="reimbNote">报销备注（可选）</label>
          <input id="reimbNote" ref="noteInputRef" v-model="noteValue" placeholder="如：财务单号、到账说明" />
        </div>
      </div>
      <label class="hub-inline-check">
        <input id="reimbAlsoArchive" ref="alsoArchiveRef" v-model="alsoArchiveValue" type="checkbox" />
        {{ alsoArchiveLabel }}
      </label>
    </template>
    <template v-else>
      <p v-if="syncError" class="reimb-inline-note is-warn">
        最近一次同步未成功，当前显示最后已知状态（未收到新更新）。
      </p>
      <div class="reimb-readonly-summary">
        <div class="reimb-readonly-head">
          <span class="batch-stage-pill is-organizing"><span>整理中</span></span>
        </div>
        <p class="reimb-inline-note">{{ statusReason }}</p>
      </div>
    </template>
  </template>
  <template v-else>
    <p v-if="syncError" class="reimb-inline-note is-warn">
      最近一次同步未成功，当前显示最后已知状态（未收到新更新）。
    </p>
    <div class="reimb-readonly-summary">
      <div class="reimb-readonly-head">
        <span class="batch-stage-pill is-reimbursed">
          <span v-if="checkCircleIconHtml" style="display: contents" v-html="checkCircleIconHtml" />
          <span>已报销</span>
        </span>
        <span v-if="curDate" class="reimb-meta-text">日期 {{ curDate }}</span>
        <span v-if="batch.reimbursement_updated_by" class="reimb-meta-text">操作人 {{ batch.reimbursement_updated_by }}</span>
      </div>
      <p v-if="curNote" class="reimb-readonly-note">备注：{{ curNote }}</p>
      <p v-if="!canManage" class="reimb-inline-note">{{ statusReason }}</p>
    </div>
    <div v-if="canManage && !isArchived" class="form-grid compact">
      <div class="form-row">
        <label for="reimbDate">报销日期（可选）</label>
        <input id="reimbDate" ref="dateInputRef" v-model="dateValue" type="date" />
      </div>
      <div class="form-row">
        <label for="reimbNote">报销备注（可选）</label>
        <input id="reimbNote" ref="noteInputRef" v-model="noteValue" placeholder="如：财务单号、到账说明或撤回原因" />
      </div>
    </div>
    <template v-if="canManage && isArchived">
      <p class="reimb-inline-note">撤回已报销后将自动恢复到「在办」。</p>
      <div class="form-row">
        <label for="reimbNote">撤回原因（可选）</label>
        <input id="reimbNote" ref="noteInputRef" v-model="noteValue" placeholder="如：误标、需补充材料" />
      </div>
    </template>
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
</template>
