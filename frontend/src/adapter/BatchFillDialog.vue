<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { syncNativeSelects } from '../mount';
import SchemaFormView from '../schema/SchemaFormView.vue';
import type { SchemaFormExposed } from '../schema/types';
import type { SchemaDescription, SchemaField } from './types';

const props = defineProps<{
  fields: SchemaField[];
  hostEl: HTMLElement;
}>();

const selectedFieldId = ref(props.fields[0]?.id || '');
const formRef = ref<SchemaFormExposed | null>(null);

const selectedDescription = computed<SchemaDescription>(() => {
  const chosen = props.fields.find((f) => f.id === selectedFieldId.value);
  return { fields: chosen ? [chosen] : [], values: {} };
});

onMounted(() => {
  syncNativeSelects(props.hostEl);
});

watch(
  selectedFieldId,
  () => {
    syncNativeSelects(props.hostEl);
  },
  { flush: 'post' },
);

defineExpose({
  getSelectedFieldId: () => selectedFieldId.value,
  getValue: () => formRef.value?.values()[selectedFieldId.value],
  errors: (e: unknown) => formRef.value?.errors(e),
});
</script>

<template>
  <label class="form-row">
    字段
    <span style="display: contents">
      <select v-model="selectedFieldId" data-batch-field>
        <option v-for="f in fields" :key="f.id" :value="f.id">{{ f.label }}</option>
      </select>
    </span>
  </label>
  <div data-batch-control>
    <SchemaFormView ref="formRef" :key="selectedFieldId" :description="selectedDescription" />
  </div>
</template>
