<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useAttrs, watch, type CSSProperties } from 'vue';
import SelectTrigger from './SelectTrigger.vue';
import {
  closeIfSessionActive,
  handleTriggerKeydown,
  refreshOpenSession,
  toggleMenuSession,
} from './controller';
import type { SelectMenuSession, SelectOptionItem } from './types';

defineOptions({ inheritAttrs: false });

const props = withDefaults(defineProps<{
  modelValue?: string;
  options: readonly SelectOptionItem[];
  disabled?: boolean;
  hidden?: boolean;
  ariaLabel?: string;
  placeholder?: string;
  block?: boolean;
  maxWidth?: string;
  justifyContent?: string;
  triggerId?: string;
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

const attrs = useAttrs();
const fieldRef = ref<HTMLSpanElement | null>(null);
const triggerCompRef = ref<InstanceType<typeof SelectTrigger> | null>(null);
const expanded = ref(false);
const controlsId = ref<string | undefined>(undefined);
const activeDescendantId = ref<string | undefined>(undefined);

const fieldAttrs = computed(() => {
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(attrs)) {
    if (key !== 'id') rest[key] = value;
  }
  return rest;
});

const resolvedTriggerId = computed(() => (
  props.triggerId || (typeof attrs.id === 'string' && attrs.id ? attrs.id : undefined)
));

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

const fieldStyle = computed<CSSProperties>(() => ({
  display: props.block ? 'block' : 'inline-block',
  border: '0',
  outline: '0',
  padding: '0',
  margin: '0',
  background: 'none',
  boxShadow: 'none',
  color: 'inherit',
  font: 'inherit',
  overflow: 'visible',
}));

const session: SelectMenuSession = {
  get anchorEl(): HTMLElement {
    return fieldRef.value as HTMLElement;
  },
  get triggerEl(): HTMLElement {
    return (triggerCompRef.value?.trigger ?? fieldRef.value) as HTMLElement;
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
  triggerCompRef.value?.focus(options);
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
  trigger: computed(() => triggerCompRef.value?.trigger ?? null),
});
</script>

<template>
  <span
    ref="fieldRef"
    v-bind="fieldAttrs"
    class="select-field"
    :class="{ 'is-block': block, 'is-disabled': disabled, hidden }"
    :style="fieldStyle"
  >
    <SelectTrigger
      ref="triggerCompRef"
      :trigger-id="resolvedTriggerId"
      :label="currentLabel"
      :disabled="disabled"
      :expanded="expanded"
      :aria-label="triggerAriaLabel"
      :controls-id="controlsId"
      :active-descendant-id="activeDescendantId"
      :justify-content="justifyContent"
      :is-block="block"
      :max-width="maxWidth"
      @click="onTriggerClick"
      @keydown="onTriggerKeydown"
    />
  </span>
</template>
