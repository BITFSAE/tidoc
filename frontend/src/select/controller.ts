import { h, render } from 'vue';
import SelectMenu from './SelectMenu.vue';
import type { CloseMenuOptions, MenuPhase, SelectMenuSession, SelectOptionItem } from './types';

export const SELECT_MENU_Z = 400;
const WIDTH_CAP = 420;
const MIN_MENU_WIDTH = 112;
const EDGE = 8;
const GAP = 6;

const clampValue = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

interface MenuViewState {
  open: boolean;
  phase: MenuPhase;
  ariaLabel: string;
  options: readonly SelectOptionItem[];
  selectedValue: string;
  activeIndex: number;
  dropUp: boolean;
}

let activeSession: SelectMenuSession | null = null;
let activeOptions: readonly SelectOptionItem[] = [];
let activeIndex = -1;
let prefix = '';
let prefixTimer = 0;
let openFrameId = 0;
let measureCanvas: HTMLCanvasElement | null = null;
let menuHost: HTMLDivElement | null = null;
let menuNode: HTMLDivElement | null = null;

const menuState: MenuViewState = {
  open: false,
  phase: '',
  ariaLabel: '选项',
  options: [],
  selectedValue: '',
  activeIndex: -1,
  dropUp: false,
};

function renderMenu(): HTMLDivElement {
  if (!menuHost || !menuNode?.isConnected) {
    if (menuHost) render(null, menuHost);
    menuHost = document.createElement('div');
    menuNode = null;
  }
  render(
    h(SelectMenu, {
      ...menuState,
      onSelectIndex: (index: number) => commit(index),
      onHoverIndex: (index: number) => {
        if (activeSession) highlight(index);
      },
      onMenuNode: (node: HTMLDivElement | null) => {
        menuNode = node;
      },
    }),
    menuHost,
  );
  if (!menuNode) {
    render(null, menuHost);
    menuHost = null;
    throw new Error('SelectMenu failed to mount');
  }
  return menuNode;
}

function menuEl(): HTMLDivElement {
  if (menuNode && menuNode.isConnected) return menuNode;
  return renderMenu();
}

function updateMenu(patch: Partial<MenuViewState>): HTMLDivElement {
  let changed = !menuNode?.isConnected;
  for (const key of Object.keys(patch) as (keyof MenuViewState)[]) {
    if (patch[key] !== menuState[key]) {
      (menuState as Record<keyof MenuViewState, unknown>)[key] = patch[key];
      changed = true;
    }
  }
  if (!changed && menuNode) return menuNode;
  return renderMenu();
}

function textWidth(text: string): number {
  if (!measureCanvas) measureCanvas = document.createElement('canvas');
  const context = measureCanvas.getContext('2d');
  if (!context) return 0;
  const font = getComputedStyle(document.body).font;
  if (font) context.font = font; // WKWebView 可能返回空串，退回 canvas 默认字体
  return context.measureText(text).width;
}

function findEnabledIndex(options: readonly SelectOptionItem[], start: number, step: 1 | -1): number {
  if (!options.length) return -1;
  for (let offset = 0; offset < options.length; offset += 1) {
    const idx = ((start + step * offset) % options.length + options.length) % options.length;
    if (!options[idx]?.disabled) return idx;
  }
  return -1;
}

function resolveInitialIndex(options: readonly SelectOptionItem[], selectedValue: string, fromIndex?: number): number {
  if (typeof fromIndex === 'number' && fromIndex >= 0) {
    const clamped = clampValue(fromIndex, 0, options.length - 1);
    return findEnabledIndex(options, clamped, 1);
  }
  const matched = options.findIndex((option) => option.value === selectedValue && !option.disabled);
  if (matched >= 0) return matched;
  return findEnabledIndex(options, 0, 1);
}

function positionMenu(session: SelectMenuSession, options: readonly SelectOptionItem[], node: HTMLDivElement): boolean {
  const chipHost = session.anchorEl.closest<HTMLElement>('.chip-select, .chip-toggle');
  const anchorEl: HTMLElement = chipHost || session.anchorEl;
  const anchor = anchorEl.getBoundingClientRect();
  // 宽度要够把选项完整显示出来：列表项被省略号截断会看不出选的是哪个抬头
  const widest = options.reduce((max, option) => Math.max(max, textWidth(option.label)), 0);
  const width = clampValue(Math.max(anchor.width, widest + 52), MIN_MENU_WIDTH, WIDTH_CAP);
  node.style.width = width + 'px';

  if (window.TidocUI?.positionFloating) {
    const pos = window.TidocUI.positionFloating(node, anchorEl, {
      placement: 'bottom-start',
      offset: GAP,
      padding: EDGE,
      zIndexBase: SELECT_MENU_Z,
    });
    return pos.side === 'top';
  }

  // 兜底：脱离 ui-primitives.ts 独立运行时仍正常定位
  const scrimTop = [...document.querySelectorAll('.modal-mask')]
    .reduce((max, el) => Math.max(max, parseInt(getComputedStyle(el).zIndex, 10) || 0), 0);
  node.style.zIndex = String(Math.max(SELECT_MENU_Z, scrimTop + 2));
  const height = node.offsetHeight;
  const below = window.innerHeight - anchor.bottom - EDGE;
  const above = anchor.top - EDGE;
  const dropUp = height > below && above > below;
  const top = dropUp ? anchor.top - GAP - height : anchor.bottom + GAP;
  const left = clampValue(anchor.left, EDGE, Math.max(EDGE, window.innerWidth - EDGE - width));
  node.style.top = Math.round(clampValue(top, EDGE, Math.max(EDGE, window.innerHeight - EDGE - height))) + 'px';
  node.style.left = Math.round(left) + 'px';
  node.style.setProperty('--transform-origin', dropUp ? 'left bottom' : 'left top');
  return dropUp;
}

