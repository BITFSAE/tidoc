<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  BATCH_REVIEW_ACTION_META,
  type BatchReviewAction,
  type TidocEntry,
} from './types';

export interface BatchReviewPlan {
  targets: TidocEntry[];
  skipParts: string[];
}

export interface BatchReviewIssueRow {
  id: string;
  label: string;
  tag: string;
  detail: string;
}

export interface BatchReviewResultView {
  stopped: boolean;
  summary: string;
  issues: BatchReviewIssueRow[];
}

const props = defineProps<{
  totalSelected: number;
  hiddenCount: number;
  initialAction: BatchReviewAction;
  summarizeAction: (act: BatchReviewAction) => BatchReviewPlan;
  onActionChanged: (act: BatchReviewAction, plan: BatchReviewPlan) => void;
}>();

const action = ref<BatchReviewAction>(props.initialAction);
const returnNote = ref('');
const started = ref(false);
const modeLocked = ref(false);
const statusText = ref('');
const resultView = ref<BatchReviewResultView | null>(null);
const noteRef = ref<HTMLTextAreaElement | null>(null);

const meta = computed(() => BATCH_REVIEW_ACTION_META[action.value]);
const plan = computed(() => props.summarizeAction(action.value));
const hiddenPart = computed(() => (props.hiddenCount ? `（含当前筛选外 ${props.hiddenCount} 条）` : ''));

function handleActionChange(): void {
  if (started.value) return;
  statusText.value = '';
  resultView.value = null;
  props.onActionChanged(action.value, plan.value);
}

function setStarted(val: boolean): void {
  started.value = val;
}

function setModeLocked(val: boolean): void {
  modeLocked.value = val;
}

function setStatusText(text: string): void {
  statusText.value = text;
}

function setResultView(view: BatchReviewResultView | null): void {
  resultView.value = view;
}

function getAction(): BatchReviewAction {
  return action.value;
}

function getReturnNote(): string {
  return returnNote.value.trim();
}

function focusNote(): void {
  noteRef.value?.focus();
}

defineExpose({
  setStarted,
  setModeLocked,
  setStatusText,
  setResultView,
  getAction,
  getReturnNote,
  focusNote,
});
</script>

<template>
  <div class="hub-review-dialog">
    <div class="hub-batch-review-modes" role="radiogroup" aria-label="批量审核动作">
      <label>
        <input
          v-model="action"
          type="radio"
          name="hubBatchReviewAction"
          value="locked"
          :disabled="modeLocked"
          @change="handleActionChange"
        />
        审核通过并锁定
      </label>
      <label>
        <input
          v-model="action"
          type="radio"
          name="hubBatchReviewAction"
          value="needs_fix"
          :disabled="modeLocked"
          @change="handleActionChange"
        />
        退回修改
      </label>
      <label>
        <input
          v-model="action"
          type="radio"
          name="hubBatchReviewAction"
          value="submitted"
          :disabled="modeLocked"
          @change="handleActionChange"
        />
        恢复待审核
      </label>
    </div>

    <div id="hubBatchApproveSummary" class="hub-batch-approve-summary">
      <div>
        已选 <b>{{ totalSelected }}</b> 条{{ hiddenPart }}，本次可{{ meta.verb }}
        <b>{{ plan.targets.length }}</b> 条
      </div>
      <div v-if="plan.skipParts.length" class="hub-batch-approve-skip">
        将跳过：{{ plan.skipParts.join('、') }}
      </div>
      <div class="hub-batch-approve-skip">{{ meta.hint }}</div>
    </div>

    <div id="hubBatchNoteRow" class="form-row" :class="{ hidden: action !== 'needs_fix' }">
      <label for="hubBatchReturnNote">统一退回原因（必填）</label>
      <textarea
        id="hubBatchReturnNote"
        ref="noteRef"
        v-model="returnNote"
        rows="2"
        placeholder="例如：请补全付款截图后再提交"
        :disabled="modeLocked"
      />
    </div>

    <div id="hubBatchApproveStatus" class="hub-batch-approve-status" role="status">
      {{ statusText }}
    </div>

    <div id="hubBatchApproveResult">
      <div v-if="resultView" class="diagnostic-section is-warning hub-push-result">
        <b role="status">{{ resultView.stopped ? '已停止。' : '' }}{{ resultView.summary }}。</b>
        <ul v-if="resultView.issues.length" class="diagnostic-list">
          <li v-for="issue in resultView.issues" :key="issue.id">
            <b>{{ issue.label }} · {{ issue.tag }}</b>
            <div>{{ issue.detail }}</div>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>
