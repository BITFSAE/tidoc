<script setup lang="ts">
import { computed, ref } from 'vue';
import SchemaFormView from '../schema/SchemaFormView.vue';
import type { SchemaFormExposed } from '../schema/types';
import SelectField from '../select/SelectField.vue';
import type { SelectOptionItem } from '../select/types';
import type { SchemaDescription, SchemaField } from './types';

const props = defineProps<{
  fields: SchemaField[];
}>();

const selectedFieldId = ref(props.fields[0]?.id || '');
const formRef = ref<SchemaFormExposed | null>(null);

const fieldOptions = computed<SelectOptionItem[]>(() =>
  props.fields.map((f) => ({ value: f.id, label: f.label })),
);

const selectedDescription = computed<SchemaDescription>(() => {
  const chosen = props.fields.find((f) => f.id === selectedFieldId.value);
  return { fields: chosen ? [chosen] : [], values: {} };
});

defineExpose({
  getSelectedFieldId: () => selectedFieldId.value,
  getValue: () => formRef.value?.values()[selectedFieldId.value],
  errors: (e: unknown) => formRef.value?.errors(e),
});
</script>

<template>
  <label class="form-row">
    字段
    <SelectField
      v-model="selectedFieldId"
      :options="fieldOptions"
      data-batch-field
      aria-label="字段"
      block
    />
  </label>
  <div data-batch-control>
    <SchemaFormView ref="formRef" :key="selectedFieldId" :description="selectedDescription" />
  </div>
</template>
