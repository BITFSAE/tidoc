<script setup lang="ts">
import { ref } from 'vue';
import { Api } from '../api';
import SchemaFormView from '../schema/SchemaFormView.vue';
import type { SchemaFormExposed } from '../schema/types';
import type { SchemaDescription } from './types';

const props = defineProps<{
  description: SchemaDescription;
  scope: string;
  ownerId: string;
}>();

const formRef = ref<SchemaFormExposed | null>(null);
let visibilityRequest = 0;

async function onFormChange(values: Record<string, unknown>): Promise<void> {
  const request = ++visibilityRequest;
  try {
    const next = await Api.previewFormDescription(
      props.scope,
      props.ownerId,
      values,
      props.description.scheme_id || null,
      props.description.revision_id || null,
    );
    if (request === visibilityRequest) formRef.value?.refreshVisibility(next);
  } catch (e) {
    if (request === visibilityRequest) formRef.value?.errors(e);
  }
}

defineExpose({
  values: () => formRef.value?.values() || {},
  errors: (e: unknown) => formRef.value?.errors(e),
});
</script>

<template>
  <SchemaFormView ref="formRef" :description="description" @change="onFormChange">
    <details v-if="description.history_values?.length">
      <summary>历史信息</summary>
      <p v-for="(item, idx) in description.history_values" :key="idx" class="hint">
        {{ item.label || item.field_id }}: {{ JSON.stringify(item.value) }}
      </p>
    </details>
  </SchemaFormView>
</template>
