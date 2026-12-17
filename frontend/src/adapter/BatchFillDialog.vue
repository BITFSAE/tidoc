<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { SchemaForm } from '../schema-form';
import { syncNativeSelects } from '../mount';
import type { SchemaField, SchemaFormInstance } from './types';

const props = defineProps<{
  fields: SchemaField[];
  hostEl: HTMLElement;
}>();

const selectedFieldId = ref(props.fields[0]?.id || '');
const controlRef = ref<HTMLElement | null>(null);
let currentForm: SchemaFormInstance | null = null;

function renderForm(): void {
  const chosen = props.fields.find((f) => f.id === selectedFieldId.value);
  currentForm = SchemaForm.create({ fields: chosen ? [chosen] : [], values: {} });
  if (controlRef.value) {
    controlRef.value.replaceChildren(currentForm.root);
    syncNativeSelects(props.hostEl);
  }
}

onMounted(() => {
  renderForm();
});

watch(selectedFieldId, () => {
  renderForm();
});

defineExpose({
  getSelectedFieldId: () => selectedFieldId.value,
  getValue: () => currentForm?.values()[selectedFieldId.value],
  errors: (e: unknown) => currentForm?.errors(e),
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
  <div ref="controlRef" data-batch-control></div>
</template>
