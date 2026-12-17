<script setup lang="ts">
import { ref } from 'vue';
import { openUpdateDialog } from '../app';
import BindleImportOptionsPanel from './BindleImportOptionsPanel.vue';
import BindlePreviewEntryList from './BindlePreviewEntryList.vue';
import BindleProfileSection from './BindleProfileSection.vue';
import type {
  BindleBatchRecord,
  BindleImportPreviewOptions,
  BindleInspection,
  BindlePreviewActions,
  BindlePreviewFooterState,
  MaterialRole,
  SchemeRecord,
} from './types';
import { useBindleImportPreview } from './useBindleImportPreview';

const props = defineProps<{
  path: string;
  insp: BindleInspection;
  options: BindleImportPreviewOptions;
  batches: BindleBatchRecord[];
  tags: string[];
  entryMaterialRoles: Record<number, MaterialRole[]>;
  schemes: SchemeRecord[];
  sourceScheme: string | null;
  onFooterUpdate: (state: BindlePreviewFooterState) => void;
  onChangeScheme: (schemeId: string, resetSelect: () => void) => Promise<void>;
  onRegisterActions: (actions: BindlePreviewActions) => void;
}>();

const tamperedCheckRef = ref<HTMLInputElement | null>(null);
const reviewBoxRef = ref<HTMLElement | null>(null);

const {
  entries,
  packageProfiles,
  targetBatches,
  sourceLabel,
  withdrawnLabels,
  comparisonLabel,
  recognitionSummary,
  hasNewerRecognition,
  hasAnyExisting,
  hasMixedExistingAndNew,
  attachmentCount,
  conflictEntryCount,
  profilesOpen,
  allowTampered,
  selectedFlags,
  profileOverrides,
  profileMappings,
  mergeDecisionsByEntry,
  roleMappings,
  selectedScheme,
  batchMode,
  batchId,
  newBatchName,
  moveExisting,
  tag,
  activeFilter,
  searchQuery,
  expandedMergeSet,
  expandedOverrideIndex,
  entryOverrides,
  reviewing,
  filterButtons,
  visibleIndexes,
  selectedCount,
  allEntriesSelected,
  someEntriesSelected,
  allVisibleSelected,
  someVisibleSelected,
  selectionCountText,
  profileSummaryText,
  reviewSummary,
  ambiguousIdentity,
  profileStats,
  ownerText,
  actionDetailText,
  locationSummaryText,
  isEntryVisible,
  explicitRoles,
  availableMaterialRoles,
  entryNotes,
  setEntrySelected,
  toggleAllEntries,
  toggleProfile,
  toggleVisibleEntries,
  selectOnlyVisible,
  clearEntrySelection,
  toggleCompare,
  viewExistingEntry,
  toggleAdjust,
  resetEntryOverride,
  updateDecision,
  updateRoleMapping,
  applyBulkConflictPreset,
  onSchemeChange,
} = useBindleImportPreview(props, { tamperedCheckRef, reviewBoxRef });
</script>

