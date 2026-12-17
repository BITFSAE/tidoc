import type { Component } from 'vue';
import { mountVue } from '../mount';
import ModalFrame from '../dialogs/ModalFrame.vue';
import ConfirmDialog from '../dialogs/ConfirmDialog.vue';
import ModalLoadingBody from '../dialogs/ModalLoadingBody.vue';
import { $, el, esc } from './common';
import { handleSecondaryLaunch, enhanceNativeSelects } from './startup';

// ------------------------------------------------------------------ 通用弹层
export let modalSequence = 0;
export const MODAL_FOCUSABLE = 'button, [href], input, select, textarea, summary, [tabindex]';
// 回车可以提交的单行输入类型；搜索框、复选框、文件框等不算。
export const TEXT_FIELD_TYPES = new Set(['text', 'number', 'email', 'url', 'tel', 'password', 'date', 'time', 'datetime-local', 'month', 'week']);

export const isFocusable = (node: HTMLElement & { disabled?: boolean }) => !node.disabled && node.tabIndex >= 0
  && !node.closest('[hidden], [inert]') && node.getClientRects().length > 0;
export const findModalByKey = (key: string) => $(`#modalRoot [data-modal-key="${key}"]`);

export interface ModalMaskElement extends HTMLElement {
  _opener?: HTMLElement | null;
  _api?: ModalApi;
  _closeModal?: () => Promise<void> | void;
  _onResume?: (closed: HTMLElement) => Promise<void> | void;
}

interface ModalFrameExposed {
  getElements: () => {
    box: HTMLDivElement | null;
    body: HTMLDivElement | null;
    foot: HTMLDivElement | null;
  };
  getBodyComponent?: <T = unknown>() => T | null;
}

function setElementInert(node: HTMLElement, inert: boolean): void {
  if (node.inert !== inert) node.inert = inert;
  if (typeof HTMLElement !== 'undefined' && !('inert' in HTMLElement.prototype)) {
    node.toggleAttribute('inert', inert);
  }
}

// 只有最上层弹窗可交互：下层弹窗和主界面设为 inert，键盘焦点和点击都不会漏到后面。
export function syncModalLayers() {
  const root = $('#modalRoot') as HTMLElement | null;
  const masks = [...(root?.children || [])] as ModalMaskElement[];
  masks.forEach((mask, index) => {
    setElementInert(mask, index < masks.length - 1);
    mask.style.zIndex = String(51 + index);
  });
  const app = $('#app') as HTMLElement | null;
  if (app) setElementInert(app, masks.length > 0);
}

/*
 * 选项：
 * - key：同一 key 的弹窗同时只开一个，重复打开时聚焦已有的并返回它。
 * - guard：用户主动关闭（关闭按钮、点遮罩、Esc）前的确认，返回 false 则不关；程序调用 close() 不受影响。
 * - transient：临时确认类弹窗，关闭后不触发下层弹窗的 _onResume。
 * - replace：就地替换同类弹窗（刷新用），跳过入场动画并沿用原弹窗的焦点归还目标。
 * 下层弹窗可设置 mask._onResume，在上层弹窗关闭、它重新成为最上层时被调用。
 */
export interface ModalApi {
  body: HTMLElement;
  mask: HTMLElement;
  foot: HTMLElement;
  close(): void;
  requestClose(): Promise<void>;
  getBodyComponent?<T = unknown>(): T | null;
}

interface ModalOptions {
  title: string;
  subhead?: string;
  titleChip?: { cls: string; text: string };
  headerActions?: HTMLElement[];
  body?: HTMLElement | string;
  bodyComponent?: Component;
  bodyProps?: Record<string, unknown>;
  footer?: HTMLElement[];
  wide?: boolean;
  compact?: boolean;
  onClose?: () => void;
  key?: string;
  guard?: () => boolean | Promise<boolean>;
  transient?: boolean;
  replace?: ModalMaskElement;
}

