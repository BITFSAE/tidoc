<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { isAdmin as isHubAdmin } from './state';
import {
  BATCH_REVIEW_ACTION_META,
  type BatchReviewAction,
  type BatchReviewDialogState,
  type BatchReviewPlan,
} from './types';

const props = defineProps<{
  totalSelected: number;
  hiddenCount: number;
  initialAction: BatchReviewAction;
  dialogState: BatchReviewDialogState;
  summarizeAction: (act: BatchReviewAction) => BatchReviewPlan;
  onActionChanged: (act: BatchReviewAction, plan: BatchReviewPlan) => void;
}>();

const action = ref<BatchReviewAction>(props.initialAction);
const returnNote = ref('');
const noteRef = ref<HTMLTextAreaElement | null>(null);

const isAdmin = computed(() => isHubAdmin());
const meta = computed(() => BATCH_REVIEW_ACTION_META[action.value]);
const plan = computed(() => props.summarizeAction(action.value));
const hiddenPart = computed(() => (props.hiddenCount ? `（含当前筛选外 ${props.hiddenCount} 条）` : ''));
const controlsDisabled = computed(() => props.dialogState.modeLocked || (!props.dialogState.started && !isAdmin.value));

watch(isAdmin, () => {
  if (!props.dialogState.started) {
    props.onActionChanged(action.value, plan.value);
  }
});

function handleActionChange(): void {
  if (props.dialogState.started) return;
  props.dialogState.statusText = '';
  props.dialogState.resultView = null;
  props.onActionChanged(action.value, plan.value);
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
          :disabled="controlsDisabled"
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
          :disabled="controlsDisabled"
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
          :disabled="controlsDisabled"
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
        :disabled="controlsDisabled"
      />
    </div>

    <div id="hubBatchApproveStatus" class="hub-batch-approve-status" role="status">
      {{ !dialogState.started && !isAdmin ? '当前账号权限已变更，仅管理员可执行批量审核。' : dialogState.statusText }}
    </div>

    <div id="hubBatchApproveResult">
      <div v-if="dialogState.resultView" class="diagnostic-section is-warning hub-push-result">
        <b role="status">{{ dialogState.resultView.stopped ? '已停止。' : '' }}{{ dialogState.resultView.summary }}。</b>
        <ul v-if="dialogState.resultView.issues.length" class="diagnostic-list">
          <li v-for="issue in dialogState.resultView.issues" :key="issue.id">
            <b>{{ issue.label }} · {{ issue.tag }}</b>
            <div>{{ issue.detail }}</div>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>
