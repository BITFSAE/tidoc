<script lang="ts">
let sequence = 0;
</script>

<script setup lang="ts">
import { computed, nextTick, reactive, ref } from 'vue';
import SchemaFieldRow from './SchemaFieldRow.vue';
import {
  collectFieldValues,
  computeVisibilityPatch,
  initialHiddenMap,
  isRenderableField,
  normalizeInitialValues,
  parseSchemaError,
  validateNumericValue,
  type SchemaControlElement,
} from './helpers';
import type {
  ParsedSchemaError,
  SchemaDescription,
  SchemaErrorLike,
  SchemaField,
} from './types';

const props = defineProps<{
  description: SchemaDescription;
  hiddenOverrides?: Record<string, boolean>;
  externalVisibility?: Record<string, boolean>;
  externalError?: ParsedSchemaError | null;
}>();

const emit = defineEmits<{
  change: [values: Record<string, unknown>];
  clearExternalFieldError: [fieldId: string];
  unhideField: [fieldId: string];
}>();

const visibleFields = computed<SchemaField[]>(() =>
  (props.description.fields || []).filter(isRenderableField),
);
const mainFields = computed(() =>
  visibleFields.value.filter((f) => f.presentation !== 'advanced'),
);
const advancedFields = computed(() =>
  visibleFields.value.filter((f) => f.presentation === 'advanced'),
);

const inputIds = new Map<string, string>();
for (const field of visibleFields.value) {
  inputIds.set(field.id, `adapter-field-${++sequence}`);
}

const valuesMap = reactive<Record<string, unknown>>(
  normalizeInitialValues(visibleFields.value, props.description.values),
);
const internalHidden = reactive<Record<string, boolean>>(
  initialHiddenMap(visibleFields.value),
);
const internalFieldErrors = reactive<Record<string, string>>({});
const internalAriaInvalid = reactive<Record<string, 'true' | 'false' | undefined>>({});
const internalSummary = ref<ParsedSchemaError | null>(null);
const advancedOpen = ref(false);
const summaryRef = ref<HTMLDivElement | null>(null);
const controlRefs = new Map<string, SchemaControlElement>();

const activeSummary = computed(() => props.externalError ?? internalSummary.value);

function isFieldHidden(fieldId: string): boolean {
  if (props.hiddenOverrides && fieldId in props.hiddenOverrides) {
    return Boolean(props.hiddenOverrides[fieldId]);
  }
  if (props.externalVisibility && fieldId in props.externalVisibility) {
    return Boolean(props.externalVisibility[fieldId]);
  }
  return Boolean(internalHidden[fieldId]);
}

function fieldErrorText(fieldId: string): string {
  if (props.externalError && fieldId in props.externalError.fieldErrors) {
    return props.externalError.fieldErrors[fieldId] || '';
  }
  return internalFieldErrors[fieldId] || '';
}

function fieldAriaInvalid(fieldId: string): 'true' | 'false' | undefined {
  if (props.externalError) {
    if (props.externalError.fieldErrors[fieldId]) return 'true';
    return internalAriaInvalid[fieldId];
  }
  return internalAriaInvalid[fieldId];
}

function effectiveHiddenMap(): Record<string, boolean> {
  const result: Record<string, boolean> = {};
  for (const field of visibleFields.value) {
    result[field.id] = isFieldHidden(field.id);
  }
  return result;
}

function values(): Record<string, unknown> {
  return collectFieldValues(
    visibleFields.value,
    valuesMap,
    effectiveHiddenMap(),
    controlRefs,
  );
}

function refreshVisibility(next: SchemaDescription): void {
  const patch = computeVisibilityPatch(next);
  for (const [id, hidden] of Object.entries(patch)) {
    internalHidden[id] = hidden;
  }
}

