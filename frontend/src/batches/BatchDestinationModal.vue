<script setup lang="ts">
import { computed, ref } from 'vue';
import HtmlFragment from '../entries/HtmlFragment';
import { iconCheck, uiIcon } from '../workspace/common';
import type { BatchDestinationItem } from './types';

const props = defineProps<{
  options: BatchDestinationItem[];
  total: number;
  isBusy: () => boolean;
  onSelect: (option: BatchDestinationItem) => void;
}>();

const initialSelected = props.options.find((opt) => opt.currentCount === props.total)?.id ?? null;
const selectedId = ref<string | null>(initialSelected);
const syncAfterMove = ref(true);

const selectedOption = computed(() => (
  selectedId.value === null
    ? null
    : (props.options.find((opt) => opt.id === selectedId.value) || null)
));

const canSyncSelected = computed(() => !!selectedOption.value?.canSync);

const destinationHint = computed(() => (
  selectedOption.value && selectedOption.value.isShared && !selectedOption.value.canSync
    ? '当前未连接此共享批次，移动后请连接对应账号并同步。'
    : ''
));

const checkIconHtml = iconCheck(14);
const cloudIconHtml = uiIcon('cloud', 12);

function isSelected(opt: BatchDestinationItem): boolean {
  return selectedId.value !== null && selectedId.value === opt.id;
}

function handleSelect(opt: BatchDestinationItem): void {
  if (props.isBusy()) return;
  selectedId.value = opt.id;
  props.onSelect(opt);
}

function getSelection(): { targetId: string | null; syncAfterMove: boolean } {
  return {
    targetId: selectedId.value,
    syncAfterMove: syncAfterMove.value,
  };
}

defineExpose({ getSelection });
</script>

<template>
  <div class="batch-destination-list" role="radiogroup" aria-label="目标批次">
    <button
      v-for="opt in options"
      :key="opt.id"
      type="button"
      class="batch-destination"
      :class="{
        current: opt.currentCount === total,
        'is-selected': isSelected(opt),
      }"
      :data-batch-destination="opt.id"
      role="radio"
      :aria-checked="isSelected(opt) ? 'true' : 'false'"
      @click="handleSelect(opt)"
    >
      <span class="batch-destination-copy">
        <span class="batch-destination-title">
          <b>{{ opt.name }}</b>
          <HtmlFragment v-if="opt.hubIndicatorHtml" :html="opt.hubIndicatorHtml" />
          <span
            v-else-if="opt.isShared"
            class="batch-shared-mark"
            :title="opt.sharedTitle"
            :aria-label="opt.sharedTitle"
          >
            <HtmlFragment :html="cloudIconHtml" />
          </span>
        </span>
        <small>{{ opt.meta }}</small>
      </span>
      <span class="batch-destination-state">
        {{ opt.currentCount === total ? '当前' : opt.currentCount > 0 ? `${opt.currentCount}/${total} 条在这里` : '' }}
      </span>
      <span class="batch-destination-check" aria-hidden="true">
        <HtmlFragment :html="checkIconHtml" />
      </span>
    </button>
  </div>
  <div id="batchDestinationSync" :hidden="!canSyncSelected">
    <label class="hub-inline-check">
      <input
        id="batchSyncAfterMove"
        v-model="syncAfterMove"
        type="checkbox"
        @click="syncAfterMove = ($event.target as HTMLInputElement).checked"
      />
      移动后同步目标共享批次
    </label>
    <p class="hub-inline-note">
      同步会处理目标批次全部条目；未勾选时按原同步设置处理，手动同步的批次请稍后点击「立即同步」。
    </p>
  </div>
  <p id="batchDestinationHint" class="hub-inline-note" role="status">{{ destinationHint }}</p>
</template>
