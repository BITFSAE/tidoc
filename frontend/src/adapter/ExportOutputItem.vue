<script setup lang="ts">
import { outputDescription, outputPayeeMode } from './logic';
import type { ExportGroupInfo, OutputDefinition, OutputItemSpec, SchemeDefinition } from './types';

export interface OutputRowModel {
  uid: string;
  section: 'main' | 'material';
  checked: boolean;
  supported: boolean;
  label: string;
  output: OutputDefinition;
  binding: string;
  definition: SchemeDefinition | null;
  alternatives: OutputItemSpec[];
  selectedAltIndex: number;
  showPageLayout: boolean;
  pageLayoutValue: string;
  pageLayoutCustomized: boolean;
  showSkipTailsRow: boolean;
  skipTailsChecked: boolean;
}

const props = defineProps<{
  row: OutputRowModel;
  groups: ExportGroupInfo[];
  outputNames: Record<string, string>;
  invalidNames: Set<string>;
  includeBindingAttr?: boolean;
}>();

const emit = defineEmits<{
  'update:checked': [checked: boolean];
  nameInput: [groupId: string, value: string];
}>();

function rowNote(): string {
  if (!props.row.supported) return '需要安装或更新打印导出组件';
  return outputPayeeMode(props.row.definition, props.row.output) !== 'none' ? '含收款信息' : '';
}

function groupMeta(group: ExportGroupInfo): {
  label: string;
  value: string;
  ext: string;
  ariaLabel: string;
} {
  const filename = group.filename || '';
  const dot = filename.lastIndexOf('.');
  const stem = dot < 0 ? filename : filename.slice(0, dot);
  const label =
    props.groups.length > 1 ? [group.title?.name, group.payee?.name].filter(Boolean).join(' · ') : '';
  const value = Object.hasOwn(props.outputNames, group.group_id)
    ? props.outputNames[group.group_id]
    : stem;
  return {
    label,
    value,
    ext: dot < 0 ? '' : filename.slice(dot),
    ariaLabel: `${label || filename}文件名`,
  };
}
</script>

<template>
  <div :class="['export-item', { 'has-many-names': groups.length > 1 }]">
    <label
      :class="['settings-row', 'export-output', { 'is-disabled': !row.supported }]"
      :title="outputDescription(row.output, row.definition)"
    >
      <input
        type="checkbox"
        :checked="row.checked"
        :data-output-id="row.output.id"
        :data-output-binding="includeBindingAttr && row.binding ? row.binding : undefined"
        :disabled="!row.supported"
        @change="emit('update:checked', ($event.target as HTMLInputElement).checked)"
      />
      <span class="settings-row-copy">
        <b>{{ row.label }}</b>
        <span v-if="rowNote()" :class="['export-kind', { 'export-warn': !row.supported }]">
          {{ rowNote() }}
        </span>
      </span>
    </label>
    <div class="export-names" :hidden="!groups.length">
      <label v-for="group in groups" :key="group.group_id" class="export-filename-row">
        <span
          v-if="groupMeta(group).label"
          class="export-name-label"
          :title="groupMeta(group).label"
        >
          {{ groupMeta(group).label }}
        </span>
        <input
          :data-output-name="group.group_id"
          :aria-label="groupMeta(group).ariaLabel"
          :aria-invalid="invalidNames.has(group.group_id) ? 'true' : undefined"
          :value="groupMeta(group).value"
          @input="emit('nameInput', group.group_id, ($event.target as HTMLInputElement).value)"
        />
        <span>{{ groupMeta(group).ext }}</span>
      </label>
    </div>
  </div>
</template>