export function modal({ title, subhead, titleChip, headerActions = [], body, bodyComponent, bodyProps, footer, wide, compact, onClose, key, guard, transient, replace }: ModalOptions): ModalApi {
  const existing = key && !replace ? (findModalByKey(key) as ModalMaskElement | null) : null;
  if (existing && existing._api) {
    ($('.modal', existing) as HTMLElement | null)?.focus({ preventScroll: true });
    return existing._api;
  }
  // 替换已显示的加载窗口时，新窗口从它当前的高度和透明度接着过渡，而不是先消失再弹出。
  const replacedBox = replace?.isConnected && !replace.classList.contains('is-deferred')
    ? ($('.modal', replace) as HTMLElement | null)
    : null;
  const from = replace && replacedBox ? {
    // 布局尺寸不受入场缩放影响，宽度比较和高度过渡都按它计算。
    width: replacedBox.offsetWidth,
    height: replacedBox.offsetHeight,
    opacity: Number(getComputedStyle(replacedBox).opacity),
    transform: getComputedStyle(replacedBox).transform,
    scrim: Number(getComputedStyle(replace).opacity),
  } : null;
  const mask = el('div', 'modal-mask' + (from ? ' is-replacing' : '')) as ModalMaskElement;
  const titleId = 'modal-title-' + (++modalSequence);
  if (key) mask.dataset.modalKey = key;

  // 记住打开前的焦点位置，关闭后归还；就地替换时沿用原弹窗的归还目标。
  const active = document.activeElement;
  const opener = replace?._opener || (active instanceof HTMLElement && active !== document.body ? active : null);
  mask._opener = opener;

  let closed = false;
  let asking = false;
  let unmountFrame: () => void = () => {};
  const close = () => {
    if (closed) return;
    closed = true;
    const root = $('#modalRoot') as HTMLElement | null;
    const wasTop = root?.lastChild === mask;
    if (wasTop) fadeOutModal(mask);
    mask.remove();
    window.TidocSelect?.prune();
    syncModalLayers();
    const top = (root?.lastChild || null) as ModalMaskElement | null;
    if (wasTop) {
      const restore = mask._opener;
      if (restore?.isConnected) restore.focus({ preventScroll: true });
      if (top && !transient) setTimeout(() => {
        if (top.isConnected) top._onResume?.(mask);
      }, 0);
    }
    try {
      if (onClose) onClose();
    } finally {
      unmountFrame();
    }
    if (!top) setTimeout(() => handleSecondaryLaunch(), 0);
  };
  const requestClose = async () => {
    if (closed || asking) return;
    asking = true;
    try { if (guard && !(await guard())) return; } finally { asking = false; }
    close();
  };

  const mounted = mountVue<ModalFrameExposed>(mask, ModalFrame, {
    title,
    subhead,
    titleChip,
    titleId,
    wide,
    compact,
    headerActions,
    body,
    bodyComponent,
    bodyProps,
    footer,
    onRequestClose: () => { void requestClose(); },
  });
  unmountFrame = mounted.unmount;
  const { box, body: bodyEl, foot } = mounted.instance.getElements();
  if (!box || !bodyEl || !foot) {
    unmountFrame();
    throw new Error('ModalFrame failed to mount');
  }

  // 就地替换时插回原来的层级位置，不能盖到之后才打开的子页面上面。
  if (replace?.isConnected) {
    replace.after(mask);
    // 被替换的窗口在关闭前不再参与绘制，避免两层遮罩叠在一起变暗。
    replace.classList.add('is-replaced');
  } else {
    ($('#modalRoot') as HTMLElement | null)?.appendChild(mask);
  }
  syncModalLayers();
  if (from) continueModalTransition(mask, box, bodyEl, from);

  mask._closeModal = requestClose;
  // 只有按下和松开都落在遮罩上才算"点遮罩关闭"；在弹窗里选文字拖到遮罩上松手不应关闭。
  let pressedOnMask = false;
  mask.addEventListener('mousedown', (e: MouseEvent) => { pressedOnMask = e.target === mask; });
  mask.addEventListener('click', (e: MouseEvent) => {
    // 尚未显示的加载窗口是透明的，误点不应取消正在进行的打开。
    const direct = pressedOnMask && e.target === mask && !mask.classList.contains('is-deferred');
    pressedOnMask = false;
    if (direct) void requestClose();
  });
  // 焦点留在最上层弹窗内循环。
  mask.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key !== 'Tab') return;
    const items = [...box.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE)].filter(isFocusable);
    if (!items.length) { e.preventDefault(); box.focus(); return; }
    const first = items[0], last = items[items.length - 1], current = document.activeElement;
    if (e.shiftKey && (current === first || current === box)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && current === last) { e.preventDefault(); first.focus(); }
  });
  // Enter 等于点默认按钮（页脚最右边的主按钮；只有一个按钮的提示窗口就是它）。
  // 在单行输入框里回车，或在简单窗口里直接回车时生效；按钮、下拉里的回车保持原样，
  // 多行文本框里回车是换行，Ctrl/Cmd + Enter 才提交；输入法组字时的回车只确认文字。
  mask.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || e.repeat || e.altKey || e.shiftKey) return;
    const target = e.target;
    const multiline = target instanceof HTMLTextAreaElement;
    const singleLine = target instanceof HTMLInputElement && TEXT_FIELD_TYPES.has(target.type);
    const onFrame = target === box || target === mask;
    const buttons = [...foot.querySelectorAll('button')];
    if (multiline ? !(e.ctrlKey || e.metaKey) : !(singleLine || (onFrame && (compact || buttons.length === 1)))) return;
    const primary = buttons.filter((b) => !b.disabled && b.classList.contains('primary')).pop();
    const lone = onFrame && buttons.length === 1 && !buttons[0].disabled && !buttons[0].classList.contains('danger')
      ? buttons[0] : null;
    const button = primary || lone;
    if (!button) return;
    e.preventDefault();
    button.click();
  });
  // 弹窗里的下拉是 innerHTML 直接生成的，创建后统一接入自绘组件
  enhanceNativeSelects(bodyEl);
  box.focus({ preventScroll: true });
  // 内容从文本框开始的窗口，直接把光标放进去，打开就能输入；以下拉或按钮开头的窗口保持焦点在窗口上。
  const firstControl = [...bodyEl.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE)].find(isFocusable);
  if (firstControl instanceof HTMLTextAreaElement
      || (firstControl instanceof HTMLInputElement && TEXT_FIELD_TYPES.has(firstControl.type))) {
    firstControl.focus({ preventScroll: true });
    try { firstControl.setSelectionRange(firstControl.value.length, firstControl.value.length); } catch (e) { /* number、date 没有光标位置 */ }
  }
  const api: ModalApi = {
    mask,
    body: bodyEl,
    close,
    requestClose,
    foot,
    getBodyComponent: <T = unknown>() => mounted.instance.getBodyComponent?.<T>() ?? null,
  };
  mask._api = api;
  return api;
}