<template>
  <div class="bindle-import" :class="{ reviewing }">
    <div class="bindle-import-bar">
      <strong :data-tooltip-overflow="sourceLabel">{{ sourceLabel }}</strong>
      <div class="bindle-import-meta">
        <span><b>{{ entries.length }}</b> 条目</span>
        <span><b>{{ packageProfiles.length }}</b> 报账人</span>
        <span><b>{{ attachmentCount }}</b> 份材料</span>
      </div>
    </div>

    <div v-if="withdrawnLabels.length" class="bindle-integrity-warning hub-withdrawn-banner">
      <b>有 {{ withdrawnLabels.length }} 条本机已拉取条目在共享区被撤回</b>
      <span>{{ withdrawnLabels.join('、') }}（本机记录会保留，不会被自动删除）。</span>
    </div>

    <p v-if="recognitionSummary" class="bindle-inline-note" style="margin:0">
      {{ recognitionSummary }}；导入保留原结果。<template v-if="hasNewerRecognition">
        {{ ' ' }}<button
          type="button"
          class="link-btn"
          id="bindleRecognitionUpdate"
          @click="openUpdateDialog()"
        >
          检查更新
        </button>
      </template>
    </p>

    <div v-if="insp.verified === false" class="bindle-integrity-warning">
      <b>完整性校验未通过</b>
      <span>{{ (insp.tampered || []).join('、') }}</span>
      <label>
        <input
          ref="tamperedCheckRef"
          type="checkbox"
          id="bindleAllowTampered"
          v-model="allowTampered"
        />
        我确认继续，导入后标记为严重问题
      </label>
    </div>

    <div
      ref="reviewBoxRef"
      class="bindle-review"
      :class="{ hidden: !reviewing }"
      id="bindleReview"
      role="status"
      aria-live="polite"
    >
      <template v-if="reviewing">
        <div class="bindle-review-head">
          <b>导入前请核对</b>
          <span>
            {{ reviewSummary.actions }}{{ reviewSummary.detailBits ? `（含${reviewSummary.detailBits}）` : '' }}。
          </span>
        </div>
        <p class="bindle-review-note">{{ reviewSummary.locations }}。</p>
        <p v-if="reviewSummary.archivedModified" class="bindle-review-warn">
          有 {{ reviewSummary.archivedModified }} 条已归档条目将被修改，请确认无误后再导入。
        </p>
        <p v-if="reviewSummary.intoArchived" class="bindle-review-warn">
          {{ reviewSummary.intoArchived }} 条在已归档批次中，导入后到「已归档」查看。
        </p>
      </template>
    </div>

    <BindleProfileSection
      :package-profiles="packageProfiles"
      :profiles-open="profilesOpen"
      :profile-summary-text="profileSummaryText"
      :has-mixed-existing-and-new="hasMixedExistingAndNew"
      :all-entries-selected="allEntriesSelected"
      :some-entries-selected="someEntriesSelected"
      :entry-count="entries.length"
      :profile-overrides="profileOverrides"
      :profile-mappings="profileMappings"
      :profile-stats="profileStats"
      :ambiguous-identity="ambiguousIdentity"
      @update:profiles-open="profilesOpen = $event"
      @toggle-all-entries="toggleAllEntries"
      @toggle-profile="toggleProfile"
      @update-profile-override="(id, field, val) => (profileOverrides[id][field] = val)"
      @update-profile-mapping="(id, val) => (profileMappings[id] = val)"
    />

    <section class="bindle-import-section" data-bindle-review-target>
      <BindleImportOptionsPanel
        :schemes="schemes"
        :scheme-id="selectedScheme"
        :batches="targetBatches"
        :tags="tags"
        :dest-mode="batchMode"
        :batch-id="batchId"
        :new-batch-name="newBatchName"
        :move-existing="moveExisting"
        :tag="tag"
        :show-move-existing="hasAnyExisting"
        :show-archived-warn="false"
        :none-hint-text="
          hasAnyExisting ? '新增条目暂不进批次，已有条目保留原批次' : '新增条目暂不进批次'
        "
        batch-radio-name="bindleBatchMode"
        new-batch-input-id="bindleNewBatch"
        none-hint-id="bindleSingleBatchNoneHint"
        move-checkbox-id="bindleMoveExisting"
        move-title="只处理本次勾选的条目，包含无变化的条目；单条设置优先"
        tag-input-id="bindleTagInput"
        tag-datalist-id="bindleTagOptions"
        @change-scheme="onSchemeChange"
        @update:dest-mode="batchMode = $event"
        @update:batch-id="batchId = $event"
        @update:new-batch-name="newBatchName = $event"
        @update:move-existing="moveExisting = $event"
        @update:tag="tag = $event"
      />
    </section>

    <BindlePreviewEntryList
      :entries="entries"
      :conflict-entry-count="conflictEntryCount"
      :filter-buttons="filterButtons"
      :active-filter="activeFilter"
      :search-query="searchQuery"
      :visible-count="visibleIndexes.length"
      :all-visible-selected="allVisibleSelected"
      :some-visible-selected="someVisibleSelected"
      :selected-count="selectedCount"
      :selection-count-text="selectionCountText"
      :selected-flags="selectedFlags"
      :expanded-merge-set="expandedMergeSet"
      :expanded-override-index="expandedOverrideIndex"
      :entry-overrides="entryOverrides"
      :merge-decisions-by-entry="mergeDecisionsByEntry"
      :role-mappings="roleMappings"
      :comparison-label="comparisonLabel"
      :target-batches="targetBatches"
      :is-entry-visible="isEntryVisible"
      :owner-text="ownerText"
      :action-detail-text="actionDetailText"
      :location-summary-text="locationSummaryText"
      :entry-notes="entryNotes"
      :explicit-roles="explicitRoles"
      :available-material-roles="availableMaterialRoles"
      @apply-bulk-conflict-preset="applyBulkConflictPreset"
      @update:active-filter="activeFilter = $event"
      @update:search-query="searchQuery = $event"
      @toggle-visible-entries="toggleVisibleEntries"
      @select-only-visible="selectOnlyVisible"
      @clear-entry-selection="clearEntrySelection"
      @set-entry-selected="setEntrySelected"
      @toggle-compare="toggleCompare"
      @view-existing="viewExistingEntry"
      @toggle-adjust="toggleAdjust"
      @update-decision="updateDecision"
      @update-override-value="(idx, val) => (entryOverrides[idx].value = val)"
      @update-override-new-batch-name="(idx, val) => (entryOverrides[idx].newBatchName = val)"
      @reset-override="resetEntryOverride"
      @update-role-mapping="updateRoleMapping"
    />
  </div>
</template>
