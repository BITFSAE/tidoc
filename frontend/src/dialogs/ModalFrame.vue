<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { CLOSE_ICON } from '../workspace/common';

const props = defineProps<{
  title: string;
  subhead?: string;
  titleChip?: { cls: string; text: string };
  titleId: string;
  wide?: boolean;
  compact?: boolean;
  headerActions?: HTMLElement[];
  body?: HTMLElement | string;
  footer?: HTMLElement[];
  onRequestClose?: () => void;
}>();

const boxRef = ref<HTMLDivElement | null>(null);
const headActionsRef = ref<HTMLDivElement | null>(null);
const closeBtnRef = ref<HTMLButtonElement | null>(null);
const bodyRef = ref<HTMLDivElement | null>(null);
const footRef = ref<HTMLDivElement | null>(null);

const actions = (props.headerActions || []).filter(Boolean);

function handleCloseClick(): void {
  props.onRequestClose?.();
}

onMounted(() => {
  if (actions.length && headActionsRef.value && closeBtnRef.value) {
    for (const node of actions) {
      headActionsRef.value.insertBefore(node, closeBtnRef.value);
    }
  }
  if (bodyRef.value && props.body != null && typeof props.body !== 'string') {
    bodyRef.value.appendChild(props.body);
  }
  if (footRef.value && props.footer?.length) {
    for (const button of props.footer) {
      footRef.value.appendChild(button);
    }
  }
});

function getElements(): {
  box: HTMLDivElement | null;
  body: HTMLDivElement | null;
  foot: HTMLDivElement | null;
} {
  return {
    box: boxRef.value,
    body: bodyRef.value,
    foot: footRef.value,
  };
}

defineExpose({ getElements });
</script>

<template>
  <div
    ref="boxRef"
    :class="['modal', wide ? 'wide' : compact ? 'compact' : '']"
    role="dialog"
    aria-modal="true"
    :aria-labelledby="titleId"
    tabindex="-1"
  >
    <div class="modal-head">
      <div class="modal-title-row">
        <span v-if="titleChip" :class="['title-chip', 'lg', titleChip.cls]">{{ titleChip.text }}</span>
        <div class="modal-title-copy">
          <h2 :id="titleId">{{ title }}</h2>
          <div v-if="subhead" class="modal-subhead">{{ subhead }}</div>
        </div>
      </div>
      <div v-if="actions.length" ref="headActionsRef" class="modal-head-actions">
        <button
          ref="closeBtnRef"
          type="button"
          class="modal-close"
          aria-label="关闭"
          @click="handleCloseClick"
          v-html="CLOSE_ICON"
        />
      </div>
      <button
        v-else
        ref="closeBtnRef"
        type="button"
        class="modal-close"
        aria-label="关闭"
        @click="handleCloseClick"
        v-html="CLOSE_ICON"
      />
    </div>
    <div
      v-if="typeof body === 'string'"
      ref="bodyRef"
      class="modal-body"
      v-html="body"
    />
    <div
      v-else
      ref="bodyRef"
      class="modal-body"
    >
      <slot />
    </div>
    <div ref="footRef" class="modal-foot">
      <slot name="footer" />
    </div>
  </div>
</template>
