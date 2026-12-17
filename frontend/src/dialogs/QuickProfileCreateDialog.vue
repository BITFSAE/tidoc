<script setup lang="ts">
import { computed, ref } from 'vue';
import { AdapterUI } from '../adapter-ui';

const nameInput = ref('');
const nameElRef = ref<HTMLInputElement | null>(null);
const formGridRef = ref<HTMLElement | null>(null);
const reviewerControlHtml = computed(() => AdapterUI.reviewerControl('quickProfileReviewer'));

function getValues(): { name: string; reviewer: string } {
  const name = (nameElRef.value?.value ?? nameInput.value).trim();
  const reviewerEl = formGridRef.value?.querySelector<HTMLInputElement | HTMLSelectElement>('#quickProfileReviewer');
  const reviewer = (reviewerEl?.value || '').trim();
  return { name, reviewer };
}

function focusName(): void {
  nameElRef.value?.focus();
}

defineExpose({ getValues, focusName });
</script>

<template>
  <div ref="formGridRef" class="form-grid">
    <div class="form-row">
      <label for="quickProfileName">姓名 *</label>
      <input id="quickProfileName" ref="nameElRef" v-model="nameInput" autocomplete="off" />
    </div>
    <div style="display: contents" v-html="reviewerControlHtml" />
  </div>
</template>
