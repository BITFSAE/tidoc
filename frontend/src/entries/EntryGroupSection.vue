<script setup lang="ts">
import { computed, onMounted, onUnmounted, onUpdated, ref } from 'vue';
import EntryCard from './EntryCard.vue';
import type { EntryGroupHandlers, EntryGroupViewModel, EntrySelectionGroup } from './types';

const props = defineProps<{
  group: EntryGroupViewModel;
  handlers: EntryGroupHandlers;
}>();

const buttonRef = ref<HTMLButtonElement | null>(null);
const toggleRef = ref<HTMLButtonElement | null>(null);
const metaRef = ref<HTMLElement | null>(null);
const contentRef = ref<HTMLElement | null>(null);

const ariaChecked = computed(() => (
  props.group.selectedCount === props.group.size
    ? 'true'
    : props.group.selectedCount
      ? 'mixed'
      : 'false'
));

const selectionLabel = computed(() => (
  props.group.selectedCount === props.group.size
    ? '✓'
    : props.group.selectedCount
      ? '−'
      : ''
));

let groupRecord: EntrySelectionGroup | null = null;

function syncGroupRecord(): EntrySelectionGroup | null {
  if (!metaRef.value || !buttonRef.value || !toggleRef.value || !contentRef.value) return null;
  if (!groupRecord) {
    groupRecord = {
      key: props.group.key,
      items: props.group.entries,
      meta: metaRef.value,
      button: buttonRef.value,
      toggle: toggleRef.value,
      content: contentRef.value,
      collapseKey: props.group.collapseKey,
      collapsed: props.group.collapsed,
      size: props.group.size,
      selectedCount: props.group.selectedCount,
    };
  } else {
    groupRecord.key = props.group.key;
    groupRecord.items = props.group.entries;
    groupRecord.meta = metaRef.value;
    groupRecord.button = buttonRef.value;
    groupRecord.toggle = toggleRef.value;
    groupRecord.content = contentRef.value;
    groupRecord.collapseKey = props.group.collapseKey;
    groupRecord.collapsed = props.group.collapsed;
    groupRecord.size = props.group.size;
    groupRecord.selectedCount = props.group.selectedCount;
  }
  return groupRecord;
}

function onSelectClick(): void {
  const record = groupRecord;
  if (record) props.handlers.onSelectGroup(record);
}

function onToggleClick(): void {
  const record = groupRecord;
  if (record) props.handlers.onToggleGroup(record);
}

onMounted(() => {
  const record = syncGroupRecord();
  if (record) props.handlers.onRegisterGroup(record);
});

onUpdated(() => {
  const record = syncGroupRecord();
  if (record) props.handlers.onRegisterGroup(record);
});

onUnmounted(() => {
  if (groupRecord) {
    props.handlers.onUnregisterGroup(groupRecord);
    groupRecord = null;
  }
});
</script>

<template>
  <section class="entry-group">
    <div :class="['group-head', group.titleClass]">
      <button
        ref="buttonRef"
        type="button"
        class="group-sel"
        role="checkbox"
        :aria-checked="ariaChecked"
        :aria-label="`选择${group.name}这组`"
        title="选中/取消这组"
        @click="onSelectClick"
      >{{ selectionLabel }}</button>
      <button
        ref="toggleRef"
        type="button"
        class="group-toggle"
        :aria-expanded="!group.collapsed ? 'true' : 'false'"
        :aria-controls="group.contentId"
        @click="onToggleClick"
      >
        <span class="group-name" :title="group.name">{{ group.name }}</span>
        <span ref="metaRef" class="group-meta"><b>{{ group.size }}</b> 条 · 合计 <b>{{ group.totalText }}</b> · 齐备 {{ group.readyCount }}/{{ group.size }}<template v-if="group.refundCount"> · 含 {{ group.refundCount }} 笔退票费</template></span>
      </button>
    </div>
    <div ref="contentRef" :id="group.contentId" class="entry-group-cards" :hidden="group.collapsed">
      <EntryCard
        v-for="item in group.items"
        :key="item.id"
        :model="item.model"
        :handlers="item.handlers"
      />
    </div>
  </section>
</template>
