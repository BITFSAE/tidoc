<script setup lang="ts">
import { ref } from 'vue';
import { ATTACHMENT_TYPE_OPTS } from '../detail/helpers';

const props = defineProps<{
  presetType?: string;
}>();

const selectedType = ref(
  props.presetType && ATTACHMENT_TYPE_OPTS.some(([value]) => value === props.presetType)
    ? props.presetType
    : ATTACHMENT_TYPE_OPTS[0][0],
);
const typeSelectRef = ref<HTMLSelectElement | null>(null);

function getType(): string {
  return typeSelectRef.value?.value ?? selectedType.value;
}

defineExpose({ getType });
</script>

<template>
  <div class="form-row">
    <label>材料类型</label>
    <select id="atType" ref="typeSelectRef" v-model="selectedType">
      <option v-for="[value, label] in ATTACHMENT_TYPE_OPTS" :key="value" :value="value">{{ label }}</option>
    </select>
  </div>
</template>
