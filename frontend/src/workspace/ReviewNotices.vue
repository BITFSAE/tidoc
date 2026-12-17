<script setup lang="ts">
import { computed, ref } from 'vue';
import { Api } from '../api';
import { entryState, filterState } from './state';
import { CHECK_CATEGORIES, toast } from './common';
import { isEntryReimbursed, setQuickView } from './entries';
import { batchReparse } from './ocr';

const categories = computed(() => {
  const counts = filterState.checkCategoryCounts;
  if (!counts) return [];
  // 核对最后一条后保留已选类别，避免自动跳回全部。
  return [['', '全部'], ...CHECK_CATEGORIES, ['reviewed', '已核对']]
    .filter(([id]) => !id || counts[id] || filterState.checkCategory === id)
    .map(([id, label]) => ({ id, label, count: counts[id] || 0 }));
});

const outdated = computed(() => {
  const notice = entryState.invoiceRecognitionNotice;
  if (!notice || notice.dismissed) return [];
  return entryState.entries
    .filter(entry => entry.invoice_recognition_outdated && !isEntryReimbursed(entry))
    .map(entry => entry.id);
});
const saving = ref(false);

async function dismiss() {
  const notice = entryState.invoiceRecognitionNotice;
  if (!notice || saving.value) return;
  saving.value = true;
  try {
    const saved = await Api.dismissInvoiceRecognitionNotice(notice.version);
    if (entryState.invoiceRecognitionNotice?.version === saved.version) {
      entryState.invoiceRecognitionNotice = saved;
    }
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), 'err');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div id="checkCategoryBar" class="check-category-bar" :class="{ hidden: !categories.length }" role="group" aria-label="提醒类别">
    <template v-for="item in categories" :key="item.id">
      <span v-if="item.id === 'reviewed'" class="check-category-divider" aria-hidden="true"></span>
      <button type="button" class="check-category-btn" :data-check-category="item.id"
        :class="{ reviewed: item.id === 'reviewed', active: filterState.checkCategory === item.id }"
        :aria-pressed="filterState.checkCategory === item.id" @click="setQuickView('warning', item.id)">
        {{ item.label }}<span>{{ item.count }}</span>
      </button>
    </template>
    <span v-if="categories.length" class="check-category-hint">点卡片上的提醒标记可逐条核对</span>
  </div>
  <div id="invoiceRecognitionNotice" class="recognition-notice" :class="{ hidden: !outdated.length }" role="status">
    <template v-if="outdated.length">
      <span id="invoiceRecognitionNoticeText">当前列表有 {{ outdated.length }} 张发票可在本机重新识别，不联网、不计费。</span>
      <button type="button" class="btn small ghost" id="invoiceRecognitionNoticeRun" @click="batchReparse(outdated, true)">重新识别发票</button>
      <button type="button" class="btn small ghost" id="invoiceRecognitionNoticeDismiss" :disabled="saving"
        title="本次识别方法不再提醒" @click="dismiss">关闭提醒</button>
    </template>
  </div>
</template>
