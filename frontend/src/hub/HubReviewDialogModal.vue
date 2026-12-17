<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue';
import { enhanceSelectsIn } from './state';
import type { TidocEntry } from './types';

const props = defineProps<{
  entry: TidocEntry;
  initialSelectedState: 'needs_fix' | 'submitted' | 'locked';
  openCheckTexts: string[];
  dialogState: { busy: boolean; statusMsg: string };
  onResetSubmission: () => void;
}>();

const rootRef = ref<HTMLElement | null>(null);
const reviewState = ref<'needs_fix' | 'submitted' | 'locked'>(props.initialSelectedState);
const note = ref<string>(props.entry.hub?.review_note || '');
const pushLocal = ref<boolean>(true);
const noteRef = ref<HTMLTextAreaElement | null>(null);

function handleFillHints(): void {
  const hintText = props.openCheckTexts.join('；');
  note.value = note.value.trim() ? `${note.value.trim()}\n${hintText}` : hintText;
  props.onResetSubmission();
  noteRef.value?.focus();
}

function getValues(): {
  reviewState: 'needs_fix' | 'submitted' | 'locked';
  reviewNote: string;
  pushLocal: boolean;
} {
  return {
    reviewState: reviewState.value,
    reviewNote: note.value.trim(),
    pushLocal: pushLocal.value,
  };
}

function focusNote(): void {
  noteRef.value?.focus();
}

onMounted(() => {
  void nextTick(() => enhanceSelectsIn(rootRef.value));
});

defineExpose({ getValues, focusNote });
</script>

<template>
  <div ref="rootRef" class="hub-review-dialog">
    <div class="form-row">
      <label for="hubReviewState">审核状态</label>
      <select
        id="hubReviewState"
        v-model="reviewState"
        :disabled="dialogState.busy"
        @change="onResetSubmission"
      >
        <option value="needs_fix">退回修改（队员拉取后可见提醒并重传）</option>
        <option value="submitted">待审核（保持或恢复待审核，允许队员修改）</option>
        <option value="locked">审核通过并锁定（通过后队员不可再改，管理员可恢复待审核）</option>
      </select>
    </div>
    <div class="form-row">
      <div class="hub-review-label-row">
        <label for="hubReviewNote">退回原因 / 审核说明</label>
        <button
          v-if="openCheckTexts.length"
          id="hubFillCheckHints"
          type="button"
          class="link-btn"
          :disabled="dialogState.busy"
          @click="handleFillHints"
        >
          填入本条识别提醒
        </button>
      </div>
      <textarea
        id="hubReviewNote"
        ref="noteRef"
        v-model="note"
        rows="3"
        placeholder="退回修改时必填原因；例如：付款截图为订单页，请更换为微信/支付宝支付账单截图"
        :disabled="dialogState.busy"
        @input="onResetSubmission"
      />
    </div>
    <label class="hub-inline-check" style="margin-top:8px">
      <input
        id="hubReviewPushLocal"
        v-model="pushLocal"
        type="checkbox"
        :disabled="dialogState.busy"
        @change="onResetSubmission"
      />
      同时将本机修改与补充材料（如查验单、识别结论）推回共享区
    </label>
    <p
      id="hubReviewStatusMsg"
      class="hub-review-status-msg"
      :class="{ hidden: !dialogState.statusMsg }"
      role="status"
    >
      {{ dialogState.statusMsg }}
    </p>
  </div>
</template>
