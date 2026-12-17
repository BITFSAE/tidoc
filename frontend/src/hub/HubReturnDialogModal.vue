<script setup lang="ts">
import { ref } from 'vue';
import type { TidocEntry } from './types';

const props = defineProps<{
  entry: TidocEntry;
  openCheckTexts: string[];
  dialogState: { busy: boolean; statusMsg: string };
  onResetSubmission: () => void;
}>();

const note = ref<string>(props.entry.hub?.review_note || '');
const pushLocal = ref<boolean>(true);
const noteRef = ref<HTMLTextAreaElement | null>(null);

function handleFillHints(): void {
  const hintText = props.openCheckTexts.join('；');
  note.value = note.value.trim() ? `${note.value.trim()}\n${hintText}` : hintText;
  props.onResetSubmission();
  noteRef.value?.focus();
}

function handleNoteInput(): void {
  props.onResetSubmission();
}

function handlePushChange(): void {
  props.onResetSubmission();
}

function getValues(): { reviewNote: string; pushLocal: boolean } {
  return {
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
    <div class="form-row">
      <div class="hub-review-label-row">
        <label for="hubReturnNote">退回原因（必填）</label>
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
        id="hubReturnNote"
        ref="noteRef"
        v-model="note"
        rows="3"
        placeholder="例如：付款截图为订单页，请更换为微信/支付宝支付账单截图"
        :disabled="dialogState.busy"
        @input="handleNoteInput"
      />
    </div>
    <label class="hub-inline-check" style="margin-top:8px">
      <input
        id="hubReturnPushLocal"
        v-model="pushLocal"
        type="checkbox"
        :disabled="dialogState.busy"
        @change="handlePushChange"
      />
      同时将本机修改与补充材料推回共享区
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
