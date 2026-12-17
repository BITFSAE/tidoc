<script setup lang="ts">
import { ref } from 'vue';
import { ATTACHMENT_TYPE_OPTS } from '../detail/helpers';
import SelectField from '../select/SelectField.vue';

const props = defineProps<{
  presetType?: string;
}>();

const typeOptions = ATTACHMENT_TYPE_OPTS.map(([value, label]) => ({ value, label }));

const selectedType = ref(
  props.presetType && ATTACHMENT_TYPE_OPTS.some(([value]) => value === props.presetType)
    ? props.presetType
    : ATTACHMENT_TYPE_OPTS[0][0],
);

function getType(): string {
  return selectedType.value;
}

defineExpose({ getType });
</script>

<template>
  <div class="form-row">
    <label for="atType">材料类型</label>
    <SelectField
      id="atType"
      v-model="selectedType"
      :options="typeOptions"
      aria-label="材料类型"
      block
    />
  </div>
</template>
