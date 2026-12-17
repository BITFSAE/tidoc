<script setup lang="ts">
import { baseName, fmtMoney } from '../app';
import {
  batchRowDetailText,
  batchRowSummaryText,
  batchStateMeta,
  isSelectableBatchRow,
} from './helpers';
import type { BindleBatchDestMode, BindleBatchRow } from './types';

const props = defineProps<{
  rows: BindleBatchRow[];
  selectableCount: number;
  selectedCount: number;
  doneCount: number;
  canToggleDone: boolean;
  hideDone: boolean;
  isBusy: boolean;
  inspecting: boolean;
  isDragover: boolean;
  selectionCountText: string;
  destMode: BindleBatchDestMode;
  moveExisting: boolean;
  tag: string;
}>();

const emit = defineEmits<{
  toggleSelectAll: [checked: boolean];
  toggleRowCheck: [row: BindleBatchRow, checked: boolean];
  addFiles: [];
  toggleHideDone: [];
  clearSelection: [];
  openPreview: [row: BindleBatchRow];
  retryCheck: [row: BindleBatchRow];
  removeRow: [row: BindleBatchRow];
}>();

const closeIconHtml =
  (typeof window !== 'undefined' && window.TidocIcons?.icon('close', 13)) || '×';
</script>

<template>
  <section class="bindle-import-section bindle-batch-section">
    <div class="bindle-selection-bar">
      <label>
        <input
          type="checkbox"
          id="bindleBatchSelectAll"
          :disabled="isBusy || inspecting || !selectableCount"
          :checked="selectableCount > 0 && selectedCount === selectableCount"
          :indeterminate.prop="selectedCount > 0 && selectedCount < selectableCount"
          @change="emit('toggleSelectAll', ($event.target as HTMLInputElement).checked)"
        />
        全选
      </label>
      <span
        class="bindle-selection-count"
        id="bindleBatchSelectionCount"
        role="status"
      >
        {{ selectionCountText }}
      </span>
      <div class="bindle-entry-tools">
        <button
          type="button"
          class="link-btn"
          id="bindleBatchAdd"
          :disabled="isBusy"
          @click="emit('addFiles')"
        >
          添加绑定包…
        </button>
        <button
          type="button"
          class="link-btn"
          :class="{ hidden: !canToggleDone }"
          id="bindleBatchToggleDone"
          @click="emit('toggleHideDone')"
        >
          {{ hideDone ? `显示已导入（${doneCount}）` : `隐藏已导入（${doneCount}）` }}
        </button>
        <button
          type="button"
          class="link-btn"
          id="bindleBatchClear"
          :disabled="isBusy || inspecting || !selectedCount"
          @click="emit('clearSelection')"
        >
          清空选择
        </button>
      </div>
    </div>

    <div
      class="bindle-batch-list"
      :class="{ 'is-dragover': isDragover }"
      id="bindleBatchList"
    >
      <div class="bindle-batch-head">
        <span></span>
        <span>绑定包 / 内容</span>
        <span class="bindle-entry-amount">金额</span>
        <span>本机情况 / 状态</span>
        <span class="bindle-batch-head-act">操作</span>
      </div>

      <div class="bindle-batch-rows" id="bindleBatchRows">
        <div
          v-for="row in rows"
          :key="row.path"
          class="bindle-batch-row"
          :class="{
            'is-done': row.state === 'done',
            'is-review': row.state === 'review',
            'is-error': row.state === 'error' || row.state === 'failed',
            'is-working': row.state === 'importing',
            off: !row.checked && isSelectableBatchRow(row),
          }"
          :hidden="hideDone && row.state === 'done'"
        >
          <input
            type="checkbox"
            :aria-label="`选择绑定包 ${baseName(row.path)}`"
            :checked="Boolean(row.checked)"
            :disabled="!isSelectableBatchRow(row) || isBusy || inspecting"
            @change="emit('toggleRowCheck', row, ($event.target as HTMLInputElement).checked)"
          />

          <div class="bindle-batch-file">
            <div class="bindle-batch-title-line">
              <strong class="bindle-batch-name" :title="row.path">
                {{ row.displayName || baseName(row.path) }}
              </strong>
              <small class="bindle-batch-dir" :hidden="!row.displayDir">
                {{ row.displayDir || '' }}
              </small>
            </div>
            <small
              class="bindle-batch-meta"
              :data-tooltip-overflow="batchRowSummaryText(row)"
            >
              {{ batchRowSummaryText(row) }}
            </small>
          </div>

          <span class="bindle-entry-amount bindle-batch-amount">
            {{ row.summary?.hasAmount ? fmtMoney(row.summary.totalAmount) : '—' }}
          </span>

          <div class="bindle-batch-status">
            <span class="bindle-batch-badge" :class="batchStateMeta(row.state).cls">
              {{ batchStateMeta(row.state).label }}
            </span>
            <small
              class="bindle-batch-detail"
              :data-tooltip-overflow="batchRowDetailText(row, destMode, moveExisting, tag)"
            >
              {{ batchRowDetailText(row, destMode, moveExisting, tag) }}
            </small>
          </div>

          <div class="bindle-batch-actions">
            <button
              type="button"
              class="btn small ghost"
              :class="{ 'is-attention': row.state === 'review' }"
              :hidden="
                row.state === 'error' ||
                row.state === 'done' ||
                row.state === 'empty'
              "
              :disabled="
                isBusy || row.state === 'checking' || row.state === 'importing'
              "
              @click="emit('openPreview', row)"
            >
              单包预览
            </button>
            <button
              type="button"
              class="btn small ghost"
              :hidden="row.state !== 'error'"
              :disabled="isBusy || inspecting"
              @click="emit('retryCheck', row)"
            >
              重试检查
            </button>
            <button
              type="button"
              class="bindle-batch-remove"
              :hidden="
                isBusy || row.state === 'done' || row.state === 'importing'
              "
              :disabled="isBusy"
              :aria-label="`移出 ${baseName(row.path)}`"
              title="从列表移除"
              v-html="closeIconHtml"
              @click="emit('removeRow', row)"
            ></button>
          </div>
        </div>
      </div>

      <div
        class="bindle-empty"
        :class="{ hidden: rows.length > 0 }"
        id="bindleBatchEmpty"
      >
        暂无绑定包，可点击「添加绑定包…」或直接拖入 .tidoc 文件。
      </div>
    </div>
  </section>
</template>
