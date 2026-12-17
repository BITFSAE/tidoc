<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { attachTypeLabel, fmtMoney } from '../app';
import SelectField from '../select/SelectField.vue';
import type { SelectOptionItem } from '../select/types';
import BindleMergePanel from './BindleMergePanel.vue';
import { bindleBatchOptionLabel, BindlePreview } from './helpers';
import type {
  BindleBatchRecord,
  BindleEntry,
  MaterialRole,
} from './types';

const props = defineProps<{
  entry: BindleEntry;
  entryIndex: number;
  visible: boolean;
  selected: boolean;
  owner: string;
  actionDetail: string;
  locationSummary: string;
  entryNote: string;
  isMergeExpanded: boolean;
  isOverrideExpanded: boolean;
  overrideValue: string;
  overrideNewBatchName: string;
  mergeDecisions: Record<string, string>;
  comparisonLabel: string;
  targetBatches: BindleBatchRecord[];
  explicitRoles: string[];
  availableRoles: MaterialRole[];
  roleMapping: Record<string, string>;
}>();

const emit = defineEmits<{
  'update:selected': [checked: boolean];
  toggleCompare: [];
  viewExisting: [];
  toggleAdjust: [];
  updateDecision: [entryIndex: number, key: string, value: string];
  'update:overrideValue': [value: string];
  'update:overrideNewBatchName': [value: string];
  resetOverride: [];
  updateRoleMapping: [role: string, targetRole: string];
}>();

const compareBtnRef = ref<HTMLButtonElement | null>(null);
const mergePanelRef = ref<InstanceType<typeof BindleMergePanel> | null>(null);
const adjustBtnRef = ref<HTMLButtonElement | null>(null);
const overridePanelRef = ref<HTMLElement | null>(null);
const overrideNewBatchRef = ref<HTMLInputElement | null>(null);

const isExisting = computed(() => BindlePreview.isExisting(props.entry));
const hasMergeItems = computed(() =>
  Boolean(isExisting.value && props.entry.merge_preview?.items?.length),
);
const compareLabel = computed(() => {
  if (props.isMergeExpanded) return '收起对比';
  const conflictCount = Number(props.entry.merge_preview?.conflict_count || 0);
  return conflictCount ? `对比（${conflictCount}）` : '对比';
});
const overrideOptions = computed<SelectOptionItem[]>(() => [
  { value: 'default', label: '按上方统一设置' },
  ...(isExisting.value ? [{ value: 'keep', label: '保留原批次' }] : []),
  { value: 'none', label: '不加入批次' },
  ...props.targetBatches.map((batch) => ({
    value: `batch:${batch.id}`,
    label: bindleBatchOptionLabel(batch),
  })),
  { value: 'new', label: '新建批次…' },
]);
const overrideModel = computed({
  get: () => props.overrideValue,
  set: (value: string) => emit('update:overrideValue', value),
});
const roleMappingOptions = computed<SelectOptionItem[]>(() => [
  { value: '', label: '保留为外部材料' },
  ...props.availableRoles.map((r) => ({ value: r.id, label: r.label || r.id })),
]);

function onOverrideChange(value: string): void {
  if (value === 'new') {
    void nextTick(() => overrideNewBatchRef.value?.focus());
  }
}

watch(
  () => props.isMergeExpanded,
  (opening, wasOpen) => {
    if (!opening && wasOpen && mergePanelRef.value?.containsActiveElement()) {
      void nextTick(() => compareBtnRef.value?.focus());
    }
  },
);

watch(
  () => props.isOverrideExpanded,
  (opening, wasOpen) => {
    // 收起面板时如果焦点还在里面，收起后把焦点放回该行的「设置」，不要落回页面。
    if (!opening && wasOpen && overridePanelRef.value?.contains(document.activeElement)) {
      void nextTick(() => adjustBtnRef.value?.focus());
    }
  },
);
</script>