// 确认弹窗：代替原生 confirm()，样式与键盘行为和其他弹窗一致。危险操作默认聚焦"取消"，避免回车误确认。
export function confirmDialog({ title, message, confirmText = '确定', cancelText = '取消', danger = false }: {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let decided = false;
    let dialog!: ModalApi;
    const finish = (value: boolean) => {
      if (decided) return;
      decided = true;
      dialog.close();
      resolve(value);
    };
    const cancelBtn = mkBtn(cancelText, 'ghost', () => finish(false));
    const okBtn = mkBtn(confirmText, danger ? 'danger' : 'primary', () => finish(true));
    dialog = modal({
      title,
      compact: true,
      bodyComponent: ConfirmDialog,
      bodyProps: { message },
      transient: true,
      onClose: () => finish(false),
      footer: [cancelBtn, okBtn],
    });
    (danger ? cancelBtn : okBtn).focus();
  });
}

// 同一类弹窗在加载期间或已打开时不再重复打开（连点按钮、快捷键重复触发）。
// 加载窗口先以透明状态占住层级（防止重复打开、挡住背后的误操作），100 ms 内加载完成就直接显示
// 最终窗口；更慢时才显示与最终窗口同宽的加载窗口，内容到达后由 modal() 平滑过渡过去。
export const MODAL_LOADING_DELAY = 100;
export async function openOnce<T>(
  key: string,
  open: (pending: ModalApi) => T | Promise<T>,
  title = '正在打开…',
  { wide = false, compact = false } = {},
): Promise<Awaited<T> | undefined> {
  const existing = findModalByKey(key);
  if (existing) {
    ($('.modal', existing) as HTMLElement | null)?.focus({ preventScroll: true });
    return undefined;
  }
  let pending!: ModalApi;
  pending = modal({
    title,
    key,
    bodyComponent: ModalLoadingBody,
    bodyProps: { wide },
    wide,
    compact,
    footer: [mkBtn('关闭', 'ghost', () => pending.close())],
  });
  pending.mask.classList.add('is-deferred');
  const reveal = setTimeout(() => pending.mask.classList.remove('is-deferred'), MODAL_LOADING_DELAY);
  try { return await open(pending); } finally { clearTimeout(reveal); pending.close(); }
}

