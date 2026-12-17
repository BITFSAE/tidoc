<script setup lang="ts">
import { ref } from 'vue';
import ReviewerField from '../settings/ReviewerField.vue';

const nameInput = ref('');
const nameElRef = ref<HTMLInputElement | null>(null);
const reviewerInput = ref('');

function getValues(): { name: string; reviewer: string } {
  const name = (nameElRef.value?.value ?? nameInput.value).trim();
  const reviewer = reviewerInput.value.trim();
  return { name, reviewer };
}

function focusName(): void {
  nameElRef.value?.focus();
}

defineExpose({ getValues, focusName });
</script>

<template>
  <div class="form-grid">
    <div class="form-row">
      <label for="quickProfileName">姓名 *</label>
      <input id="quickProfileName" ref="nameElRef" v-model="nameInput" autocomplete="off" />
    </div>
    <ReviewerField id="quickProfileReviewer" v-model="reviewerInput" />
  </div>
</template>
