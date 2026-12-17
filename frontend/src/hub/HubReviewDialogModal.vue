<script setup lang="ts">
import { computed, ref } from 'vue';
import SelectField from '../select/SelectField.vue';
import type { TidocEntry } from './types';

type SingleReviewState = 'needs_fix' | 'submitted' | 'locked';

const reviewStateOptions = [
  { value: 'needs_fix', label: '退回修改（队员拉取后可见提醒并重传）' },
  { value: 'submitted', label: '待审核（保持或恢复待审核，允许队员修改）' },
  { value: 'locked', label: '审核通过并锁定（通过后队员不可再改，管理员可恢复待审核）' },
];

const props = withDefaults(
  defineProps<{
    mode?: 'return' | 'review';
    entry: TidocEntry;
    initialSelectedState: SingleReviewState;
    openCheckTexts: string[];
    dialogState: { busy: boolean; statusMsg: string };
    onResetSubmission: () => void;
  }>(),
  {
    mode: 'review',
  },
);

const reviewState = ref<string>(props.initialSelectedState);
const note = ref<string>(props.entry.hub?.review_note || '');
const pushLocal = ref<boolean>(true);
const noteRef = ref<HTMLTextAreaElement | null>(null);

const isReturnMode = computed(() => props.mode === 'return');
const noteId = computed(() => (isReturnMode.value ? 'hubReturnNote' : 'hubReviewNote'));
const pushId = computed(() => (isReturnMode.value ? 'hubReturnPushLocal' : 'hubReviewPushLocal'));
const noteLabel = computed(() => (isReturnMode.value ? '退回原因（必填）' : '退回原因 / 审核说明'));
const notePlaceholder = computed(() =>
  isReturnMode.value
    ? '例如：付款截图为订单页，请更换为微信/支付宝支付账单截图'
    : '退回修改时必填原因；例如：付款截图为订单页，请更换为微信/支付宝支付账单截图',
);
const pushLabel = computed(() =>
  isReturnMode.value
    ? '同时将本机修改与补充材料推回共享区'
    : '同时将本机修改与补充材料（如查验单、识别结论）推回共享区',
);

function handleFillHints(): void {
  const hintText = props.openCheckTexts.join('；');
  note.value = note.value.trim() ? `${note.value.trim()}\n${hintText}` : hintText;
  props.onResetSubmission();
  noteRef.value?.focus();
}

function getValues(): {
  reviewState: SingleReviewState;
  reviewNote: string;
  pushLocal: boolean;
} {
  return {
    reviewState: (isReturnMode.value ? 'needs_fix' : reviewState.value) as SingleReviewState,
    reviewNote: note.value.trim(),
    pushLocal: pushLocal.value,
  };
}

function focusNote(): void {
  noteRef.value?.focus();
}

defineExpose({ getValues, focusNote });
</script>

<template>
  <div class="hub-review-dialog">
    <div v-if="!isReturnMode" class="form-row">
      <label for="hubReviewState">审核状态</label>
      <SelectField
        id="hubReviewState"
        v-model="reviewState"
        :options="reviewStateOptions"
        :disabled="dialogState.busy"
        aria-label="审核状态"
        block
        @change="onResetSubmission"
      />
    </div>
    <div class="form-row">
      <div class="hub-review-label-row">
        <label :for="noteId">{{ noteLabel }}</label>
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
        :id="noteId"
        ref="noteRef"
        v-model="note"
        :rows="3"
        :placeholder="notePlaceholder"
        :disabled="dialogState.busy"
        @input="onResetSubmission"
      />
    </div>
    <label class="hub-inline-check" style="margin-top:8px">
      <input
        :id="pushId"
        v-model="pushLocal"
        type="checkbox"
        :disabled="dialogState.busy"
        @change="onResetSubmission"
      />
      {{ pushLabel }}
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