<template>
  <div
    class="bindle-entry-row"
    :class="{
      'has-bindle-conflict': entry.import_action === 'conflict',
      off: !selected,
      'editing-bindle-merge': isMergeExpanded,
      'editing-bindle-override': isOverrideExpanded,
      'has-bindle-override': overrideValue !== 'default',
    }"
    :data-bind-entry-profile="BindlePreview.profileKeyOf(entry)"
    :data-bind-entry-index="entryIndex"
    :data-bind-action="entry.import_action || 'new'"
    :hidden="!visible"
  >
    <input
      type="checkbox"
      data-bind-entry-enabled
      :aria-label="`导入发票 ${entry.invoice_no || entryIndex + 1}`"
      :checked="selected"
      @change="emit('update:selected', ($event.target as HTMLInputElement).checked)"
    />

    <div class="bindle-entry-invoice">
      <span
        class="bindle-entry-seller"
        :data-tooltip-overflow="entry.seller || ''"
      >
        {{ entry.seller || '未识别销售方' }}
      </span>
      <small class="mono" :data-tooltip-overflow="entry.invoice_no || ''">
        {{ entry.invoice_no || '无发票号' }}
      </small>
    </div>

    <span class="bindle-entry-amount">{{ fmtMoney(entry.total) }}</span>

    <span
      class="bindle-entry-owner"
      :title="
        isExisting
          ? '保留本机报账人和审核人'
          : '新条目的报账人和审核人'
      "
      :data-tooltip-overflow="owner"
    >
      {{ owner }}
    </span>

    <div class="bindle-entry-result">
      <div class="bindle-entry-line">
        <span
          class="bindle-entry-action"
          :class="entry.import_action || 'new'"
        >
          {{ BindlePreview.actionLabel(entry) }}
        </span>
        <small
          data-bind-action-detail
          :data-tooltip-overflow="actionDetail"
        >
          {{ actionDetail }}
        </small>
      </div>
      <div class="bindle-entry-line">
        <small
          class="bindle-entry-location"
          :data-tooltip-overflow="locationSummary"
        >
          {{ locationSummary }}
        </small>
        <span class="bindle-row-tools">
          <button
            v-if="hasMergeItems"
            ref="compareBtnRef"
            type="button"
            class="link-btn"
            :class="{
              'is-conflict-btn': Number(entry.merge_preview?.conflict_count || 0) > 0,
            }"
            data-bind-entry-compare
            :aria-expanded="isMergeExpanded ? 'true' : 'false'"
            :aria-controls="`bindleEntryMerge${entryIndex}`"
            @click="emit('toggleCompare')"
          >
            {{ compareLabel }}
          </button>
          <button
            v-if="isExisting"
            type="button"
            class="link-btn"
            data-bind-entry-view
            title="查看本机已有条目"
            @click="emit('viewExisting')"
          >
            查看
          </button>
          <button
            ref="adjustBtnRef"
            type="button"
            class="link-btn"
            data-bind-entry-adjust
            aria-label="单独设置该条目的批次"
            :aria-expanded="isOverrideExpanded ? 'true' : 'false'"
            :aria-controls="`bindleEntryOverride${entryIndex}`"
            @click="emit('toggleAdjust')"
          >
            {{ isOverrideExpanded ? '收起' : '设置' }}
          </button>
        </span>
      </div>
    </div>

    <BindleMergePanel
      v-if="hasMergeItems"
      ref="mergePanelRef"
      :entry-index="entryIndex"
      :plan="entry.merge_preview!"
      :decisions="mergeDecisions"
      :incoming-label="comparisonLabel"
      :expanded="isMergeExpanded"
      @update-decision="(idx, key, val) => emit('updateDecision', idx, key, val)"
    />

    <div
      ref="overridePanelRef"
      class="bindle-entry-override"
      :class="{ hidden: !isOverrideExpanded }"
      :id="`bindleEntryOverride${entryIndex}`"
      data-bind-entry-override
    >
      <span>本条导入到</span>
      <SelectField
        v-model="overrideModel"
        data-bind-entry-batch
        aria-label="设置该条目的目标批次"
        :options="overrideOptions"
        block
        @change="onOverrideChange"
      />
      <input
        ref="overrideNewBatchRef"
        :class="{ hidden: overrideValue !== 'new' }"
        data-bind-entry-new-batch
        aria-label="该条目的新批次名称"
        placeholder="输入新批次名称"
        :value="overrideNewBatchName"
        @input="emit('update:overrideNewBatchName', ($event.target as HTMLInputElement).value)"
      />
      <button
        type="button"
        class="link-btn"
        data-bind-entry-reset
        @click="emit('resetOverride')"
      >
        恢复统一设置
      </button>
    </div>

    <details
      v-if="explicitRoles.length"
      class="bindle-entry-material-map"
    >
      <summary>材料角色对应</summary>
      <p class="bindle-inline-note">
        不对应则保留为外部材料，不计入必需材料。
      </p>
      <label
        v-for="role in explicitRoles"
        :key="role"
        class="form-row"
      >
        <span>{{ attachTypeLabel(role) }}</span>
        <SelectField
          :data-bind-role-source="role"
          :aria-label="attachTypeLabel(role)"
          :model-value="roleMapping[role] || ''"
          :options="roleMappingOptions"
          block
          @update:model-value="emit('updateRoleMapping', role, $event)"
        />
      </label>
    </details>

    <p v-if="entryNote" class="bindle-entry-note">
      {{ entryNote }}
    </p>
  </div>
</template>
