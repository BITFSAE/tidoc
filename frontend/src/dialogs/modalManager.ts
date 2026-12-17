import { closeMenu, isMenuOpen } from '../select/controller';

export const MODAL_FOCUSABLE = 'button, [href], input, select, textarea, summary, [tabindex]';
// 回车可以提交的单行输入类型；搜索框、复选框、文件框等不算。
export const TEXT_FIELD_TYPES = new Set([
  'text', 'number', 'email', 'url', 'tel', 'password', 'date', 'time', 'datetime-local', 'month', 'week',
]);
export const MODAL_BASE_Z = 51;

let titleSequence = 0;

export interface ModalApi {
  body: HTMLElement;
  mask: HTMLElement;
  foot: HTMLElement;
  close(): void;
  requestClose(): Promise<void>;
  getBodyComponent?<T = unknown>(): T | null;
}

export interface ModalMaskElement extends HTMLElement {
  _opener?: HTMLElement | null;
  _api?: ModalApi;
  _closeModal?: () => Promise<void> | void;
  _onResume?: (closed: HTMLElement) => Promise<void> | void;
}

export interface ModalMaskBehavior {
  getBox: () => HTMLElement | null;
  getFoot: () => HTMLElement | null;
  isCompact?: () => boolean;
  closeOnBackdrop?: () => boolean;
  closeOnEsc?: () => boolean;
  requestClose: () => Promise<void> | void;
}

export function nextModalTitleId(prefix = 'modal-title-'): string {
  return `${prefix}${++titleSequence}`;
}

export function getModalRoot(): HTMLElement | null {
  return typeof document !== 'undefined' ? document.getElementById('modalRoot') : null;
}

export function isFocusable(node: HTMLElement & { disabled?: boolean }): boolean {
  return !node.disabled
    && node.tabIndex >= 0
    && !node.closest('[hidden], [inert]')
    && node.getClientRects().length > 0;
}

export function setElementInert(node: HTMLElement, inert: boolean): void {
  if (node.inert !== inert) node.inert = inert;
  if (typeof HTMLElement !== 'undefined' && !('inert' in HTMLElement.prototype)) {
    node.toggleAttribute('inert', inert);
  }
}

export function getModalMasks(excluding?: Element | null): ModalMaskElement[] {
  if (typeof document === 'undefined') return [];
  const root = getModalRoot();
  const raw = root ? [...root.children] : [...document.querySelectorAll('.modal-mask')];
  return raw.filter((node): node is ModalMaskElement => (
    node instanceof HTMLElement
    && node !== excluding
    && !node.classList.contains('is-leaving')
  ));
}

export function getTopModalMask(excluding?: Element | null): ModalMaskElement | null {
  const masks = getModalMasks(excluding);
  return masks.length ? masks[masks.length - 1] : null;
}

export function isTopModalMask(mask: Element | null | undefined): boolean {
  return Boolean(mask && mask.isConnected && getTopModalMask() === mask);
}

export function findModalByKey(key: string): ModalMaskElement | null {
  if (!key) return null;
  return getModalMasks().find((mask) => mask.dataset.modalKey === key) ?? null;
}

// 只有最上层弹窗可交互：下层弹窗和主界面设为 inert，键盘焦点和点击都不会漏到后面。
export function syncModalLayers(excluding?: Element | null): void {
  if (typeof document === 'undefined') return;
  const masks = getModalMasks(excluding);
  masks.forEach((mask, index) => {
    setElementInert(mask, index < masks.length - 1);
    mask.style.zIndex = String(MODAL_BASE_Z + index);
  });
  const app = document.getElementById('app');
  if (app) setElementInert(app, masks.length > 0);
}

export function captureOpener(replace?: ModalMaskElement | null): HTMLElement | null {
  if (replace?._opener) return replace._opener;
  if (typeof document === 'undefined') return null;
  const active = document.activeElement;
  return active instanceof HTMLElement && active !== document.body ? active : null;
}

export function restoreOpenerFocus(mask: ModalMaskElement | null | undefined): void {
  const restore = mask?._opener;
  if (restore?.isConnected) restore.focus({ preventScroll: true });
}

export function focusModalBox(mask: Element | null | undefined): void {
  const box = mask?.querySelector('.modal');
  if (box instanceof HTMLElement) box.focus({ preventScroll: true });
}

