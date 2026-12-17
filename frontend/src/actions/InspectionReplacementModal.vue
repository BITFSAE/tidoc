<script setup lang="ts">
import { computed, ref } from 'vue';
import SelectField from '../select/SelectField.vue';
import type { InspectionConflictAttachment } from './types';

const props = defineProps<{
  attachments: InspectionConflictAttachment[];
}>();

const selectedId = ref(props.attachments[props.attachments.length - 1]?.id || '');
const attachmentOptions = computed(() => (
  props.attachments.map((att) => ({
    value: att.id,
    label: `${att.original_name || '查验单'} · ${att.added_at || ''}`,
  }))
));

function getReplaceId(): string {
  return selectedId.value;
}

defineExpose({ getReplaceId });
</script>

<template>
  <p class="confirm-message">
    当前条目已有 {{ attachments.length }} 份查验单。通常只需保留一份，请确认如何处理新文件。
  </p>
  <div class="form-row">
    <label>要替换的查验单</label>
    <SelectField
      v-model="selectedId"
      :options="attachmentOptions"
      data-inspection-replace
      aria-label="要替换的查验单"
      block
    />
  </div>
  <p class="hint">
    「替换」只更换所选文件。选择「仍添加一份」会保留已有材料，并加入多份查验单的识别提醒。
  </p>
</template>