function onDocumentPointerDown(event: Event): void {
  if (!activeSession) return;
  const target = event.target instanceof Node ? event.target : null;
  if (target && (activeSession.anchorEl.contains(target) || activeSession.triggerEl.contains(target) || menuEl().contains(target))) {
    return;
  }
  closeMenu();
}

function onViewportChange(event?: Event): void {
  if (!activeSession) return;
  // 浮层内部自身滚动不该关掉它
  if (event && event.target instanceof Node && menuEl().contains(event.target)) return;
  if (event && event.target instanceof Node && activeSession.triggerEl.contains(event.target)) return;
  closeMenu();
}

export function isMenuOpen(session?: SelectMenuSession): boolean {
  return session ? activeSession === session : activeSession !== null;
}

export function openMenuSession(session: SelectMenuSession, fromIndex?: number): void {
  if (!session.isActive()) return;
  if (activeSession && activeSession !== session) closeMenu();
  const options = session.getOptions();
  const initialIndex = resolveInitialIndex(options, session.getSelectedValue(), fromIndex);
  if (initialIndex < 0) return;

  activeSession = session;
  activeOptions = options;
  activeIndex = initialIndex;

  const node = updateMenu({
    open: true,
    phase: 'entering',
    dropUp: false,
    options,
    selectedValue: session.getSelectedValue(),
    ariaLabel: session.getAriaLabel() || '选项',
    activeIndex: initialIndex,
  });

  const dropUp = positionMenu(session, options, node);
  if (dropUp) {
    updateMenu({ dropUp: true });
  }

  const items = [...node.querySelectorAll<HTMLElement>('.select-menu-option')];
  const activeItem = items[initialIndex];
  if (activeItem && typeof activeItem.scrollIntoView === 'function') {
    activeItem.scrollIntoView({ block: 'nearest' });
  }
  session.onMenuStateChange({
    expanded: true,
    controlsId: node.id,
    activeDescendantId: activeItem?.id,
  });

  if (openFrameId) cancelAnimationFrame(openFrameId);
  openFrameId = requestAnimationFrame(() => {
    openFrameId = 0;
    if (activeSession === session && !node.hidden) {
      updateMenu({ phase: 'open' });
    }
  });

  document.addEventListener('pointerdown', onDocumentPointerDown, true);
  window.addEventListener('resize', onViewportChange, true);
  window.addEventListener('scroll', onViewportChange, true);
}

export function toggleMenuSession(session: SelectMenuSession): void {
  if (activeSession === session) closeMenu();
  else openMenuSession(session, -1);
}

// restoreFocus 只在用户主动选中 / 按 Esc 时用；列表被滚动、控件被隐藏等
// 被动关闭不抢焦点，否则会打断用户当前的操作位置
export function closeMenu({ restoreFocus = false }: CloseMenuOptions = {}): void {
  if (openFrameId) {
    cancelAnimationFrame(openFrameId);
    openFrameId = 0;
  }
  window.clearTimeout(prefixTimer);
  prefixTimer = 0;
  prefix = '';
  if (!activeSession) return;
  const session = activeSession;
  activeSession = null;
  activeOptions = [];
  activeIndex = -1;

  updateMenu({
    open: false,
    phase: '',
    dropUp: false,
    options: [],
    selectedValue: '',
    activeIndex: -1,
  });
  session.onMenuStateChange({
    expanded: false,
    controlsId: undefined,
    activeDescendantId: undefined,
  });

  document.removeEventListener('pointerdown', onDocumentPointerDown, true);
  window.removeEventListener('resize', onViewportChange, true);
  window.removeEventListener('scroll', onViewportChange, true);
  if (restoreFocus && session.triggerEl.isConnected) session.triggerEl.focus();
}

