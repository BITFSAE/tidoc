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

const MODAL_FOCUSABLE = 'button, [href], input, select, textarea, summary, [tabindex]';
const TEXT_FIELD_TYPES = new Set([
  'text', 'number', 'email', 'url', 'tel', 'password', 'date', 'time', 'datetime-local', 'month', 'week',
]);

let frameTitleSeq = 0;

interface StandaloneMaskElement extends HTMLDivElement {
  _opener?: HTMLElement | null;
  _closeModal?: () => Promise<void> | void;
}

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

const localTitleId = `modal-frame-title-${++frameTitleSeq}`;
const resolvedTitleId = computed(() => props.titleId || localTitleId);
const isStandalone = computed(() => props.open !== undefined || props.modelValue !== undefined);
const isOpen = computed(() => (props.open !== undefined ? props.open : Boolean(props.modelValue)));
const actions = computed(() => (props.headerActions || []).filter(Boolean));
const closeIconHtml = typeof CLOSE_ICON !== 'undefined'
  ? CLOSE_ICON
  : '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>';

const maskRef = ref<StandaloneMaskElement | null>(null);
const boxRef = ref<HTMLDivElement | null>(null);
const headActionsRef = ref<HTMLDivElement | null>(null);
const closeBtnRef = ref<HTMLButtonElement | null>(null);
const bodyRef = ref<HTMLDivElement | null>(null);
const footRef = ref<HTMLDivElement | null>(null);
const bodyComponentRef = ref<unknown>(null);

let opener: HTMLElement | null = null;
let wasTopOnClose = false;
let asking = false;
let pressedOnMask = false;

const teleportTarget = computed(() => (
  typeof document !== 'undefined' && document.getElementById('modalRoot') ? '#modalRoot' : 'body'
));

function isNodeFocusable(node: HTMLElement & { disabled?: boolean }): boolean {
  return !node.disabled
    && node.tabIndex >= 0
    && !node.closest('[hidden], [inert]')
    && node.getClientRects().length > 0;
}

function setElementInert(node: HTMLElement, inert: boolean): void {
  const el = node as HTMLElement & { inert: boolean };
  if (el.inert !== inert) el.inert = inert;
  if (typeof HTMLElement !== 'undefined' && !('inert' in HTMLElement.prototype)) {
    node.toggleAttribute('inert', inert);
  }
}

function syncStandaloneLayers(excluding?: Element | null): void {
  if (typeof document === 'undefined') return;
  const root = document.getElementById('modalRoot');
  const rawMasks = root
    ? [...root.children]
    : [...document.querySelectorAll('.modal-mask')];
  const masks = rawMasks.filter((node): node is HTMLElement => node instanceof HTMLElement && node !== excluding);
  masks.forEach((mask, index) => {
    setElementInert(mask, index < masks.length - 1);
    mask.style.zIndex = String(51 + index);
  });
  const app = document.getElementById('app');
  if (app) setElementInert(app, masks.length > 0);
}

function isTopMask(mask: HTMLElement | null): boolean {
  if (!mask || !mask.isConnected) return false;
  const root = document.getElementById('modalRoot');
  if (root) return root.lastElementChild === mask;
  const all = [...document.querySelectorAll('.modal-mask')];
  return all[all.length - 1] === mask;
}

function focusInitialControl(): void {
  const box = boxRef.value;
  const bodyEl = bodyRef.value;
  if (!box || !bodyEl) return;
  box.focus({ preventScroll: true });
  const firstControl = [...bodyEl.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE)].find(isNodeFocusable);
  if (
    firstControl instanceof HTMLTextAreaElement
    || (firstControl instanceof HTMLInputElement && TEXT_FIELD_TYPES.has(firstControl.type))
  ) {
    firstControl.focus({ preventScroll: true });
    try {
      firstControl.setSelectionRange(firstControl.value.length, firstControl.value.length);
    } catch {
      // number、date 没有光标位置
    }
  }
}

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

async function requestClose(): Promise<void> {
  if (!isStandalone.value) {
    props.onRequestClose?.();
    return;
  }
  if (!isOpen.value || asking) return;
  asking = true;
  try {
    if (props.guard && !(await props.guard())) return;
  } finally {
    asking = false;
  }
  props.onRequestClose?.();
  emit('update:modelValue', false);
  emit('update:open', false);
  emit('close');
}

