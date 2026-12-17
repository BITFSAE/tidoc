<script setup lang="ts">
import { computed, onUpdated, ref } from 'vue';
import type { Batch } from '../api';
import HtmlFragment from '../entries/HtmlFragment';
import { iconNote, uiIcon } from '../workspace/common';
import { isBatchReimbursed } from '../workspace/entries';
import {
  ARCHIVED_BATCH_ID,
  UNBATCHED_BATCH_ID,
  inArchivedShelf,
  inUnbatchedView,
} from '../workspace/filters';
import { batchState } from '../workspace/state';
import type { BatchFolderBarState, BatchMenuOptions } from './types';

const props = defineProps<{
  barState: BatchFolderBarState;
  onFocusBatch: (batchId: string) => void;
  onOpenMenu: (x: number, y: number, batch: Batch, options?: BatchMenuOptions) => void;
  onNewBatch: () => void;
  onStartDrag: (ev: PointerEvent, track: HTMLElement, chip: HTMLElement) => void;
  getHubIndicatorHtml: (batch: Batch) => string;
  onAfterUpdate: () => void;
}>();

const trackRef = ref<HTMLElement | null>(null);

const shelf = computed(() => {
  void props.barState.syncSeq;
  return inArchivedShelf();
});

const visibleBatches = computed(() => {
  void props.barState.syncSeq;
  const batches = (batchState.batches || []) as Batch[];
  return shelf.value
    ? batches.filter((b) => b.archived)
    : batches.filter((b) => !b.archived);
});

const showUnbatched = computed(() => (
  !shelf.value && (visibleBatches.value.length > 0 || inUnbatchedView())
));

const unbatchedActive = computed(() => {
  void props.barState.syncSeq;
  return inUnbatchedView();
});

const checkCircleIconHtml = uiIcon('checkCircle', 12);
const noteIconHtml = iconNote(11);
const moreIconHtml = uiIcon('moreHorizontal', 14);

function reimbTip(batch: Batch): string {
  if (!isBatchReimbursed(batch)) return '';
  return `已报销${batch.reimbursement_date ? ' · ' + batch.reimbursement_date : ''}${batch.reimbursement_note ? ' · ' + batch.reimbursement_note : ''}`;
}

function handleChipClick(ev: MouseEvent, batchId: string): void {
  if (ev.target instanceof Element && ev.target.closest('[data-folder-menu]')) return;
  props.onFocusBatch(batchId);
}

function handleMenuClick(ev: MouseEvent, batch: Batch): void {
  // 键盘触发的点击没有鼠标位置（detail 为 0），菜单贴在按钮下方。
  if (ev.detail === 0) {
    const btn = ev.currentTarget as HTMLElement | null;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    props.onOpenMenu(rect.left, rect.bottom + 4, batch, { keyboard: true });
    return;
  }
  props.onOpenMenu(ev.clientX, ev.clientY, batch);
}

function handleChipPointerDown(ev: PointerEvent): void {
  const track = trackRef.value;
  const chip = ev.currentTarget as HTMLElement | null;
  if (track && chip) {
    props.onStartDrag(ev, track, chip);
  }
}

function handleScopeKeydown(ev: KeyboardEvent): void {
  if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
  const scopeEl = ev.currentTarget as HTMLElement | null;
  if (!scopeEl) return;
  const tabs = [...scopeEl.querySelectorAll<HTMLButtonElement>('.batch-scope-btn')];
  const active = document.activeElement as HTMLButtonElement | null;
  const idx = active ? tabs.indexOf(active) : -1;
  if (idx < 0 || tabs.length < 2) return;
  ev.preventDefault();
  const next = tabs[(idx + (ev.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
  next.focus();
  next.click();
}

onUpdated(() => {
  props.onAfterUpdate();
});
</script>

<template>
  <div class="batch-scope" role="tablist" aria-label="报账批次视图" @keydown="handleScopeKeydown">
    <button
      type="button"
      class="batch-scope-btn"
      :class="{ active: !shelf }"
      data-folder=""
      role="tab"
      :aria-selected="!shelf ? 'true' : 'false'"
      title="查看在办条目"
      @click="onFocusBatch('')"
    >
      <span>在办</span>
    </button>
    <button
      type="button"
      class="batch-scope-btn"
      :class="{ active: shelf }"
      :data-folder="ARCHIVED_BATCH_ID"
      role="tab"
      :aria-selected="shelf ? 'true' : 'false'"
      title="批次可通过右侧 ⋯ 归档"
      @click="onFocusBatch(ARCHIVED_BATCH_ID)"
    >
      <span>已归档</span>
    </button>
  </div>
  <span class="batch-scope-divider" aria-hidden="true"></span>
  <div ref="trackRef" :key="barState.trackEpoch" class="batch-folder-track">
    <button
      v-if="showUnbatched"
      type="button"
      class="batch-folder unbatched"
      :class="{ active: unbatchedActive }"
      :data-folder="UNBATCHED_BATCH_ID"
      @click="onFocusBatch(UNBATCHED_BATCH_ID)"
    >
      <span>未进批次</span><small>{{ batchState.unbatchedCount }} 条</small>
    </button>
    <span
      v-for="batch in visibleBatches"
      :key="batch.id"
      class="batch-folder"
      :class="{
        archived: !!batch.archived,
        reimbursed: isBatchReimbursed(batch),
        active: batchState.batchFilter === batch.id,
      }"
      :data-folder="batch.id"
      @click="handleChipClick($event, batch.id)"
      @contextmenu.prevent.stop="onOpenMenu($event.clientX, $event.clientY, batch)"
      @pointerdown="handleChipPointerDown($event)"
    >
      <button type="button" class="folder-open">
        <span class="folder-title">
          <span :data-tooltip-overflow="batch.name">{{ batch.name }}</span>
          <HtmlFragment v-if="getHubIndicatorHtml(batch)" :html="getHubIndicatorHtml(batch)" />
          <span
            v-if="isBatchReimbursed(batch)"
            class="batch-reimb-mark"
            :title="reimbTip(batch)"
            :aria-label="reimbTip(batch)"
          >
            <HtmlFragment :html="checkCircleIconHtml" />
          </span>
        </span>
        <small v-if="!batch.archived">
          {{ batch.stats?.count || 0 }} 条<template v-if="batch.stats?.incomplete"> · <span class="miss">缺 {{ batch.stats.incomplete }}</span></template>
        </small>
      </button>
      <span
        v-if="batch.note"
        class="batch-folder-note"
        :data-tooltip="`批次备注：${batch.note}`"
      >
        <HtmlFragment :html="noteIconHtml" />
      </span>
      <button
        type="button"
        class="folder-menu"
        :data-folder-menu="batch.id"
        :title="batch.archived ? '恢复到在办' : '通过菜单归档批次'"
        aria-label="批次菜单"
        @click.stop="handleMenuClick($event, batch)"
      >
        <HtmlFragment v-if="moreIconHtml" :html="moreIconHtml" />
        <template v-else>⋯</template>
      </button>
    </span>
    <button
      v-if="!shelf"
      id="folderNewBatch"
      type="button"
      class="batch-folder new"
      @click="onNewBatch()"
    >
      新建批次
    </button>
  </div>
</template>
