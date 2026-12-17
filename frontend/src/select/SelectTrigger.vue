<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, type CSSProperties } from 'vue';

const props = defineProps<{
  field: HTMLSpanElement;
  label: string;
  disabled: boolean;
  expanded: boolean;
  ariaLabel?: string;
  controlsId?: string;
  activeDescendantId?: string;
  justifyContent?: string;
  isBlock: boolean;
  maxWidth?: string;
  onClick: (event: MouseEvent) => void;
  onKeydown: (event: KeyboardEvent) => void;
  onNodes?: (nodes: { trigger: HTMLButtonElement; labelNode: HTMLElement } | null) => void;
}>();

const triggerRef = ref<HTMLButtonElement | null>(null);
const labelRef = ref<HTMLElement | null>(null);

const triggerStyle = computed<CSSProperties>(() => ({
  width: props.isBlock ? undefined : 'auto',
  maxWidth: props.maxWidth || undefined,
  flex: props.isBlock ? undefined : '0 0 auto',
  justifyContent: props.justifyContent || undefined,
}));

onMounted(() => {
  if (triggerRef.value && labelRef.value) {
    props.onNodes?.({ trigger: triggerRef.value, labelNode: labelRef.value });
  }
});

onBeforeUnmount(() => {
  props.onNodes?.(null);
});
</script>

<template>
  <Teleport :to="field">
    <button
      ref="triggerRef"
      type="button"
      class="select-trigger"
      aria-haspopup="listbox"
      :aria-expanded="expanded ? 'true' : 'false'"
      :aria-label="ariaLabel"
      :aria-controls="controlsId"
      :aria-activedescendant="activeDescendantId"
      :disabled="disabled"
      :style="triggerStyle"
      @click.prevent="onClick"
      @keydown="onKeydown"
    >
      <span ref="labelRef" class="select-value" data-select-value>{{ label }}</span>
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
  </Teleport>
</template>
