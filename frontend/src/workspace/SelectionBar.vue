<script setup lang="ts">
import { computed } from 'vue';
import { AdapterUI } from '../adapter-ui';
import { HubUI } from '../hub-ui';
import { entryState, filterState, selectionState } from './state';
import { MOD_KEY, toast } from './common';
import { selectionHasReimbursed } from './entries';
import { clearEntrySelection, toggleSelectAllVisible } from './selection';
import { addSelectionToBatch, tagSelectionFlow, changeSelectionProfile } from './batches';
import { openBatchVerification, batchReviewChecks } from './actions';
import { exportSummary, doExport, openPrintDialog } from './export';
import { openOcrDialog, batchDelete, batchReparse } from './ocr';
import { cloudRecognitionVisible, verificationAutoVisible } from './startup';

// 仅在列表变化时重建索引。选择变化只需遍历已选 ID。
const visibleIds = computed(() => new Set(entryState.entries.map(entry => entry.id)));
const selectedCount = computed(() => selectionState.selected.size);
const hiddenCount = computed(() => {
  let count = 0;
  for (const id of selectionState.selected) if (!visibleIds.value.has(id)) count++;
  return count;
});
const allSelected = computed(() => visibleIds.value.size > 0 &&
  selectedCount.value - hiddenCount.value === visibleIds.value.size);
const countLabel = computed(() => {
  if (!selectedCount.value) return '选择条目';
  const extra = hiddenCount.value ? `（筛选外 ${hiddenCount.value}）` : '';
  return `已选 ${selectedCount.value}${extra}`;
});
const selectLabel = computed(() => allSelected.value ? '取消选择当前列表' : '选择当前列表');
const selectHint = computed(() => `${selectLabel.value}（${allSelected.value ? 'Esc' : MOD_KEY + 'A'}）`);
const batchOcrVisible = computed(() => cloudRecognitionVisible());
const batchVerificationVisible = computed(() => verificationAutoVisible());
const batchReviewVisible = computed(() => (
  typeof HubUI !== 'undefined'
  && typeof HubUI.batchReviewAvailable === 'function'
  && HubUI.batchReviewAvailable()
));

function fillSelection() {
  const ids = [...selectionState.selected];
  if (selectionHasReimbursed(ids)) {
    toast('所选条目包含已报销条目，不可批量填写报账信息', 'err');
    return;
  }
  AdapterUI.batchFill(ids);
}
</script>

<template>
  <div class="selection-bar" :class="{ empty: !selectedCount }" id="selectionBar" aria-label="批量操作">
    <span id="selCount" :data-tooltip="selectedCount ? 'Shift + 点击卡片可连续选择，Esc 取消选择' : '点击卡片选择，Shift + 点击连续选择'">{{ countLabel }}</span>
    <button class="selection-select-all" id="selectAllBtn" @click="toggleSelectAllVisible()" :disabled="!visibleIds.size" :data-tooltip="selectHint" :aria-label="selectLabel">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="3"/><path d="m9 12 2 2 4-4"/></svg><span>{{ allSelected ? '取消全选' : '全选' }}</span>
    </button>
    <button :disabled="!selectedCount" class="selection-clear" :class="{ hidden: !selectedCount || (allSelected && !hiddenCount) }" id="clearSelBtn" @click="clearEntrySelection()" title="取消选择（Esc）" aria-label="取消选择">
      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
    </button>
    <span class="selection-divider"></span>
    <button :disabled="!selectedCount" class="btn small ghost" id="addToBatchBtn" @click="addSelectionToBatch()" title="调整所选条目的批次归属">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg><span>批次</span>
    </button>
    <button :disabled="!selectedCount" class="btn small ghost" id="tagBtn" @click="tagSelectionFlow()" @contextmenu.prevent="fillSelection" title="添加或移除标签（T）；右键可批量填写报账信息">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r="1" fill="currentColor"/></svg><span>标签</span>
    </button>
    <button :disabled="!selectedCount" class="btn small ghost" id="changeProfileBtn" @click="changeSelectionProfile()" title="批量修改所选条目的报账人">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" x2="19" y1="8" y2="14"/><line x1="22" x2="16" y1="11" y2="11"/></svg><span>报账人</span>
    </button>
    <button :disabled="!selectedCount" class="btn small ghost" :class="{ hidden: filterState.quickView !== 'warning' || filterState.checkCategory === 'reviewed' }" id="batchReviewBtn" @click="batchReviewChecks()" title="把所选条目的识别提醒全部标为已核对；核对过的可在「已核对」里撤销">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg><span>标为已核对</span>
    </button>
    <button :disabled="!selectedCount" class="btn small ghost" id="batchReparseBtn" @click="batchReparse()" title="在本机按当前规则重新识别所选条目的发票，不联网、不计费">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg><span>重新识别</span>
    </button>
    <button :disabled="!selectedCount" class="btn small ghost" :class="{ hidden: !batchOcrVisible }" id="batchOcrBtn" @click="openOcrDialog([...selectionState.selected])" title="用阿里云 OCR 识别发票，或用 AI 识别付款截图金额；按量计费">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg><span>云识别</span>
    </button>
    <button :disabled="!selectedCount" class="btn small ghost" :class="{ hidden: !batchVerificationVisible }" id="batchVerificationBtn" @click="openBatchVerification([...selectionState.selected])" title="AI 识别验证码并批量在线查验（按量计费）">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/><path d="m8.5 11 1.7 1.7 3.3-3.4"/></svg><span>查验</span>
    </button>
    <span class="selection-divider"></span>
    <button :disabled="!selectedCount" class="btn small ghost" id="batchSummaryBtn" @click="exportSummary([...selectionState.selected])">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="8" x2="21" y1="6" y2="6"/><line x1="8" x2="21" y1="12" y2="12"/><line x1="8" x2="21" y1="18" y2="18"/><line x1="3" x2="3.01" y1="6" y2="6"/><line x1="3" x2="3.01" y1="12" y2="12"/><line x1="3" x2="3.01" y1="18" y2="18"/></svg><span>汇总</span>
    </button>
    <button :disabled="!selectedCount" class="btn small ghost" id="batchExportBtn" @click="doExport([...selectionState.selected])">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg><span>导出</span>
    </button>
    <button :disabled="!selectedCount" class="btn small ghost" :class="{ hidden: !batchReviewVisible }" id="batchHubReviewBtn" @click="HubUI.openBatchReviewDialog([...selectionState.selected])" title="批量审核所选共享条目：通过并锁定、退回修改或恢复待审核（仅管理员）">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/></svg><span>批量审核</span>
    </button>
    <button :disabled="!selectedCount" class="btn small ghost" id="batchPrintBtn" @click="openPrintDialog([...selectionState.selected])">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6"/><rect x="6" y="14" width="12" height="8" rx="1"/></svg><span>打印</span>
    </button>
    <span class="selection-divider"></span>
    <button :disabled="!selectedCount" class="btn small danger selection-delete" id="batchDeleteBtn" @click="batchDelete()">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2"/></svg><span>删除</span>
    </button>
  </div>
</template>
