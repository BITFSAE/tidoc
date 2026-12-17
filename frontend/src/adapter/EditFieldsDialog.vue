<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { Api } from '../api';
import { SchemaForm } from '../schema-form';
import type { SchemaDescription, SchemaFormInstance } from './types';

const props = defineProps<{
  description: SchemaDescription;
  scope: string;
  ownerId: string;
}>();

const hostRef = ref<HTMLElement | null>(null);
const form: SchemaFormInstance = SchemaForm.create(props.description);
let visibilityRequest = 0;

form.root.addEventListener('change', async () => {
  const request = ++visibilityRequest;
  try {
    const next = await Api.previewFormDescription(
      props.scope,
      props.ownerId,
      form.values(),
      props.description.scheme_id || null,
      props.description.revision_id || null,
    );
    if (request === visibilityRequest) form.refreshVisibility(next);
  } catch (e) {
    if (request === visibilityRequest) form.errors(e);
  }
});

if (props.description.history_values?.length) {
  const historical = document.createElement('details');
  historical.innerHTML = '<summary>历史信息</summary>';
  for (const item of props.description.history_values) {
    const row = document.createElement('p');
    row.className = 'hint';
    row.textContent = `${item.label || item.field_id}: ${JSON.stringify(item.value)}`;
    historical.append(row);
  }
  form.root.append(historical);
}

onMounted(() => {
  if (hostRef.value) hostRef.value.replaceChildren(form.root);
});

defineExpose({
  values: () => form.values(),
  errors: (e: unknown) => form.errors(e),
});
</script>

<template>
  <div ref="hostRef"></div>
</template>
