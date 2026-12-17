<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import type { MenuPhase, SelectOptionItem } from './types';

const props = defineProps<{
  open: boolean;
  phase: MenuPhase;
  ariaLabel: string;
  options: readonly SelectOptionItem[];
  selectedValue: string;
  activeIndex: number;
  dropUp: boolean;
  onSelectIndex: (index: number) => void;
  onHoverIndex: (index: number) => void;
  onMenuNode?: (node: HTMLDivElement | null) => void;
}>();

const menuRef = ref<HTMLDivElement | null>(null);

function encodeValue(value: string): string {
  return encodeURIComponent(value);
}

function handleClick(event: MouseEvent): void {
  const target = event.target instanceof Element ? event.target : null;
  const option = target?.closest<HTMLElement>('.select-menu-option');
  if (!option || option.getAttribute('aria-disabled') === 'true') return;
  const index = Number(option.dataset.index);
  if (Number.isInteger(index)) props.onSelectIndex(index);
}

function handleMouseover(event: MouseEvent): void {
  const target = event.target instanceof Element ? event.target : null;
  const option = target?.closest<HTMLElement>('.select-menu-option');
  if (!option || option.getAttribute('aria-disabled') === 'true') return;
  const index = Number(option.dataset.index);
  if (Number.isInteger(index)) props.onHoverIndex(index);
}

onMounted(() => {
  props.onMenuNode?.(menuRef.value);
});

onBeforeUnmount(() => {
  props.onMenuNode?.(null);
});
</script>

<template>
  <Teleport to="body">
    <div
      ref="menuRef"
      id="selectMenu"
      class="select-menu"
      :class="{ 'drop-up': dropUp }"
      role="listbox"
      :hidden="!open"
      :data-state="phase || undefined"
      :aria-label="ariaLabel || '选项'"
      @pointerdown.prevent
      @click="handleClick"
      @mouseover="handleMouseover"
    >
      <div
        v-for="(option, index) in options"
        :key="`${index}:${option.value}`"
        :id="`selectMenuOption${index}`"
        class="select-menu-option"
        :class="{
          'is-selected': option.value === selectedValue,
          'is-active': index === activeIndex,
          'is-disabled': Boolean(option.disabled),
        }"
        role="option"
        :data-index="index"
        :data-value="encodeValue(option.value)"
        :data-tooltip="option.title || undefined"
        :aria-selected="option.value === selectedValue ? 'true' : 'false'"
        :aria-disabled="option.disabled ? 'true' : undefined"
      >
        <span class="select-menu-label" :data-tooltip-overflow="option.label">{{ option.label }}</span>
        <span class="select-menu-check" aria-hidden="true">
          <svg
            v-if="option.value === selectedValue"
            viewBox="0 0 24 24"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M20 6 9 17l-5-5" />
          </svg>
        </span>
      </div>
    </div>
  </Teleport>
</template>
