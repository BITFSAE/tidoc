<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { AdapterUI } from '../adapter-ui';
import HtmlFragment from '../entries/HtmlFragment';
import { toast, uiIcon } from '../workspace/common';
import { addAttachmentFlow, setupMaterialDrop } from '../workspace/drop';
import DetailAttachmentRow from './DetailAttachmentRow.vue';
import { buildAttachmentGroups, sortedEntryMaterialRoles } from './helpers';
import type { AttachmentGroupSpec, DetailReopenFn, EntryDetail, ModalApi } from './types';

const props = defineProps<{
  entry: EntryDetail;
  railway: boolean;
  reimbLocked: boolean;
  getModal: () => ModalApi;
  onReopen: DetailReopenFn;
  onOnlineVerification: () => void;
}>();

const dropZoneRef = ref<HTMLElement | null>(null);
const uploadIcon = uiIcon('upload', 14);

const roles = computed(() => sortedEntryMaterialRoles(props.entry));
const reclassifiableRoles = computed(() => (
  roles.value.filter((role) => role.id !== 'invoice' && role.reclassifiable !== false)
));
const grouped = computed(() => buildAttachmentGroups(props.entry, props.railway));

onMounted(() => {
  if (!props.reimbLocked && dropZoneRef.value) {
    setupMaterialDrop(dropZoneRef.value, props.entry.id, async () => {
      toast('材料已添加', 'ok');
      await props.onReopen({ affectsStatus: true });
    });
  }
});

function onAddGroupMaterial(spec: AttachmentGroupSpec): void {
  if (spec.roleId) {
    const role = (props.entry.material_roles || []).find((item) => item.id === spec.roleId);
    if (role) AdapterUI.attachRole(props.entry, role, () => props.onReopen({ affectsStatus: true }));
    return;
  }
  void addAttachmentFlow(props.entry.id, props.getModal(), spec.addType);
}
</script>

<template>
  <div class="detail-section">
    <h3>报账材料<span class="h3-line"></span></h3>
    <div v-if="!reimbLocked" ref="dropZoneRef" class="material-drop" id="materialDrop">
      <HtmlFragment v-if="uploadIcon" :html="uploadIcon" />
      <b>拖拽或粘贴材料到此</b>
      <span>粘贴图片直接作为付款截图</span>
    </div>
    <div class="att-groups">
      <div
        v-for="spec in grouped.groups"
        :key="spec.key"
        class="att-group"
        :class="spec.list.length > 0 ? 'has' : 'missing'"
        :data-att-group="spec.key"
        :data-att-required="spec.required ? '1' : '0'"
        :data-att-hint="spec.hint"
      >
        <div class="att-group-head">
          <span class="att-group-dot"></span>
          <span class="att-group-title">{{ spec.label }}</span>
          <span class="att-group-required">{{ spec.required ? '必需' : '可选' }}</span>
          <span class="att-group-status">{{ spec.list.length > 0 ? `已上传 ${spec.list.length}` : '未上传' }}</span>
          <span v-if="!reimbLocked" class="att-group-actions">
            <button
              v-if="spec.online"
              class="btn small att-group-add verify-online"
              data-online-verification
              @click="onOnlineVerification"
            >{{ spec.list.length > 0 ? '重新查验' : '在线查验' }}</button>
            <button
              class="btn small att-group-add"
              :data-add-att-role="spec.roleId || undefined"
              :data-add-att-type="spec.roleId ? undefined : spec.addType"
              @click="onAddGroupMaterial(spec)"
            >＋ {{ spec.online ? '上传' : '添加' }}</button>
          </span>
        </div>
        <div v-if="spec.list.length > 0" class="attach-list">
          <DetailAttachmentRow
            v-for="a in spec.list"
            :key="a.id"
            :entry="entry"
            :attachment="a"
            :by-role="Boolean(spec.roleId && spec.roleId.startsWith('custom:'))"
            :reclassifiable-roles="reclassifiableRoles"
            :reimb-locked="reimbLocked"
            :on-reopen="onReopen"
          />
        </div>
        <div v-else class="att-group-hint">{{ spec.hint }}</div>
      </div>

      <details v-if="grouped.loose.length" class="att-group has att-group-loose" data-att-required="0" data-att-hint="">
        <summary class="att-group-head">
          <span class="att-group-dot"></span>
          <span class="att-group-title">已有材料／外部材料</span>
          <span class="att-group-status">{{ grouped.loose.length }} 份</span>
        </summary>
        <div class="attach-list">
          <DetailAttachmentRow
            v-for="a in grouped.loose"
            :key="a.id"
            :entry="entry"
            :attachment="a"
            :by-role="true"
            :reclassifiable-roles="reclassifiableRoles"
            :reimb-locked="reimbLocked"
            :on-reopen="onReopen"
          />
        </div>
      </details>
    </div>
  </div>
</template>
