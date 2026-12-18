<script setup lang="ts">
import { ref } from 'vue';
import { fmtMoney } from '../app';
import BindleBatchList from './BindleBatchList.vue';
import BindleImportOptionsPanel from './BindleImportOptionsPanel.vue';
import type {
  BindleBatchFooterState,
  BindleBatchRecord,
  BindleImportPreviewOptions,
  BindleInspection,
  SchemeRecord,
} from './types';
import { useBindleBatchImport } from './useBindleBatchImport';

const props = defineProps<{
  initialPaths: string[];
  initialBatches: BindleBatchRecord[];
  initialTags: string[];
  initialScheme: string;
  schemes: SchemeRecord[];
  cleanupSet: Set<string>;
  onFooterUpdate: (state: BindleBatchFooterState) => void;
  onOpenPreview: (
    path: string,
    insp: BindleInspection,
    options: BindleImportPreviewOptions,
  ) => Promise<void>;
  onRequestCloseDialog: () => void;
}>();

const rootRef = ref<HTMLElement | null>(null);
const optionsPanelRef = ref<InstanceType<typeof BindleImportOptionsPanel> | null>(null);

const {
  batches,
  tags,
  selectedScheme,
  destMode,
  batchId,
  newBatchName,
  moveExisting,
  tag,
  isDragover,
  inspecting,
  hideDone,
  lastReport,
  rows,
  isBusy,
  selectableRows,
  selectedRows,
  doneCount,
  checkingCount,
  canToggleDone,
  batchTotals,
  selectionCountText,
  reportSummaryText,
  openRowPreview,
  retryRowCheck,
  removeRow,
  toggleRowCheck,
  toggleSelectAll,
  clearSelection,
  addFilesFromPicker,
  onDragOver,
  onDragLeave,
  onDrop,
  onNewBatchInput,
  onSchemeChange,
  addPaths,
  handleCloseClick,
  handleRunClick,
} = useBindleBatchImport(props, { rootRef, optionsPanelRef });

defineExpose({
  isBusy: () => isBusy.value,
  addPaths,
  handleCloseClick,
  handleRunClick,
});
</script>

<template>
  <div
    ref="rootRef"
    class="bindle-import bindle-batch"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <div class="bindle-import-bar">
      <strong id="bindleBatchHeadline">共 {{ rows.length }} 个绑定包</strong>
      <div class="bindle-import-meta" id="bindleBatchMeta">
        <span v-if="checkingCount > 0" class="bindle-batch-scanning">
          正在检查 {{ rows.length - checkingCount }} / {{ rows.length }}…
        </span>
        <template v-else>
          <span><b>{{ batchTotals.totalEntries }}</b> 条目</span>
          <span v-if="batchTotals.totalNew">
            <b>{{ batchTotals.totalNew }}</b> 新增
          </span>
          <span v-if="batchTotals.totalMerge">
            <b>{{ batchTotals.totalMerge }}</b> 待补充
          </span>
          <span v-if="batchTotals.hasAmount">
            合计 <b>{{ fmtMoney(batchTotals.totalAmount) }}</b>
          </span>
        </template>
      </div>
    </div>

    <div
      class="bindle-review"
      :class="{ hidden: !lastReport }"
      id="bindleBatchReport"
      role="status"
      aria-live="polite"
    >
      <template v-if="lastReport">
        <div class="bindle-review-head">
          <b>{{ lastReport.stopped ? '已停止批量导入' : '本轮导入完成' }}</b>
          <span>{{ reportSummaryText }}</span>
        </div>
        <p v-if="lastReport.intoArchived" class="bindle-review-warn">
          已导入到归档批次
        </p>
      </template>
    </div>

    <section class="bindle-import-section">
      <BindleImportOptionsPanel
        ref="optionsPanelRef"
        options-id="bindleBatchOptions"
        :schemes="schemes"
        :scheme-id="selectedScheme"
        :scheme-disabled="isBusy || inspecting"
        :batches="batches"
        :tags="tags"
        :dest-mode="destMode"
        :batch-id="batchId"
        :new-batch-name="newBatchName"
        :move-existing="moveExisting"
        :tag="tag"
        :disabled="isBusy"
        :show-move-existing="true"
        :show-archived-warn="true"
        none-hint-text="新增条目暂不进批次，已有条目保留原批次"
        batch-radio-name="bindleBatchDestMode"
        existing-seg-id="bindleBatchExistingSeg"
        new-batch-input-id="bindleBatchNewName"
        none-hint-id="bindleBatchNoneHint"
        move-row-id="bindleBatchMoveRow"
        move-checkbox-id="bindleBatchMoveExisting"
        move-title="只处理勾选包中的已有条目，包含无变化的条目"
        tag-input-id="bindleBatchTag"
        tag-datalist-id="bindleBatchTagOptions"
        @change-scheme="onSchemeChange"
        @update:dest-mode="destMode = $event"
        @update:batch-id="batchId = $event"
        @update:new-batch-name="newBatchName = $event"
        @update:move-existing="moveExisting = $event"
        @update:tag="tag = $event"
        @new-batch-input="onNewBatchInput"
      />
    </section>

    <BindleBatchList
      :rows="rows"
      :selectable-count="selectableRows.length"
      :selected-count="selectedRows.length"
      :done-count="doneCount"
      :can-toggle-done="canToggleDone"
      :hide-done="hideDone"
      :is-busy="isBusy"
      :inspecting="inspecting"
      :is-dragover="isDragover"
      :selection-count-text="selectionCountText"
      :dest-mode="destMode"
      :move-existing="moveExisting"
      :tag="tag"
      @toggle-select-all="toggleSelectAll"
      @toggle-row-check="toggleRowCheck"
      @add-files="addFilesFromPicker"
      @toggle-hide-done="hideDone = !hideDone"
      @clear-selection="clearSelection"
      @open-preview="openRowPreview"
      @retry-check="retryRowCheck"
      @remove-row="removeRow"
    />
  </div>
</template>
