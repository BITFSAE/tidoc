<script setup lang="ts">
import {
  Teleport,
  computed,
  defineComponent,
  h,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type Component,
} from 'vue';
import { CLOSE_ICON } from '../workspace/common';
import {
  bindModalMask,
  captureOpener,
  closeOpenSelectMenu,
  createModalCloseGuard,
  focusInitialControl,
  getModalRoot,
  isTopModalMask,
  nextModalTitleId,
  restoreOpenerFocus,
  syncModalLayers,
  type ModalMaskElement,
} from './modalManager';

const props = withDefaults(defineProps<{
  title: string;
  subhead?: string;
  titleChip?: { cls: string; text: string };
  titleId?: string;
  wide?: boolean;
  compact?: boolean;
  headerActions?: HTMLElement[];
  body?: HTMLElement | string;
  bodyComponent?: Component;
  bodyProps?: Record<string, unknown>;
  footer?: HTMLElement[];
  onRequestClose?: () => void;
  modelValue?: boolean;
  open?: boolean;
  closeOnBackdrop?: boolean;
  closeOnEsc?: boolean;
  guard?: () => boolean | Promise<boolean>;
  modalKey?: string;
}>(), {
  modelValue: undefined,
  open: undefined,
  closeOnBackdrop: true,
  closeOnEsc: true,
});

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  'update:open': [value: boolean];
  close: [];
}>();

const localTitleId = nextModalTitleId('modal-frame-title-');
const resolvedTitleId = computed(() => props.titleId || localTitleId);
const isStandalone = computed(() => props.open !== undefined || props.modelValue !== undefined);
const isOpen = computed(() => (props.open !== undefined ? props.open : Boolean(props.modelValue)));
const actions = computed(() => (props.headerActions || []).filter(Boolean));
const closeIconHtml = typeof CLOSE_ICON !== 'undefined'
  ? CLOSE_ICON
  : '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>';

const maskRef = ref<ModalMaskElement | null>(null);
const boxRef = ref<HTMLDivElement | null>(null);
const headActionsRef = ref<HTMLDivElement | null>(null);
const closeBtnRef = ref<HTMLButtonElement | null>(null);
const bodyRef = ref<HTMLDivElement | null>(null);
const footRef = ref<HTMLDivElement | null>(null);
const bodyComponentRef = ref<unknown>(null);

let opener: HTMLElement | null = null;
let wasTopOnClose = false;
let activeMask: ModalMaskElement | null = null;

const teleportTarget = computed(() => (getModalRoot() ? '#modalRoot' : 'body'));

function attachDomNodes(): void {
  if (actions.value.length && headActionsRef.value && closeBtnRef.value) {
    for (const node of actions.value) {
      if (node.parentNode !== headActionsRef.value) {
        headActionsRef.value.insertBefore(node, closeBtnRef.value);
      }
    }
  }
  if (bodyRef.value && props.body != null && typeof props.body !== 'string' && !props.bodyComponent) {
    if (props.body.parentNode !== bodyRef.value) {
      bodyRef.value.appendChild(props.body);
    }
  }
  if (footRef.value && props.footer?.length) {
    for (const button of props.footer) {
      if (button.parentNode !== footRef.value) {
        footRef.value.appendChild(button);
      }
    }
  }
}

const runStandaloneClose = createModalCloseGuard(
  () => isStandalone.value && isOpen.value,
  () => props.guard,
  () => {
    props.onRequestClose?.();
    emit('update:modelValue', false);
    emit('update:open', false);
    emit('close');
  },
);

async function requestClose(): Promise<void> {
  if (!isStandalone.value) {
    props.onRequestClose?.();
    return;
  }
  await runStandaloneClose();
}

const ModalHost = defineComponent({
  setup(_, { slots }) {
    return () => {
      if (!isStandalone.value) return slots.default?.();
      if (!isOpen.value) return null;
      return h(
        Teleport,
        { to: teleportTarget.value },
        [
          h(
            'div',
            {
              ref: (node: unknown) => {
                maskRef.value = node instanceof HTMLElement ? (node as ModalMaskElement) : null;
              },
              class: 'modal-mask',
              'data-modal-key': props.modalKey || undefined,
            },
            slots.default?.(),
          ),
        ],
      );
    };
  },
});

onMounted(attachDomNodes);

watch([headActionsRef, bodyRef, footRef], attachDomNodes, { flush: 'post' });

watch(
  isOpen,
  (next, prev) => {
    if (next && !prev && isStandalone.value) {
      opener = captureOpener();
    }
  },
  { flush: 'sync', immediate: true },
);

watch(
  isOpen,
  (next, prev) => {
    if (!next && prev && isStandalone.value) {
      wasTopOnClose = isTopModalMask(maskRef.value);
    }
  },
  { flush: 'pre' },
);

watch(
  maskRef,
  (mask, prevMask, onCleanup) => {
    if (!isStandalone.value) return;
    if (mask) {
      activeMask = mask;
      mask._opener = opener;
      const unbind = bindModalMask(mask, {
        getBox: () => boxRef.value,
        getFoot: () => footRef.value,
        isCompact: () => Boolean(props.compact),
        closeOnBackdrop: () => props.closeOnBackdrop,
        closeOnEsc: () => props.closeOnEsc,
        requestClose,
      });
      onCleanup(unbind);
      syncModalLayers();
      attachDomNodes();
      closeOpenSelectMenu(false);
      focusInitialControl(boxRef.value, bodyRef.value);
      return;
    }
    if (prevMask && activeMask === prevMask) {
      activeMask = null;
      if (wasTopOnClose) closeOpenSelectMenu(false);
      syncModalLayers();
      if (wasTopOnClose) restoreOpenerFocus(prevMask);
      wasTopOnClose = false;
      opener = null;
    }
  },
  { flush: 'post', immediate: true },
);

onBeforeUnmount(() => {
  const currentMask = activeMask;
  activeMask = null;
  if (!isStandalone.value || !currentMask) return;
  const wasTop = isTopModalMask(currentMask);
  if (wasTop) closeOpenSelectMenu(false);
  syncModalLayers(currentMask.isConnected ? currentMask : undefined);
  if (wasTop) restoreOpenerFocus(currentMask);
  wasTopOnClose = false;
  opener = null;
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

function getBodyComponent<T = unknown>(): T | null {
  return (bodyComponentRef.value as T | null) ?? null;
}

defineExpose({ getElements, getBodyComponent, requestClose });
</script>

<template>
  <ModalHost>
    <div
      ref="boxRef"
      :class="['modal', wide ? 'wide' : compact ? 'compact' : '']"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="resolvedTitleId"
      tabindex="-1"
    >
      <div class="modal-head">
        <div class="modal-title-row">
          <span v-if="titleChip" :class="['title-chip', 'lg', titleChip.cls]">{{ titleChip.text }}</span>
          <div class="modal-title-copy">
            <h2 :id="resolvedTitleId">{{ title }}</h2>
            <div v-if="subhead" class="modal-subhead">{{ subhead }}</div>
          </div>
        </div>
        <div ref="headActionsRef" class="modal-head-actions">
          <slot name="header-actions" />
          <button
            ref="closeBtnRef"
            type="button"
            class="modal-close"
            aria-label="关闭"
            @click="requestClose"
            v-html="closeIconHtml"
          />
        </div>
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
        <component :is="bodyComponent" v-if="bodyComponent" ref="bodyComponentRef" v-bind="bodyProps" />
        <slot v-else />
      </div>
      <div ref="footRef" class="modal-foot">
        <slot name="footer" />
      </div>
    </div>
  </ModalHost>
</template>
