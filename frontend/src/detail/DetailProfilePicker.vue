<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { openQuickProfileCreate } from '../workspace/startup';
import type { Profile } from './types';

const props = withDefaults(defineProps<{
  modelValue: string;
  profiles: Profile[];
  disabled?: boolean;
  selectId?: string;
  selectClass?: string;
  createLabel?: string;
}>(), {
  disabled: false,
  selectId: undefined,
  selectClass: undefined,
  createLabel: '新建',
});

const emit = defineEmits<{
  'update:modelValue': [value: string];
  'change': [value: string];
}>();

const selectRef = ref<HTMLSelectElement | null>(null);

const selected = computed({
  get: () => props.modelValue,
  set: (value: string) => emit('update:modelValue', value),
});

function onSelectChange(ev: Event): void {
  emit('change', (ev.target as HTMLSelectElement).value);
}

function onCreateClick(): void {
  if (props.disabled) return;
  openQuickProfileCreate(async (profile) => {
    emit('update:modelValue', profile.id);
    await nextTick();
    selectRef.value?.focus();
    emit('change', profile.id);
  });
}
</script>

<template>
  <span class="profile-picker-row compact">
    <select
      :id="selectId"
      ref="selectRef"
      v-model="selected"
      :class="selectClass"
      :disabled="disabled"
      @change="onSelectChange"
    >
      <option v-for="p in profiles" :key="p.id" :value="p.id">
        {{ p.name }} · {{ p.reviewer }}
      </option>
    </select>
    <button
      v-if="!disabled"
      type="button"
      class="btn small ghost profile-create-btn"
      @click="onCreateClick"
    >{{ createLabel }}</button>
  </span>
</template>
