<script setup lang="ts">
import { computed, reactive } from 'vue';
import type { Entry } from '../api';
import { ATTACHMENT_TYPE_OPTS } from '../detail/helpers';
import SelectField from '../select/SelectField.vue';
import { baseName } from '../workspace/common';
import type { MaterialFileInfo } from '../workspace/drop';

interface AttachRowState {
  info: MaterialFileInfo;
  entryId: string;
  type: string;
  roleId: string;
}

const props = defineProps<{
  infos: MaterialFileInfo[];
  entries: Entry[];
  entryLabel: (entry: Entry) => string;
}>();

const looseTypeOptions = ATTACHMENT_TYPE_OPTS
  .filter(([value]) => ['payment_screenshot', 'physical_image', 'inspection_pdf', 'other'].includes(value))
  .map(([value, label]) => ({ value, label }));

const entryOptions = computed(() => [
  { value: '', label: '请选择条目' },
  ...props.entries.map((entry) => ({ value: entry.id, label: props.entryLabel(entry) })),
]);

const rows = reactive<AttachRowState[]>(
  props.infos.map((info) => ({
    info,
    entryId: '',
    type: info.type,
    roleId: '',
  })),
);

function roleOptionsFor(entryId: string) {
  if (!entryId) return [];
  const entry = props.entries.find((item) => item.id === entryId);
  const customRoles = (entry?.material_roles || []).filter((role) => role.id.startsWith('custom:'));
  return customRoles.length
    ? [{ value: '', label: '按材料类型添加' }, ...customRoles.map((role) => ({ value: role.id, label: role.label || role.id }))]
    : [];
}

function onEntryChange(row: AttachRowState): void {
  row.roleId = '';
}

function onRoleChange(row: AttachRowState): void {
  if (row.roleId) row.type = 'other';
}

function onTypeChange(row: AttachRowState): void {
  if (row.type !== 'other') row.roleId = '';
}

function getSelectedInfos(): Array<MaterialFileInfo & { entryId: string; role_id: string | null }> {
  return rows.map((row) => ({
    ...row.info,
    entryId: row.entryId,
    type: row.type,
    role_id: row.roleId || null,
  }));
}

defineExpose({ getSelectedInfos });
</script>

<template>
  <div>
    <div class="hint">这些材料无法唯一匹配，请逐份确认要绑定的条目。</div>
    <div class="drop-bind-list">
      <div v-for="(row, idx) in rows" :key="`${row.info.path}:${idx}`" class="drop-bind-row">
        <div class="drop-bind-file">
          <span class="attach-name" :title="row.info.path">
            {{ row.info.name || baseName(row.info.path) }}{{ row.info.invoice_no ? ` · ${row.info.invoice_no}` : '' }}
          </span>
          <small v-if="row.info.binding_reason">{{ row.info.binding_reason }}</small>
        </div>
        <SelectField
          v-model="row.entryId"
          :options="entryOptions"
          :data-drop-entry="idx"
          aria-label="绑定到条目"
          block
          @change="onEntryChange(row)"
        />
        <SelectField
          v-model="row.type"
          :options="looseTypeOptions"
          :data-drop-type="idx"
          aria-label="材料类型"
          block
          @change="onTypeChange(row)"
        />
        <SelectField
          v-model="row.roleId"
          :options="roleOptionsFor(row.entryId)"
          :data-drop-role="idx"
          aria-label="方案材料角色"
          :hidden="!roleOptionsFor(row.entryId).length"
          block
          @change="onRoleChange(row)"
        />
      </div>
    </div>
  </div>
</template>
