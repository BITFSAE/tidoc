<script setup lang="ts">
import HtmlFragment from './HtmlFragment';
import type {
  EntryCardBatchBadge,
  EntryCardCheckBadge,
  EntryCardHandlers,
  EntryCardOwnerBadge,
} from './types';

defineProps<{
  showOwner: boolean;
  owner: EntryCardOwnerBadge | null;
  hasBatches: boolean;
  batchBadges: EntryCardBatchBadge[];
  hubBadge: ReturnType<typeof import('../hub/entries').cardBadge>;
  checkBadge: EntryCardCheckBadge | null;
  hasManualChanges: boolean;
  modifiedTooltip: string;
  pencilIconHtml: string;
  ocrPending: boolean;
  handlers: EntryCardHandlers;
}>();
</script>

<template>
  <button
    v-if="showOwner && owner"
    class="badge person badge-action"
    :data-card-owner="owner.id"
    :data-tooltip="owner.tooltip"
    tabindex="-1"
    @click.prevent.stop="handlers.onOwnerClick()"
  >{{ owner.name }}</button>
  <template v-if="hasBatches">
    <button
      v-for="batch in batchBadges"
      :key="batch.id"
      :class="[
        'badge',
        'batch',
        'badge-action',
        {
          archived: batch.archived,
          'is-shared': batch.shared,
          'is-reimbursed': batch.reimbursed,
        },
      ]"
      :data-card-batch="batch.id"
      :data-tooltip="batch.tooltip"
      tabindex="-1"
      @click.prevent.stop="handlers.onBatchClick()"
    >
      <HtmlFragment v-if="batch.sharedIcon" :html="batch.sharedIcon" />
      <HtmlFragment v-if="batch.reimbIcon" :html="batch.reimbIcon" />
      <span class="badge-batch-name">{{ batch.name }}</span>
    </button>
  </template>
  <button
    v-else
    class="badge batch empty badge-action"
    data-card-batch=""
    data-tooltip="点击设置报账批次"
    tabindex="-1"
    @click.prevent.stop="handlers.onBatchClick()"
  >批次</button>
  <span v-if="hubBadge" class="badge" :class="'hub-' + hubBadge.kind" :data-tooltip="hubBadge.tip">{{ hubBadge.label }}</span>
  <button
    v-if="checkBadge?.kind === 'warning'"
    type="button"
    class="badge warning badge-action"
    data-card-check=""
    :data-tooltip="checkBadge.tooltip"
    tabindex="-1"
    @click.prevent.stop="handlers.onCheckClick($event)"
  >{{ checkBadge.label }}</button>
  <span
    v-else-if="checkBadge"
    :class="['badge', checkBadge.status]"
    :data-tooltip="checkBadge.tooltip || undefined"
  >{{ checkBadge.label }}</span>
  <span
    v-if="hasManualChanges"
    class="badge modified"
    :data-tooltip="modifiedTooltip"
  ><HtmlFragment :html="pencilIconHtml" />已修改</span>
  <button
    v-if="ocrPending"
    class="badge ocr badge-action"
    data-card-ocr="1"
    data-tooltip="阿里云 OCR 结果与当前值有差异待确认，点击查看"
    tabindex="-1"
    @click.prevent.stop="handlers.onOcrClick()"
  >OCR</button>
</template>
