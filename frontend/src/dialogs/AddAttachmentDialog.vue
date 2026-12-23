<script setup lang="ts">
import { ref } from 'vue';
import { ATTACHMENT_TYPE_OPTS, BUILTIN_ROLE_HINTS } from '../detail/helpers';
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

const hints: Record<string, string> = {
  invoice_pdf: BUILTIN_ROLE_HINTS.invoice,
  invoice_xml: BUILTIN_ROLE_HINTS.invoice,
  payment_screenshot: BUILTIN_ROLE_HINTS.payment_screenshot,
  physical_image: BUILTIN_ROLE_HINTS.physical_image,
};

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
    <p v-if="hints[selectedType]" aria-live="polite" style="color:var(--ink-soft)">{{ hints[selectedType] }}</p>
  </div>
</template>
