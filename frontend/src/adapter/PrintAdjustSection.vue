<script setup lang="ts">
import SelectField from '../select/SelectField.vue';
import type { SelectOptionItem } from '../select/types';
import type { OutputRowModel } from './ExportOutputItem.vue';
import { outputDescription, PDF_PAGE_LAYOUT_OPTS } from './logic';
import {
  altChoiceLabel,
  isAdjustGroupHidden,
  isAdjustRowHidden,
  rowHasExtras,
  rowIncludesInspection,
  rowModeLabel,
  type AdjustFormState,
  type AdjustRowState,
} from './printModel';

defineProps<{
  outputRows: OutputRowModel[];
  adjustForms: AdjustFormState[];
  selectedRows: OutputRowModel[];
  hasAnyAdjustVisible: boolean;
  hasAnyExtraContent: boolean;
  supportsSkipTails: boolean;
}>();

const emit = defineEmits<{
  modeChange: [row: OutputRowModel, nextIndex: number];
  adjustChange: [];
}>();

const pageLayoutOptions: SelectOptionItem[] = PDF_PAGE_LAYOUT_OPTS.map(([value, label]) => ({
  value,
  label,
}));

function altOptions(row: OutputRowModel): SelectOptionItem[] {
  return row.alternatives.map((choice, idx) => ({
    value: String(idx),
    label: altChoiceLabel(choice),
  }));
}

function adjustRowOptions(row: AdjustRowState): SelectOptionItem[] {
  return [
    { value: '', label: row.defaultDisplay },
    ...row.options.map((opt) => ({ value: opt.value, label: opt.label })),
  ];
}

function onPageLayoutChange(row: OutputRowModel): void {
  row.pageLayoutCustomized = true;
  emit('adjustChange');
}
</script>

<template>
  <details
    v-if="hasAnyExtraContent"
    class="settings-block export-more"
    :hidden="!hasAnyAdjustVisible"
  >
    <summary title="材料范围、整理方式与排版">扩展选项</summary>

    <div
      v-for="row in outputRows.filter(rowHasExtras)"
      :key="`extra-${row.uid}`"
      class="export-output-settings export-adjust-grid"
      :hidden="!row.checked"
    >
      <div class="settings-block-title">{{ row.label }}</div>
      <label
        v-if="row.alternatives.length"
        class="settings-row export-output-mode"
        :title="outputDescription(row.output, row.definition)"
      >
        <span class="settings-row-copy"><b>{{ rowModeLabel(row) }}</b></span>
        <span class="settings-row-control">
          <SelectField
            :model-value="String(row.selectedAltIndex)"
            :options="altOptions(row)"
            :aria-label="`${row.label}的生成方式`"
            block
            @change="emit('modeChange', row, Number($event))"
          />
        </span>
      </label>

      <label
        v-if="row.showPageLayout"
        class="settings-row export-output-mode"
        :hidden="!row.checked"
      >
        <span class="settings-row-copy"><b>PDF 页面拼版</b></span>
        <span class="settings-row-control">
          <SelectField
            v-model="row.pageLayoutValue"
            :options="pageLayoutOptions"
            :aria-label="`${row.label}的页面拼版`"
            block
            @change="onPageLayoutChange(row)"
          />
        </span>
      </label>

      <div
        v-if="row.showSkipTailsRow"
        class="export-pdf-options"
        :hidden="!row.checked || !rowIncludesInspection(row)"
      >
        <label
          :class="['settings-row', 'export-output', { 'is-disabled': !supportsSkipTails }]"
          title="只剔除查验单的空白尾页，至少保留第一页；原始材料保留。可取消勾选以保留全部页面。"
        >
          <input
            v-model="row.skipTailsChecked"
            type="checkbox"
            data-skip-blank-inspection-tails
            :aria-labelledby="`skip-tails-label-${row.uid}`"
            :aria-describedby="`skip-tails-help-${row.uid}`"
            :disabled="!supportsSkipTails"
          />
          <span class="settings-row-copy">
            <b :id="`skip-tails-label-${row.uid}`">剔除查验单空白尾页</b>
            <span :id="`skip-tails-help-${row.uid}`" :class="{ 'sr-only': supportsSkipTails }">
              {{
                supportsSkipTails
                  ? '原始材料保留；打印前请核对生成的 PDF。'
                  : '需要更新打印导出组件后使用。'
              }}
            </span>
          </span>
        </label>
      </div>
    </div>

    <template v-for="(form, fIdx) in adjustForms" :key="`af-${fIdx}`">
      <div
        v-for="(group, gIdx) in form.groups"
        :key="`${group.binding}-${group.id}-${gIdx}`"
        class="export-adjust-grid"
        :hidden="isAdjustGroupHidden(group, selectedRows)"
      >
        <div v-if="group.headerTitle" class="settings-block-title">{{ group.headerTitle }}</div>
        <div
          v-for="row in group.rows"
          :key="row.key"
          class="settings-row"
          :data-adjust-key="row.key"
          :title="row.help"
          :hidden="isAdjustRowHidden(group, row.key, selectedRows)"
        >
          <div class="settings-row-copy"><b>{{ row.label }}</b></div>
          <div class="settings-row-control">
            <SelectField
              v-model="row.selectedValue"
              :options="adjustRowOptions(row)"
              :aria-label="row.label"
              block
              @change="emit('adjustChange')"
            />
          </div>
        </div>
      </div>
    </template>
  </details>
</template>
