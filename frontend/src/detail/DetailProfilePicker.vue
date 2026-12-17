<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import SelectField from '../select/SelectField.vue';
import { openQuickProfileCreate } from '../workspace/startup';
import type { Profile } from './types';

defineOptions({ inheritAttrs: false });

const props = withDefaults(defineProps<{
  modelValue: string;
  profiles: Profile[];
  disabled?: boolean;
  compact?: boolean;
  selectId?: string;
  selectClass?: string;
  createLabel?: string;
  ariaLabel?: string;
}>(), {
  disabled: false,
  compact: true,
  selectId: undefined,
  selectClass: undefined,
  createLabel: '新建',
  ariaLabel: '报账人',
});

const emit = defineEmits<{
  'update:modelValue': [value: string];
  'change': [value: string];
}>();

const pickerRef = ref<InstanceType<typeof SelectField> | null>(null);

const selected = computed({
  get: () => props.modelValue,
  set: (value: string) => emit('update:modelValue', value),
});

const options = computed(() => props.profiles.map((p) => ({
  value: p.id,
  label: `${p.name} · ${p.reviewer}`,
})));

function onSelectChange(value: string): void {
  emit('change', value);
}

function onCreateClick(): void {
  if (props.disabled) return;
  openQuickProfileCreate(async (profile) => {
    emit('update:modelValue', profile.id);
    await nextTick();
    pickerRef.value?.focus();
    emit('change', profile.id);
  });
}
</script>

<template>
  <span class="profile-picker-row" :class="{ compact }">
    <SelectField
      ref="pickerRef"
      v-bind="$attrs"
      :id="selectId || ($attrs.id as string | undefined)"
      v-model="selected"
      :class="selectClass"
      :options="options"
      :disabled="disabled"
      :aria-label="ariaLabel"
      block
      @change="onSelectChange"
    />
    <button
      v-if="!disabled"
      type="button"
      class="btn small ghost profile-create-btn"
      @click="onCreateClick"
    >{{ createLabel }}</button>
  </span>
</template>