function onMaskMousedown(e: MouseEvent): void {
  pressedOnMask = e.target === maskRef.value;
}

function onMaskClick(e: MouseEvent): void {
  const direct = props.closeOnBackdrop && pressedOnMask && e.target === maskRef.value;
  pressedOnMask = false;
  if (direct) void requestClose();
}

function onMaskKeydown(e: KeyboardEvent): void {
  const box = boxRef.value;
  const foot = footRef.value;
  const mask = maskRef.value;
  if (!box || !mask) return;

  if (e.key === 'Escape') {
    if (props.closeOnEsc && !e.defaultPrevented) {
      e.preventDefault();
      e.stopPropagation();
      void requestClose();
    }
    return;
  }

  if (e.key === 'Tab') {
    const items = [...box.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE)].filter(isNodeFocusable);
    if (!items.length) {
      e.preventDefault();
      box.focus();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const current = document.activeElement;
    if (e.shiftKey && (current === first || current === box)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && current === last) {
      e.preventDefault();
      first.focus();
    }
    return;
  }

  if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || e.repeat || e.altKey || e.shiftKey) return;
  const target = e.target;
  const multiline = target instanceof HTMLTextAreaElement;
  const singleLine = target instanceof HTMLInputElement && TEXT_FIELD_TYPES.has(target.type);
  const onFrame = target === box || target === mask;
  const buttons = foot ? [...foot.querySelectorAll('button')] : [];
  if (multiline ? !(e.ctrlKey || e.metaKey) : !(singleLine || (onFrame && (props.compact || buttons.length === 1)))) return;
  const primary = buttons.filter((b) => !b.disabled && b.classList.contains('primary')).pop();
  const lone = onFrame && buttons.length === 1 && !buttons[0].disabled && !buttons[0].classList.contains('danger')
    ? buttons[0]
    : null;
  const button = primary || lone;
  if (!button) return;
  e.preventDefault();
  button.click();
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
              ref: (el: unknown) => {
                maskRef.value = el instanceof HTMLElement ? (el as StandaloneMaskElement) : null;
              },
              class: 'modal-mask',
              'data-modal-key': props.modalKey || undefined,
              onMousedown: onMaskMousedown,
              onClick: onMaskClick,
              onKeydown: onMaskKeydown,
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
    if (next && !prev && isStandalone.value && typeof document !== 'undefined') {
      const active = document.activeElement;
      opener = active instanceof HTMLElement && active !== document.body ? active : null;
    }
  },
  { flush: 'sync', immediate: true },
);

watch(
  isOpen,
  (next, prev) => {
    if (!next && prev && isStandalone.value) {
      wasTopOnClose = isTopMask(maskRef.value);
    }
  },
  { flush: 'pre' },
);

watch(
  [isOpen, maskRef],
  ([nextOpen, mask], [prevOpen]) => {
    if (!isStandalone.value) return;
    if (nextOpen && mask) {
      mask._opener = opener;
      mask._closeModal = requestClose;
      syncStandaloneLayers();
      attachDomNodes();
      if (bodyRef.value) {
        window.TidocSelect?.enhanceSelects?.(bodyRef.value);
      }
      focusInitialControl();
      return;
    }
    if (!nextOpen && prevOpen) {
      window.TidocSelect?.close?.();
      window.TidocSelect?.prune?.();
      syncStandaloneLayers();
      if (wasTopOnClose && opener?.isConnected) {
        opener.focus({ preventScroll: true });
      }
      wasTopOnClose = false;
      opener = null;
    }
  },
  { flush: 'post', immediate: true },
);

onBeforeUnmount(() => {
  if (!isStandalone.value || !isOpen.value) return;
  const currentMask = maskRef.value;
  const wasTop = isTopMask(currentMask);
  const restore = opener;
  opener = null;
  window.TidocSelect?.close?.();
  syncStandaloneLayers(currentMask);
  window.TidocSelect?.prune?.();
  if (wasTop && restore?.isConnected) {
    restore.focus({ preventScroll: true });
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
