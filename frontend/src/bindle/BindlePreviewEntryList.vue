<script setup lang="ts">
import BindlePreviewEntryRow from './BindlePreviewEntryRow.vue';
import type {
  BindleBatchRecord,
  BindleEntry,
  BindlePreviewFilterKey,
  MaterialRole,
} from './types';

defineProps<{
  entries: BindleEntry[];
  conflictEntryCount: number;
  filterButtons: Array<{ key: BindlePreviewFilterKey; label: string; count: number }>;
  activeFilter: BindlePreviewFilterKey;
  searchQuery: string;
  visibleCount: number;
  allVisibleSelected: boolean;
  someVisibleSelected: boolean;
  selectedCount: number;
  selectionCountText: string;
  selectedFlags: boolean[];
  expandedMergeSet: Set<number>;
  expandedOverrideIndex: number | null;
  entryOverrides: Array<{ value: string; newBatchName: string }>;
  mergeDecisionsByEntry: Record<number, Record<string, string>>;
  roleMappings: Record<number, Record<string, string>>;
  comparisonLabel: string;
  targetBatches: BindleBatchRecord[];
  isEntryVisible: (entryIndex: number) => boolean;
  ownerText: (entryIndex: number) => string;
  actionDetailText: (entry: BindleEntry) => string;
  locationSummaryText: (entryIndex: number) => string;
  entryNotes: (entry: BindleEntry) => string;
  explicitRoles: (entryIndex: number) => string[];
  availableMaterialRoles: (entryIndex: number) => MaterialRole[];
}>();

const emit = defineEmits<{
  applyBulkConflictPreset: [mode: 'incoming' | 'local'];
  'update:activeFilter': [filter: BindlePreviewFilterKey];
  'update:searchQuery': [query: string];
  toggleVisibleEntries: [checked: boolean];
  selectOnlyVisible: [];
  clearEntrySelection: [];
  setEntrySelected: [entryIndex: number, checked: boolean];
  toggleCompare: [entryIndex: number];
  viewExisting: [entry: BindleEntry];
  toggleAdjust: [entryIndex: number];
  updateDecision: [entryIndex: number, key: string, value: string];
  updateOverrideValue: [entryIndex: number, value: string];
  updateOverrideNewBatchName: [entryIndex: number, value: string];
  resetOverride: [entryIndex: number];
  updateRoleMapping: [entryIndex: number, role: string, targetRole: string];
}>();
</script>

<template>
  <section class="bindle-import-section bindle-entry-section">
    <div v-if="conflictEntryCount > 0" class="bindle-conflict-banner">
      <span><b>{{ conflictEntryCount }}</b> 条材料或信息与本机不同</span>
      <div class="bindle-conflict-actions">
        <button
          type="button"
          class="btn small ghost"
          id="bindleConflictsUseIncoming"
          @click="emit('applyBulkConflictPreset', 'incoming')"
        >
          待确认项全用包内
        </button>
        <button
          type="button"
          class="btn small ghost"
          id="bindleConflictsKeepLocal"
          @click="emit('applyBulkConflictPreset', 'local')"
        >
          待确认项全留本机
        </button>
      </div>
    </div>

    <div class="bindle-section-head">
      <div class="bindle-filters" role="group" aria-label="按本机情况筛选">
        <button
          v-for="f in filterButtons"
          :key="f.key"
          type="button"
          :data-bind-filter="f.key"
          :aria-pressed="activeFilter === f.key ? 'true' : 'false'"
          @click="emit('update:activeFilter', f.key)"
        >
          {{ f.label }} <b>{{ f.count }}</b>
        </button>
      </div>
      <input
        type="search"
        id="bindleSearch"
        :value="searchQuery"
        aria-label="搜索包内条目"
        placeholder="搜索发票、销售方、报账人或批次"
        @input="emit('update:searchQuery', ($event.target as HTMLInputElement).value)"
      />
    </div>

    <div class="bindle-selection-bar">
      <label>
        <input
          type="checkbox"
          id="bindleEntrySelectAll"
          :disabled="!visibleCount"
          :checked="allVisibleSelected"
          :indeterminate.prop="someVisibleSelected"
          @change="emit('toggleVisibleEntries', ($event.target as HTMLInputElement).checked)"
        />
        全选当前结果
      </label>
      <span class="bindle-selection-count" id="bindleSelectionCount" role="status">
        {{ selectionCountText }}
      </span>
      <div class="bindle-entry-tools">
        <button
          type="button"
          class="link-btn"
          id="bindleSelectVisible"
          :disabled="!visibleCount"
          @click="emit('selectOnlyVisible')"
        >
          仅选当前结果
        </button>
        <button
          type="button"
          class="link-btn"
          id="bindleClearSelection"
          :disabled="!selectedCount"
          @click="emit('clearEntrySelection')"
        >
          清空选择
        </button>
      </div>
    </div>

    <div class="bindle-entry-list">
      <div class="bindle-entry-head">
        <span></span>
        <span>销售方 / 发票号</span>
        <span class="bindle-entry-amount">金额</span>
        <span>报账人 · 审核人</span>
        <span>本机情况 / 批次去向</span>
      </div>

      <BindlePreviewEntryRow
        v-for="(entry, entryIndex) in entries"
        :key="entryIndex"
        :entry="entry"
        :entry-index="entryIndex"
        :visible="isEntryVisible(entryIndex)"
        :selected="Boolean(selectedFlags[entryIndex])"
        :owner="ownerText(entryIndex)"
        :action-detail="actionDetailText(entry)"
        :location-summary="locationSummaryText(entryIndex)"
        :entry-note="entryNotes(entry)"
        :is-merge-expanded="expandedMergeSet.has(entryIndex)"
        :is-override-expanded="expandedOverrideIndex === entryIndex"
        :override-value="entryOverrides[entryIndex]?.value ?? 'default'"
        :override-new-batch-name="entryOverrides[entryIndex]?.newBatchName ?? ''"
        :merge-decisions="mergeDecisionsByEntry[entryIndex] || {}"
        :comparison-label="comparisonLabel"
        :target-batches="targetBatches"
        :explicit-roles="explicitRoles(entryIndex)"
        :available-roles="availableMaterialRoles(entryIndex)"
        :role-mapping="roleMappings[entryIndex] || {}"
        @update:selected="emit('setEntrySelected', entryIndex, $event)"
        @toggle-compare="emit('toggleCompare', entryIndex)"
        @view-existing="emit('viewExisting', entry)"
        @toggle-adjust="emit('toggleAdjust', entryIndex)"
        @update-decision="(idx, key, val) => emit('updateDecision', idx, key, val)"
        @update:override-value="emit('updateOverrideValue', entryIndex, $event)"
        @update:override-new-batch-name="emit('updateOverrideNewBatchName', entryIndex, $event)"
        @reset-override="emit('resetOverride', entryIndex)"
        @update-role-mapping="(role, targetRole) => emit('updateRoleMapping', entryIndex, role, targetRole)"
      />

      <div
        class="bindle-empty"
        :class="{ hidden: visibleCount > 0 }"
        id="bindleEmpty"
      >
        {{ entries.length ? '没有符合条件的条目' : '包内没有条目' }}
      </div>
    </div>
  </section>
</template>
