<script setup lang="ts">
import { reactive, ref } from 'vue';
import type { Entry } from '../api';
import { ATTACHMENT_TYPE_OPTS } from '../detail/helpers';
import { syncNativeSelects } from '../mount';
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

const looseTypeOpts = ATTACHMENT_TYPE_OPTS.filter(([value]) =>
  ['payment_screenshot', 'physical_image', 'inspection_pdf', 'other'].includes(value),
);

const rootRef = ref<HTMLDivElement | null>(null);
const rows = reactive<AttachRowState[]>(
  props.infos.map((info) => ({
    info,
    entryId: '',
    type: info.type,
    roleId: '',
  })),
);

function customRolesFor(entryId: string) {
  if (!entryId) return [];
  const entry = props.entries.find((item) => item.id === entryId);
  return (entry?.material_roles || []).filter((role) => role.id.startsWith('custom:'));
}

function onEntryChange(row: AttachRowState): void {
  row.roleId = '';
  syncNativeSelects(rootRef.value);
}

function onRoleChange(row: AttachRowState): void {
  if (row.roleId) row.type = 'other';
  syncNativeSelects(rootRef.value);
}

function onTypeChange(row: AttachRowState): void {
  if (row.type !== 'other') row.roleId = '';
  syncNativeSelects(rootRef.value);
}

function getSelectedInfos(): Array<MaterialFileInfo & { entryId: string; role_id: string | null }> {
  return rows.map((row, idx) => {
    const entryEl = rootRef.value?.querySelector<HTMLSelectElement>(`[data-drop-entry="${idx}"]`);
    const typeEl = rootRef.value?.querySelector<HTMLSelectElement>(`[data-drop-type="${idx}"]`);
    const roleEl = rootRef.value?.querySelector<HTMLSelectElement>(`[data-drop-role="${idx}"]`);
    return {
      ...row.info,
      entryId: entryEl?.value ?? row.entryId,
      type: typeEl?.value ?? row.type,
      role_id: (roleEl?.value ?? row.roleId) || null,
    };
  });
}

defineExpose({ getSelectedInfos });
</script>

<template>
  <div ref="rootRef">
    <div class="hint">这些材料无法唯一匹配，请逐份确认要绑定的条目。</div>
    <div class="drop-bind-list">
      <div v-for="(row, idx) in rows" :key="`${row.info.path}:${idx}`" class="drop-bind-row">
        <div class="drop-bind-file">
          <span class="attach-name" :title="row.info.path">
            {{ row.info.name || baseName(row.info.path) }}{{ row.info.invoice_no ? ` · ${row.info.invoice_no}` : '' }}
          </span>
          <small v-if="row.info.binding_reason">{{ row.info.binding_reason }}</small>
        </div>
        <select
          v-model="row.entryId"
          :data-drop-entry="idx"
          aria-label="绑定到条目"
          @change="onEntryChange(row)"
        >
          <option value="">请选择条目</option>
          <option v-for="entry in entries" :key="entry.id" :value="entry.id">{{ entryLabel(entry) }}</option>
        </select>
        <select
          v-model="row.type"
          :data-drop-type="idx"
          @change="onTypeChange(row)"
        >
          <option v-for="[value, label] in looseTypeOpts" :key="value" :value="value">{{ label }}</option>
        </select>
        <select
          v-model="row.roleId"
          :data-drop-role="idx"
          aria-label="方案材料角色"
          :class="{ hidden: !customRolesFor(row.entryId).length }"
          @change="onRoleChange(row)"
        >
          <option value="">按材料类型添加</option>
          <option v-for="role in customRolesFor(row.entryId)" :key="role.id" :value="role.id">{{ role.label }}</option>
        </select>
      </div>
    </div>
  </div>
</template>