export function highlight(index: number, { scroll = false }: { scroll?: boolean } = {}): void {
  if (!activeSession) return;
  const node = menuEl();
  const items = [...node.querySelectorAll<HTMLElement>('.select-menu-option')];
  if (!items.length) return;
  const next = clampValue(index, 0, items.length - 1);
  if (activeOptions[next]?.disabled) return;
  if (activeIndex !== next) {
    activeIndex = next;
    updateMenu({ activeIndex: next });
  }
  if (scroll && typeof items[next].scrollIntoView === 'function') {
    items[next].scrollIntoView({ block: 'nearest' });
  }
  activeSession.onMenuStateChange({
    expanded: true,
    controlsId: node.id,
    activeDescendantId: items[next].id,
  });
}

export function commit(index: number): void {
  const session = activeSession;
  if (!session) return;
  const target = Number(index);
  if (!Number.isInteger(target)) return;
  const option = activeOptions[target];
  if (!option || option.disabled) return;
  const changed = session.getSelectedValue() !== option.value;
  session.applyValue(option.value, option, target);
  closeMenu({ restoreFocus: true });
  if (changed) session.emitChange?.(option.value);
}

export function handleTriggerKeydown(event: KeyboardEvent, session: SelectMenuSession): void {
  if (!session.isActive()) return;
  const open = activeSession === session;
  const items = open ? [...menuEl().querySelectorAll('.select-menu-option')] : [];
  switch (event.key) {
    case 'Escape':
      if (open) {
        event.preventDefault();
        event.stopPropagation();
        closeMenu({ restoreFocus: true });
      }
      return;
    case 'Tab':
      if (open) closeMenu();
      return;
    case 'Enter':
    case ' ':
    case 'Spacebar':
      event.preventDefault();
      if (open) commit(activeIndex >= 0 ? activeIndex : 0);
      else openMenuSession(session, -1);
      return;
    case 'ArrowDown':
    case 'ArrowUp': {
      event.preventDefault();
      if (!open) {
        openMenuSession(session, -1);
        return;
      }
      if (!items.length) return; // 浮层已开但已无选项：让下一次打开重建
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const nextStart = (activeIndex >= 0 ? activeIndex : 0) + step;
      const next = findEnabledIndex(activeOptions, nextStart, step);
      if (next >= 0) highlight(next, { scroll: true });
      return;
    }
    case 'Home': {
      if (open) {
        event.preventDefault();
        const first = findEnabledIndex(activeOptions, 0, 1);
        if (first >= 0) highlight(first, { scroll: true });
      }
      return;
    }
    case 'End': {
      if (open) {
        event.preventDefault();
        const last = findEnabledIndex(activeOptions, activeOptions.length - 1, -1);
        if (last >= 0) highlight(last, { scroll: true });
      }
      return;
    }
    case 'Backspace':
      if (open) {
        event.preventDefault();
        prefix = prefix.slice(0, -1);
      }
      return;
    default:
      break;
  }

  // 输入首字母跳转
  if (open && event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
    event.preventDefault();
    window.clearTimeout(prefixTimer);
    prefix += event.key;
    prefixTimer = window.setTimeout(() => { prefix = ''; }, 700);
    const lower = prefix.toLowerCase();
    const single = prefix.length === 1;
    const from = single ? (activeIndex >= 0 ? activeIndex : 0) + 1 : 0;
    for (let offset = 0; offset < items.length; offset += 1) {
      const index = (from + offset) % items.length;
      const option = activeOptions[index];
      if (!option || option.disabled) continue;
      if (option.label.toLowerCase().startsWith(lower)) {
        highlight(index, { scroll: true });
        return;
      }
    }
  }
}

export function refreshOpenSession(session: SelectMenuSession): void {
  if (activeSession !== session) return;
  if (!session.isActive()) {
    closeMenu();
    return;
  }
  const options = session.getOptions();
  const selectedValue = session.getSelectedValue();
  const nextIndex = activeIndex >= 0 && activeIndex < options.length && !options[activeIndex]?.disabled
    ? activeIndex
    : resolveInitialIndex(options, selectedValue);
  if (nextIndex < 0) {
    closeMenu();
    return;
  }
  activeOptions = options;
  activeIndex = nextIndex;
  const node = updateMenu({
    options,
    selectedValue,
    ariaLabel: session.getAriaLabel() || '选项',
    activeIndex: nextIndex,
  });
  const dropUp = positionMenu(session, options, node);
  updateMenu({ dropUp });
  const items = [...node.querySelectorAll<HTMLElement>('.select-menu-option')];
  session.onMenuStateChange({
    expanded: true,
    controlsId: node.id,
    activeDescendantId: items[nextIndex]?.id,
  });
}

export function closeIfSessionActive(session: SelectMenuSession, options?: CloseMenuOptions): void {
  if (activeSession === session) closeMenu(options);
}

export function disposeMenuIfIdle(): void {
  if (activeSession && !activeSession.isActive()) closeMenu();
  if (!activeSession && menuHost) {
    render(null, menuHost);
    menuHost = null;
    menuNode = null;
  }
}