export const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
export const MODAL_EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';

// 新窗口接替加载窗口：遮罩保持当前深浅，窗口从加载窗口的高度、透明度和位移过渡到最终状态；
// 宽度不同时只过渡透明度，避免逐帧重新排版正文。
export function continueModalTransition(mask: HTMLElement, box: HTMLElement, bodyEl: HTMLElement,
  from: { width: number; height: number; opacity: number; transform: string; scrim: number }) {
  if (prefersReducedMotion() || !box.animate) return;
  const to = { width: box.offsetWidth, height: box.offsetHeight };
  const sameWidth = Math.abs(to.width - from.width) < 2;
  const start: Keyframe = { opacity: from.opacity, transform: from.transform === 'none' ? 'none' : from.transform };
  const end: Keyframe = { opacity: 1, transform: 'none' };
  if (sameWidth && Math.abs(to.height - from.height) > 2) {
    start.height = `${from.height}px`;
    end.height = `${to.height}px`;
  }
  box.animate([start, end], { duration: 200, easing: MODAL_EASE });
  bodyEl.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, delay: 40, easing: 'ease-out', fill: 'backwards' });
  if (from.scrim < 1) mask.animate([{ opacity: from.scrim }, { opacity: 1 }], { duration: 120, easing: 'ease-out' });
}

// 关闭时留一个不可交互的快照淡出，原窗口立即移除，焦点和下层窗口的恢复逻辑不受影响。
export function fadeOutModal(mask: HTMLElement) {
  if (prefersReducedMotion() || mask.classList.contains('is-deferred') || mask.classList.contains('is-replaced')) return;
  const ghost = mask.cloneNode(true) as HTMLElement;
  if (!ghost.animate) return;
  const sources = mask.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select');
  ghost.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select').forEach((node, index) => {
    const source = sources[index];
    if (!source) return;
    if (node instanceof HTMLInputElement && source instanceof HTMLInputElement && (node.type === 'checkbox' || node.type === 'radio')) node.checked = source.checked;
    else node.value = source.value;
  });
  ghost.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
  ghost.removeAttribute('data-modal-key');
  ghost.classList.add('is-leaving');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  ghost.style.zIndex = mask.style.zIndex;
  document.body.appendChild(ghost);
  const sourceBody = $('.modal-body', mask) as HTMLElement | null;
  const ghostBody = $('.modal-body', ghost) as HTMLElement | null;
  if (sourceBody && ghostBody) ghostBody.scrollTop = sourceBody.scrollTop;
  const remove = () => ghost.remove();
  ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: MODAL_EASE }).finished.then(remove, remove);
  // 窗口隐藏或最小化时动画可能暂停，快照不能因此一直留着。
  setTimeout(remove, 400);
  ($('.modal', ghost) as HTMLElement | null)?.animate([{ transform: 'none' }, { transform: 'translateY(4px) scale(.975)' }], { duration: 150, easing: MODAL_EASE });
}

// 已打开的窗口内容大幅变化（加载完成、切换步骤）时，窗口高度平滑过渡到新内容。
export function morphModalHeight(dialog: ModalApi, update: () => void) {
  const box = dialog?.mask ? ($('.modal', dialog.mask) as HTMLElement | null) : null;
  const before = box?.offsetHeight;
  update();
  if (!box || before == null || !box.animate || prefersReducedMotion() || !box.isConnected) return;
  const after = box.offsetHeight;
  if (Math.abs(after - before) < 4) return;
  box.animate([{ height: `${before}px` }, { height: `${after}px` }], { duration: 200, easing: MODAL_EASE });
  dialog.body.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });
}

export function mkBtn(text: string, cls: string, onClick?: (event: MouseEvent) => unknown): HTMLButtonElement {
  const b = el('button', 'btn' + (cls ? ' ' + cls : ''), esc(text)) as HTMLButtonElement;
  if (onClick) b.onclick = onClick;
  return b;
}