function errors(error: SchemaErrorLike | unknown): void {
  for (const key of Object.keys(internalFieldErrors)) delete internalFieldErrors[key];
  for (const key of Object.keys(internalAriaInvalid)) delete internalAriaInvalid[key];
  const parsed = parseSchemaError(error, inputIds);
  for (const [fieldId, message] of Object.entries(parsed.fieldErrors)) {
    internalFieldErrors[fieldId] = message;
    internalAriaInvalid[fieldId] = 'true';
  }
  internalSummary.value = parsed;
  nextTick(() => summaryRef.value?.focus());
}

function focusFieldFromLink(fieldId: string): void {
  internalHidden[fieldId] = false;
  emit('unhideField', fieldId);
  if (advancedFields.value.some((f) => f.id === fieldId)) {
    advancedOpen.value = true;
  }
  nextTick(() => {
    const control = controlRefs.get(fieldId);
    const row = control?.closest('.form-row') as HTMLElement | null;
    if (row) row.hidden = false;
    control?.focus();
  });
}

function onFieldUpdate(field: SchemaField, value: unknown): void {
  valuesMap[field.id] = value;
  // 单选按钮不会像原生表单控件一样冒泡 change 事件。
  if (field.type === 'select') {
    delete internalFieldErrors[field.id];
    delete internalAriaInvalid[field.id];
    emit('clearExternalFieldError', field.id);
    onFormChange();
  }
}

function onFieldBlur(field: SchemaField): void {
  const control = controlRefs.get(field.id);
  const currentVal =
    control instanceof HTMLInputElement ||
    control instanceof HTMLSelectElement ||
    control instanceof HTMLTextAreaElement
      ? control.value
      : valuesMap[field.id];
  const msg = validateNumericValue(field, currentVal);
  internalFieldErrors[field.id] = msg;
  internalAriaInvalid[field.id] = msg ? 'true' : 'false';
  emit('clearExternalFieldError', field.id);
}

function onFormChange(): void {
  emit('change', values());
}

function registerControl(fieldId: string, el: SchemaControlElement | null): void {
  if (el) controlRefs.set(fieldId, el);
  else controlRefs.delete(fieldId);
}

function focusSummary(): void {
  summaryRef.value?.focus();
}

defineExpose({
  values,
  refreshVisibility,
  errors,
  inputIds,
  focusSummary,
});
</script>

<template>
  <div class="schema-form" @change="onFormChange">
    <div
      ref="summaryRef"
      class="schema-errors"
      :class="{ hidden: !activeSummary }"
      tabindex="-1"
      role="alert"
    >
      <template v-if="activeSummary">
        <p>{{ activeSummary.summaryMessage }}</p>
        <a
          v-for="(link, idx) in activeSummary.links"
          :key="`${link.fieldId}-${idx}`"
          :href="`#${link.inputId}`"
          @click.prevent="focusFieldFromLink(link.fieldId)"
        >
          {{ link.message }}
        </a>
      </template>
    </div>

    <SchemaFieldRow
      v-for="field in mainFields"
      :key="field.id"
      :field="field"
      :input-id="inputIds.get(field.id) || `adapter-field-${field.id}`"
      :hidden="isFieldHidden(field.id)"
      :model-value="valuesMap[field.id]"
      :error-text="fieldErrorText(field.id)"
      :aria-invalid="fieldAriaInvalid(field.id)"
      @update:model-value="onFieldUpdate(field, $event)"
      @blur="onFieldBlur(field)"
      @register-control="registerControl(field.id, $event)"
    />

    <details v-if="advancedFields.length" :open="advancedOpen" class="schema-advanced">
      <summary>高级选项</summary>
      <SchemaFieldRow
        v-for="field in advancedFields"
        :key="field.id"
        :field="field"
        :input-id="inputIds.get(field.id) || `adapter-field-${field.id}`"
        :hidden="isFieldHidden(field.id)"
        :model-value="valuesMap[field.id]"
        :error-text="fieldErrorText(field.id)"
        :aria-invalid="fieldAriaInvalid(field.id)"
        @update:model-value="onFieldUpdate(field, $event)"
        @blur="onFieldBlur(field)"
        @register-control="registerControl(field.id, $event)"
      />
    </details>

    <slot />
  </div>
</template>
