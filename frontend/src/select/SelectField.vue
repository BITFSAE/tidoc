<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import {
  closeIfSessionActive,
  handleTriggerKeydown,
  refreshOpenSession,
  toggleMenuSession,
} from './controller';
import type { SelectMenuSession, SelectOptionItem } from './types';

const props = withDefaults(defineProps<{
  modelValue?: string;
  options: readonly SelectOptionItem[];
  disabled?: boolean;
  hidden?: boolean;
  ariaLabel?: string;
  ariaDescribedby?: string;
  ariaInvalid?: 'true' | 'false';
  placeholder?: string;
  block?: boolean;
  maxWidth?: string;
  justifyContent?: string;
  id?: string;
  title?: string;
}>(), {
  modelValue: '',
  disabled: false,
  hidden: false,
  placeholder: '—',
  block: false,
});

const emit = defineEmits<{
  'update:modelValue': [value: string];
  change: [value: string];
}>();

const fieldRef = ref<HTMLSpanElement | null>(null);
const trigger = ref<HTMLButtonElement | null>(null);
const expanded = ref(false);
const controlsId = ref<string | undefined>(undefined);
const activeDescendantId = ref<string | undefined>(undefined);

const selectedOption = computed(() => (
  props.options.find((option) => option.value === props.modelValue) ?? null
));

const currentLabel = computed(() => (
  selectedOption.value?.label
  || props.options.find((option) => !option.disabled)?.label
  || props.placeholder
  || '—'
));

const triggerAriaLabel = computed(() => (
  props.ariaLabel || selectedOption.value?.label || undefined
));

const session: SelectMenuSession = {
  get anchorEl(): HTMLElement {
    return fieldRef.value as HTMLElement;
  },
  get triggerEl(): HTMLElement {
    return (trigger.value ?? fieldRef.value) as HTMLElement;
  },
  isActive: () => Boolean(!props.disabled && !props.hidden && fieldRef.value?.isConnected),
  getOptions: () => props.options,
  getSelectedValue: () => props.modelValue ?? '',
  getAriaLabel: () => props.ariaLabel || '选项',
  applyValue: (value) => {
    if (value !== props.modelValue) {
      emit('update:modelValue', value);
    }
  },
  emitChange: (value) => {
    emit('change', value);
  },
  onMenuStateChange: (state) => {
    expanded.value = state.expanded;
    controlsId.value = state.controlsId;
    activeDescendantId.value = state.activeDescendantId;
  },
};

function onTriggerClick(): void {
  if (!session.isActive()) return;
  toggleMenuSession(session);
}

function onTriggerKeydown(event: KeyboardEvent): void {
  if (!session.isActive()) return;
  handleTriggerKeydown(event, session);
}

function focus(options?: FocusOptions): void {
  trigger.value?.focus(options);
}

watch(
  () => [props.disabled, props.hidden],
  ([disabled, hidden]) => {
    if (disabled || hidden) closeIfSessionActive(session);
  },
);

watch(
  () => [props.options, props.modelValue, props.ariaLabel],
  () => {
    if (expanded.value) refreshOpenSession(session);
  },
);

onBeforeUnmount(() => {
  closeIfSessionActive(session);
});

defineExpose({
  focus,
  trigger,
});
</script>

<template>
  <span
    ref="fieldRef"
    class="select-field"
    :class="{ 'is-block': block, 'is-disabled': disabled, hidden }"
    :hidden="hidden || undefined"
  >
    <button
      :id="id"
      ref="trigger"
      type="button"
      class="select-trigger"
      aria-haspopup="listbox"
      :aria-expanded="expanded ? 'true' : 'false'"
      :aria-label="triggerAriaLabel"
      :aria-describedby="ariaDescribedby"
      :aria-invalid="ariaInvalid"
      :aria-controls="controlsId"
      :aria-activedescendant="activeDescendantId"
      :title="title || undefined"
      :disabled="disabled"
      :style="{ maxWidth, justifyContent }"
      @click.prevent="onTriggerClick"
      @keydown="onTriggerKeydown"
    >
      <span class="select-value" data-select-value>{{ currentLabel }}</span>
      <svg
        class="select-chevron"
        viewBox="0 0 24 24"
        width="13"
        height="13"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="m6 9 6 6 6-6" />
      </svg>
    </button>
  </span>
</template>
