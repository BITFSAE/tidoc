<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import SelectField from '../select/SelectField.vue';
import type { SelectOptionItem } from '../select/types';
import { inputTypeFor, type SchemaControlElement } from './helpers';
import type { SchemaField } from './types';

const props = defineProps<{
  field: SchemaField;
  inputId: string;
  hidden: boolean;
  modelValue: unknown;
  errorText: string;
  ariaInvalid?: 'true' | 'false';
}>();

const emit = defineEmits<{
  'update:modelValue': [value: unknown];
  blur: [];
  registerControl: [el: SchemaControlElement | null];
}>();

const controlRef = ref<
  SchemaControlElement | InstanceType<typeof SelectField> | null
>(null);
const helpId = computed(() => `${props.inputId}-help`);
const errorId = computed(() => `${props.inputId}-error`);
const describedBy = computed(() => `${helpId.value} ${errorId.value}`);
const disabled = computed(() => props.field.editable === false);
const labelText = computed(() => props.field.label + (props.field.required_at?.length ? ' *' : ''));
const selectedList = computed(() =>
  Array.isArray(props.modelValue) ? props.modelValue.map(String) : [],
);
const stringValue = computed(() => (props.modelValue == null ? '' : String(props.modelValue)));
const isDecimalOrMoney = computed(() => ['decimal', 'money'].includes(props.field.type));
const selectOptions = computed<SelectOptionItem[]>(() => [
  { value: '', label: '请选择' },
  ...(props.field.options || []).map((choice) => ({
    value: choice.value,
    label: choice.label,
  })),
]);

function resolvedControl(): SchemaControlElement | null {
  const current = controlRef.value;
  if (!current) return null;
  if ('trigger' in current) {
    return current.trigger;
  }
  return current;
}

function syncIndeterminate(): void {
  if (props.field.type === 'boolean' && controlRef.value instanceof HTMLInputElement) {
    controlRef.value.indeterminate = props.modelValue == null;
  }
}

function onCheckboxChange(event: Event): void {
  const target = event.target as HTMLInputElement;
  target.indeterminate = false;
  emit('update:modelValue', target.checked);
}

function onMultiselectChange(event: Event): void {
  const target = event.target as HTMLSelectElement;
  emit(
    'update:modelValue',
    [...target.selectedOptions].map((option) => option.value),
  );
}

onMounted(() => {
  syncIndeterminate();
  emit('registerControl', resolvedControl());
});

onBeforeUnmount(() => {
  emit('registerControl', null);
});

watch(() => props.modelValue, syncIndeterminate, { flush: 'post' });
</script>

<template>
  <div class="form-row" :hidden="hidden">
    <label :for="inputId">{{ labelText }}</label>
    <SelectField
      v-if="field.type === 'select'"
      :id="inputId"
      ref="controlRef"
      :model-value="stringValue"
      :options="selectOptions"
      :disabled="disabled"
      :aria-label="field.label"
      :aria-describedby="describedBy"
      :aria-invalid="ariaInvalid"
      block
      @update:model-value="emit('update:modelValue', $event)"
    />
    <select
      v-else-if="field.type === 'multiselect'"
      :id="inputId"
      ref="controlRef"
      multiple
      :disabled="disabled"
      :aria-describedby="describedBy"
      :aria-invalid="ariaInvalid"
      @change="onMultiselectChange"
      @blur="emit('blur')"
    >
      <option
        v-for="choice in field.options || []"
        :key="choice.value"
        :value="choice.value"
        :selected="selectedList.includes(choice.value)"
      >
        {{ choice.label }}
      </option>
    </select>
    <textarea
      v-else-if="field.type === 'multiline'"
      :id="inputId"
      ref="controlRef"
      rows="3"
      :value="stringValue"
      :disabled="disabled"
      :aria-describedby="describedBy"
      :aria-invalid="ariaInvalid"
      @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"
      @blur="emit('blur')"
    />
    <input
      v-else-if="field.type === 'boolean'"
      :id="inputId"
      ref="controlRef"
      type="checkbox"
      :checked="modelValue === true"
      :disabled="disabled"
      :aria-describedby="describedBy"
      :aria-invalid="ariaInvalid"
      @change="onCheckboxChange"
      @blur="emit('blur')"
    />
    <input
      v-else
      :id="inputId"
      ref="controlRef"
      :type="inputTypeFor(field)"
      :value="stringValue"
      :inputmode="isDecimalOrMoney ? 'decimal' : undefined"
      :step="field.type === 'integer' ? '1' : undefined"
      :maxlength="field.max_length || undefined"
      :disabled="disabled"
      :aria-describedby="describedBy"
      :aria-invalid="ariaInvalid"
      @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
      @blur="emit('blur')"
    />
    <!-- 说明与错误是辅助文字，不用 .hint 的提示框样式；没有内容时 :empty 规则会把它们收起。 -->
    <small :id="helpId" class="field-help">{{ field.help || '' }}</small>
    <small :id="errorId" class="field-error">{{ errorText }}</small>
  </div>
</template>
