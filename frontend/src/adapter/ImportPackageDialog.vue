<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue';
import SelectField from '../select/SelectField.vue';
import type { SelectOptionItem } from '../select/types';
import DiagnosticsList from './DiagnosticsList.vue';
import { errorMessage } from './logic';
import type { AdapterChangeItem, AdapterConflictItem, AdapterPreview, SchemeRecord } from './types';

const props = defineProps<{
  preview: AdapterPreview;
  schemes: SchemeRecord[];
  onSyncSubmit: (unresolved: boolean) => void;
}>();

const manifest = computed(() => props.preview.manifest || { name: '' });
const matchingSchemes = computed(() =>
  props.schemes.filter((s) => s.package_id === manifest.value.package_id),
);
const hasExisting = computed(() => matchingSchemes.value.length > 0);

const installMode = ref('install');
const updateSchemeId = ref(matchingSchemes.value[0]?.id || '');
const resolutions = reactive<Record<string, string>>({});
const errorMsg = ref('');
const errorRef = ref<HTMLElement | null>(null);

const updating = computed(() => installMode.value === 'update');
const currentChanges = computed(() =>
  updating.value ? props.preview.changes?.[updateSchemeId.value] || [] : [],
);
const currentConflicts = computed(() =>
  updating.value ? props.preview.conflicts?.[updateSchemeId.value] || [] : [],
);

const changeNames: Record<string, string> = {
  fields: '附加信息',
  materials: '材料要求',
  rules: '条件要求',
  outputs: '输出',
  titles: '报账抬头',
  organization: '单位信息',
  settings: '方案设置',
};
const changeVerbs: Record<string, string> = {
  added: '新增',
  removed: '移除',
  changed: '变更',
};

function formatChange(change: AdapterChangeItem): string {
  const item = change.after || change.before || {};
  const kindLabel = (change.kind && changeNames[change.kind]) || '方案内容';
  const verb = (change.change && changeVerbs[change.change]) || '变更';
  return `${kindLabel}：${item.label || item.name || change.id || ''} ${verb}`;
}

const installModeOptions = computed<SelectOptionItem[]>(() => [
  { value: 'install', label: '安装为新方案' },
  { value: 'copy', label: '另存本地副本' },
  ...(hasExisting.value ? [{ value: 'update', label: '更新已有方案' }] : []),
]);
const updateSchemeOptions = computed<SelectOptionItem[]>(() =>
  matchingSchemes.value.map((s) => ({ value: s.id, label: s.name })),
);

function conflictOptions(conflict: AdapterConflictItem): SelectOptionItem[] {
  if (conflict.kind === 'local_override') {
    return [
      { value: '', label: '请选择处理方式' },
      { value: 'incoming', label: '采用新方案' },
      { value: 'local', label: '保留本地内容' },
    ];
  }
  return [
    { value: '', label: '请选择处理方式' },
    { value: 'incoming', label: '采用新方案，保留历史信息' },
    ...(conflict.kind !== 'setting' ? [{ value: 'history', label: '保存为历史信息' }] : []),
  ];
}

function notifySubmit(): void {
  const unresolved =
    updating.value && currentConflicts.value.some((c) => !resolutions[c.id]);
  props.onSyncSubmit(unresolved);
}

watch([installMode, updateSchemeId], () => {
  for (const key of Object.keys(resolutions)) delete resolutions[key];
  notifySubmit();
});

notifySubmit();

function getOptions(): { mode: string; scheme_id: string | null; resolutions: Record<string, string> } {
  return {
    mode: installMode.value,
    scheme_id: updateSchemeId.value || null,
    resolutions: { ...resolutions },
  };
}

function setError(error: unknown): void {
  errorMsg.value = errorMessage(error);
  nextTick(() => errorRef.value?.focus());
}

defineExpose({
  getOptions,
  isUnresolved: () => updating.value && currentConflicts.value.some((c) => !resolutions[c.id]),
  setError,
});
</script>

<template>
  <div v-if="errorMsg" ref="errorRef" class="schema-errors" tabindex="-1" role="alert">
    {{ errorMsg }}
  </div>
  <p><b>{{ manifest.name }}</b> · {{ manifest.package_version }}</p>
  <p class="scheme-desc">{{ manifest.description || '' }}</p>
  <p class="scheme-desc">作者：{{ manifest.author || '未填写' }}</p>
  <div class="adapter-diagnostics">
    <DiagnosticsList :items="preview.diagnostics || []" />
  </div>
  <label class="form-row">
    安装方式
    <SelectField
      v-model="installMode"
      :options="installModeOptions"
      data-install-mode
      aria-label="安装方式"
      block
    />
  </label>
  <label class="form-row" :hidden="!updating">
    已有方案
    <SelectField
      v-model="updateSchemeId"
      :options="updateSchemeOptions"
      :hidden="!updating"
      data-update-scheme
      aria-label="已有方案"
      block
    />
  </label>
  <div>
    <p v-for="(change, idx) in currentChanges" :key="idx" class="field-help">
      {{ formatChange(change) }}
    </p>
  </div>
  <div>
    <label v-for="conflict in currentConflicts" :key="conflict.id" class="form-row">
      {{ conflict.message }}
      <SelectField
        :model-value="resolutions[conflict.id] || ''"
        :options="conflictOptions(conflict)"
        :aria-label="conflict.message"
        block
        @update:model-value="resolutions[conflict.id] = $event"
        @change="notifySubmit()"
      />
    </label>
  </div>
</template>
