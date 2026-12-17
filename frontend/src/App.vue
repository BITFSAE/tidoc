<script setup lang="ts">
import { computed } from 'vue';
import SelectField from './select/SelectField.vue';
import { deriveRailwayDisplayState } from './railway/state';
import { filterState } from './workspace/state';
import { setEntryGrouping } from './workspace/viewFilters';
import ReviewNotices from './workspace/ReviewNotices.vue';
import TopBar from './workspace/TopBar.vue';
import FilterToolbar from './workspace/FilterToolbar.vue';
import SelectionBar from './workspace/SelectionBar.vue';

const BASE_GROUP_OPTIONS = [
  { value: 'none', label: '不分组' },
  { value: 'title', label: '抬头' },
  { value: 'profile', label: '报账人' },
  { value: 'tag', label: '标签' },
] as const;

const groupOptions = computed(() => (
  deriveRailwayDisplayState(filterState).showRailwayGroup
    ? [
        ...BASE_GROUP_OPTIONS,
        { value: 'passenger', label: '乘车人' },
        { value: 'corridor', label: '往返' },
      ]
    : [...BASE_GROUP_OPTIONS]
));
</script>

<template>
  <div class="main">
    <TopBar />
    <FilterToolbar />
    <main class="content">
      <div class="ocr-suggest hidden" id="ocrSuggestBar"></div>
      <div class="content-head">
        <div class="content-summary">
          <div class="stats" id="stats"></div>
        </div>
        <div class="chip-toggle" id="railwayGroupControl">
          <span>分组</span>
          <SelectField
            id="entryGroupSelect"
            v-model="filterState.groupBy"
            :options="groupOptions"
            aria-label="列表分组"
            @change="setEntryGrouping"
          />
        </div>
        <SelectionBar />
      </div>

      <div class="hub-batch-bar hidden" id="hubBatchBar"></div>

      <ReviewNotices />

      <div id="entryList" class="entry-list" data-density="comfortable" role="listbox" aria-label="报账条目" aria-multiselectable="true"></div>

      <div id="emptyState" class="empty-state" hidden></div>
    </main>
  </div>
</template>