// 内容从文本框开始的窗口，直接把光标放进去，打开就能输入；以下拉或按钮开头的窗口保持焦点在窗口上。
export function focusInitialControl(box: HTMLElement | null, bodyEl: HTMLElement | null): void {
  if (!box || !bodyEl) return;
  box.focus({ preventScroll: true });
  const firstControl = [...bodyEl.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE)].find(isFocusable);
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

export function closeOpenSelectMenu(restoreFocus = false): boolean {
  if (!isMenuOpen()) return false;
  closeMenu({ restoreFocus });
  return true;
}

export function createModalCloseGuard(
  canRequest: () => boolean,
  getGuard: () => (() => boolean | Promise<boolean>) | undefined,
  onAllow: () => void,
): () => Promise<void> {
  let asking = false;
  return async () => {
    if (!canRequest() || asking) return;
    asking = true;
    try {
      const guard = getGuard();
      if (guard && !(await guard())) return;
    } finally {
      asking = false;
    }
    onAllow();
  };
}

function trapModalTab(e: KeyboardEvent, box: HTMLElement): void {
  const items = [...box.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE)].filter(isFocusable);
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
}

// Enter 等于点默认按钮（页脚最右边的主按钮；只有一个按钮的提示窗口就是它）。
// 在单行输入框里回车，或在简单窗口里直接回车时生效；按钮、下拉里的回车保持原样，
// 多行文本框里回车是换行，Ctrl/Cmd + Enter 才提交；输入法组字时的回车只确认文字。
function handleModalEnter(
  e: KeyboardEvent,
  mask: HTMLElement,
  box: HTMLElement,
  foot: HTMLElement | null,
  compact: boolean,
): void {
  if (e.defaultPrevented || e.isComposing || e.repeat || e.altKey || e.shiftKey) return;
  const target = e.target;
  const multiline = target instanceof HTMLTextAreaElement;
  const singleLine = target instanceof HTMLInputElement && TEXT_FIELD_TYPES.has(target.type);
  const onFrame = target === box || target === mask;
  const buttons = foot ? [...foot.querySelectorAll('button')] : [];
  if (multiline ? !(e.ctrlKey || e.metaKey) : !(singleLine || (onFrame && (compact || buttons.length === 1)))) return;
  const primary = buttons.filter((b) => !b.disabled && b.classList.contains('primary')).pop();
  const lone = onFrame && buttons.length === 1 && !buttons[0].disabled && !buttons[0].classList.contains('danger')
    ? buttons[0]
    : null;
  const button = primary || lone;
  if (!button) return;
  e.preventDefault();
  button.click();
}

export function bindModalMask(mask: ModalMaskElement, behavior: ModalMaskBehavior): () => void {
  let pressedOnMask = false;

  const onMousedown = (e: MouseEvent) => {
    pressedOnMask = e.target === mask;
  };

  // 只有按下和松开都落在遮罩上才算"点遮罩关闭"；在弹窗里选文字拖到遮罩上松手不应关闭。
  const onClick = (e: MouseEvent) => {
    const allowBackdrop = behavior.closeOnBackdrop ? behavior.closeOnBackdrop() : true;
    const direct = allowBackdrop
      && pressedOnMask
      && e.target === mask
      && !mask.classList.contains('is-deferred');
    pressedOnMask = false;
    if (direct) void behavior.requestClose();
  };

  const onKeydown = (e: KeyboardEvent) => {
    const box = behavior.getBox();
    if (!box) return;

    if (e.key === 'Escape') {
      if (closeOpenSelectMenu(true)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const allowEsc = behavior.closeOnEsc ? behavior.closeOnEsc() : true;
      if (allowEsc && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        void behavior.requestClose();
      }
      return;
    }

    if (e.key === 'Tab') {
      trapModalTab(e, box);
      return;
    }

    if (e.key === 'Enter') {
      handleModalEnter(e, mask, box, behavior.getFoot(), Boolean(behavior.isCompact?.()));
    }
  };

  mask._closeModal = () => {
    if (closeOpenSelectMenu(true)) return;
    if (behavior.closeOnEsc && !behavior.closeOnEsc()) return;
    return behavior.requestClose();
  };

  mask.addEventListener('mousedown', onMousedown);
  mask.addEventListener('click', onClick);
  mask.addEventListener('keydown', onKeydown);

  return () => {
    mask.removeEventListener('mousedown', onMousedown);
    mask.removeEventListener('click', onClick);
    mask.removeEventListener('keydown', onKeydown);
    delete mask._closeModal;
  };
}
