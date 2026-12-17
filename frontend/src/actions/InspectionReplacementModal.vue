<script setup lang="ts">
import { ref } from 'vue';
import type { InspectionConflictAttachment } from './types';

const props = defineProps<{
  attachments: InspectionConflictAttachment[];
}>();

const selectedId = ref(props.attachments[props.attachments.length - 1]?.id || '');
const selectRef = ref<HTMLSelectElement | null>(null);

function getReplaceId(): string {
  return selectRef.value?.value ?? selectedId.value;
}

defineExpose({ getReplaceId });
</script>

<template>
  <p class="confirm-message">
    当前条目已有 {{ attachments.length }} 份查验单。通常只需保留一份，请确认如何处理新文件。
  </p>
  <div class="form-row">
    <label>要替换的查验单</label>
    <select ref="selectRef" v-model="selectedId" data-inspection-replace>
      <option
        v-for="att in attachments"
        :key="att.id"
        :value="att.id"
      >
        {{ `${att.original_name || '查验单'} · ${att.added_at || ''}` }}
      </option>
    </select>
  </div>
  <p class="hint">
    「替换」只更换所选文件。选择「仍添加一份」会保留已有材料，并加入多份查验单的识别提醒。
  </p>
</template>
