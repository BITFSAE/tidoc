import type { Entry } from '../api';
import { HubUI } from '../hub-ui';
import { RailwayUI } from '../railway-ui';
import { $, CHECK_CATEGORY_LABEL, el, esc, uiIcon } from '../workspace/common';
import { entryMaterialRole, isEntryReimbursed, verificationVisible, type WorkspaceEntry } from '../workspace/entries';
import { cloudRecognitionVisible } from '../workspace/startup';
import { filterState } from '../workspace/state';
import type { ActionEntryLike, ContextMenuOptions } from './types';

export interface ContextMenuElement extends HTMLElement {
  _unmount?: () => void;
  _opener?: Element | null;
  _onKeydown?: (ev: KeyboardEvent) => void;
  _onViewport?: (ev: Event) => void;
}

export interface EntryMenuCallbacks {
  closeMenu: () => void;
  openEntryDetail: (entryId: string) => unknown;
  quickNoteFlow: (entry: ActionEntryLike) => unknown;
  tagSelectionFlow: (ids: string[]) => unknown;
  batchEntryNoteFlow: (entry: ActionEntryLike) => unknown;
  doExport: (ids: string[]) => unknown;
  openPrintDialog: (ids: string[]) => unknown;
  quickPaidFlow: (entry: ActionEntryLike) => unknown;
  quickAddAttachment: (entryId: string, type: string) => unknown;
  onlineVerificationFlow: (entryId: string) => unknown;
  openOcrDialog: (ids: string[]) => unknown;
  setQuickView: (view: string, category?: string) => unknown;
  reviewAllLines: (entry: ActionEntryLike) => unknown;
  addSelectionToBatch: (ids: string[]) => unknown;
  removeEntryFromCurrentBatch: (entry: ActionEntryLike) => unknown;
  quickDelete: (entry: ActionEntryLike) => unknown;
}

const onDocumentMenuClick = (): void => {
  dismissContextMenu();
};

export function dismissContextMenu({ restoreFocus = false }: { restoreFocus?: boolean } = {}): void {
  const menu = $('.entry-context-menu') as ContextMenuElement | null;
  if (!menu) return;
  if (menu._onKeydown) document.removeEventListener('keydown', menu._onKeydown, true);
  if (menu._onViewport) {
    window.removeEventListener('resize', menu._onViewport, true);
    window.removeEventListener('scroll', menu._onViewport, true);
  }
  document.removeEventListener('click', onDocumentMenuClick);
  menu._unmount?.();
  menu.remove();
  if (restoreFocus && menu._opener instanceof HTMLElement && menu._opener.isConnected) {
    menu._opener.focus({ preventScroll: true });
  }
}

export function presentContextMenu(
  menuNode: HTMLElement,
  x: number,
  y: number,
  { keyboard = false }: ContextMenuOptions = {},
  closeFn: (options?: { restoreFocus?: boolean }) => void = dismissContextMenu,
): void {
  const menu = menuNode as ContextMenuElement;
  closeFn();
  const items = Array.from(menu.querySelectorAll('button')) as HTMLButtonElement[];
  menu.setAttribute('role', 'menu');
  if (keyboard) menu.dataset.keyboard = '1';
  items.forEach((item) => {
    item.setAttribute('role', 'menuitem');
    item.tabIndex = -1;
  });
  document.body.appendChild(menu);
  if (window.TidocUI?.positionFloating) {
    window.TidocUI.positionFloating(menu, { x, y, width: 0, height: 0 } as DOMRect, {
      placement: 'bottom-start',
      offset: 2,
      padding: 8,
      zIndexBase: 120,
    });
  } else {
    menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8))}px`;
  }
  if (keyboard) {
    menu.dataset.state = 'open';
  } else {
    requestAnimationFrame(() => { if (menu.isConnected) menu.dataset.state = 'open'; });
  }
  const focusItem = (index: number): void => items[(index + items.length) % items.length]?.focus();
  menu._opener = document.activeElement;
  menu._onKeydown = (ev: KeyboardEvent) => {
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const handled = (): void => { ev.preventDefault(); ev.stopPropagation(); };
    if (ev.key === 'Escape') { handled(); closeFn({ restoreFocus: true }); }
    else if (ev.key === 'Tab') { ev.preventDefault(); closeFn({ restoreFocus: true }); }
    else if (ev.key === 'ArrowDown') { handled(); focusItem(current + 1); }
    else if (ev.key === 'ArrowUp') { handled(); focusItem(current < 0 ? -1 : current - 1); }
    else if (ev.key === 'Home') { handled(); focusItem(0); }
    else if (ev.key === 'End') { handled(); focusItem(-1); }
    // 在菜单外按了别的键：菜单收起，这个键照常生效。
    else if (!menu.contains(ev.target as Node | null) && !['Shift', 'Control', 'Alt', 'Meta'].includes(ev.key)) closeFn();
  };
  menu._onViewport = (ev: Event) => {
    if (ev && ev.target instanceof Node && menu.contains(ev.target)) return;
    closeFn();
  };
  document.addEventListener('keydown', menu._onKeydown, true);
  window.addEventListener('resize', menu._onViewport, true);
  window.addEventListener('scroll', menu._onViewport, true);
  setTimeout(() => { if (menu.isConnected) document.addEventListener('click', onDocumentMenuClick, { once: true }); }, 0);
  if (keyboard) items[0]?.focus();
}

export function buildEntryContextMenu(
  e: ActionEntryLike,
  batchId: string,
  callbacks: EntryMenuCallbacks,
): ContextMenuElement {
  const menu = el('div', 'entry-context-menu') as ContextMenuElement;
  // keys：右侧淡色显示的对应按键，只给键盘上能直接做到的项。
  const item = (
    label: string,
    fn: () => unknown,
    { danger = false, keys = '', icon = '' }: { danger?: boolean; keys?: string; icon?: string } = {},
  ): void => {
    const ico = icon ? uiIcon(icon, 14) : '';
    const b = el('button', danger ? 'danger' : '', `${ico}<span>${esc(label)}</span>${keys ? `<kbd>${esc(keys)}</kbd>` : ''}`) as HTMLButtonElement;
    if (keys) b.classList.add('with-keys');
    b.onclick = async () => { callbacks.closeMenu(); await fn(); };
    menu.appendChild(b);
  };
  const sep = (): void => {
    if (!menu.lastElementChild || menu.lastElementChild.classList.contains('menu-sep')) return;
    const d = el('div', 'menu-sep') as HTMLElement;
    d.setAttribute('role', 'separator');
    menu.appendChild(d);
  };

  if (isEntryReimbursed(e as WorkspaceEntry)) {
    item('打开详情', () => callbacks.openEntryDetail(e.id), { keys: 'Enter', icon: 'eye' });
    sep();
    item('编辑条目备注', () => callbacks.quickNoteFlow(e), { icon: 'note' });
    item('打标签', () => callbacks.tagSelectionFlow([e.id]), { icon: 'tag' });
    if (batchId) item('批次催办备注', () => callbacks.batchEntryNoteFlow(e), { icon: 'pencil' });
    sep();
    item('导出', () => callbacks.doExport([e.id]), { icon: 'upload' });
    item('打印', () => callbacks.openPrintDialog([e.id]), { icon: 'doc' });
    return menu;
  }

  // 方案关掉快捷操作或隐藏起来的材料角色不进菜单；旧条目没有方案角色时保持原有菜单。
  const hasRoles = !!e.material_roles?.length;
  const roleQuick = (roleId: string): boolean => {
    const role = entryMaterialRole(e, roleId);
    return hasRoles ? !!role && role.presentation !== 'hidden' && !!role.quick_action : true;
  };
  item('打开详情', () => callbacks.openEntryDetail(e.id), { keys: 'Enter', icon: 'eye' });
  sep();
  item('填写实付金额', () => callbacks.quickPaidFlow(e), { icon: 'wallet' });
  if (roleQuick('payment_screenshot')) item('添加付款截图', () => callbacks.quickAddAttachment(e.id, 'payment_screenshot'), { icon: 'image' });
  if (roleQuick('inspection_pdf') && verificationVisible(e) && !(typeof RailwayUI !== 'undefined' && RailwayUI.isRailway(e as Entry))) {
    item(e.has_inspection ? '重新在线查验' : '在线查验', () => callbacks.onlineVerificationFlow(e.id), { icon: 'inspect' });
  }
  if (roleQuick('inspection_pdf')) item('上传已有查验单', () => callbacks.quickAddAttachment(e.id, 'inspection_pdf'), { icon: 'upload' });
  item('添加发票 PDF', () => callbacks.quickAddAttachment(e.id, 'invoice_pdf'), { icon: 'pdf' });
  if (cloudRecognitionVisible()) item('云识别', () => callbacks.openOcrDialog([e.id]), { icon: 'cloud' });
  sep();
  item('编辑条目备注', () => callbacks.quickNoteFlow(e), { icon: 'note' });
  item('打标签', () => callbacks.tagSelectionFlow([e.id]), { icon: 'tag' });
  // 有待核对的提醒时，可以直接跳到同类提醒，或在不打开详情的情况下整条标为已核对。
  (e.check_open || []).forEach((id) => {
    if (filterState.quickView === 'warning' && filterState.checkCategory === id) return;
    item(`只看「${id === 'other' ? '其他' : CHECK_CATEGORY_LABEL[id]}」提醒`, () => callbacks.setQuickView('warning', id), { icon: 'filter' });
  });
  if (e.check_status === 'warning' && (e.check_open || []).length) {
    item('提醒全部标为已核对', () => callbacks.reviewAllLines(e), { icon: 'checkCircle' });
  }
  if (batchId) item('批次催办备注', () => callbacks.batchEntryNoteFlow(e), { icon: 'pencil' });
  if (batchId) item('移动到其他批次…', () => callbacks.addSelectionToBatch([e.id]), { icon: 'folder' });
  item(
    batchId ? '移出当前批次' : '批次',
    () => (batchId ? callbacks.removeEntryFromCurrentBatch(e) : callbacks.addSelectionToBatch([e.id])),
    { icon: batchId ? 'folderOutput' : 'folder' },
  );
  if (HubUI.isConnected()) {
    const hubEntry = e as unknown as NonNullable<Parameters<typeof HubUI.pushEntryUpdate>[0]>;
    const hubLinked = HubUI.matchesCurrentHub(e.hub) && e.hub?.space_id && e.hub?.review_state !== 'withdrawn';
    const inSharedBatch = typeof HubUI.entrySharedBatch === 'function' ? HubUI.entrySharedBatch(hubEntry) : null;
    const canPushItem = (hubLinked && (e.hub?.review_state !== 'locked' || HubUI.isAdmin()))
      || (!hubLinked && !!inSharedBatch);
    const canReviewItem = HubUI.matchesCurrentHub(e.hub) && HubUI.isAdmin() && e.hub?.review_state !== 'withdrawn';
    const canWithdrawItem = HubUI.matchesCurrentHub(e.hub) && e.hub?.review_state !== 'withdrawn'
      && (e.hub?.review_state !== 'locked' || HubUI.isAdmin());
    if (canPushItem || canReviewItem || canWithdrawItem) sep();
    if (hubLinked && (e.hub?.review_state !== 'locked' || HubUI.isAdmin())) {
      item('上传更新到共享区', () => HubUI.pushEntryUpdate(hubEntry), { icon: 'cloudUpload' });
    } else if (!hubLinked && inSharedBatch) {
      item('上传到当前共享区', () => HubUI.pushEntryUpdate(hubEntry), { icon: 'cloudUpload' });
    }
    if (canReviewItem) {
      if (typeof HubUI.canQuickApprove === 'function' && HubUI.canQuickApprove(hubEntry)) {
        item('审核通过并锁定', () => HubUI.quickApproveEntry(hubEntry), { icon: 'checkCircle' });
        item('退回修改…', () => HubUI.openReturnDialog(hubEntry), { icon: 'rotateCcw' });
      } else if (typeof HubUI.canRevertReview === 'function' && HubUI.canRevertReview(hubEntry)) {
        item('恢复待审核', () => HubUI.quickRevertReview(hubEntry), { icon: 'rotateCcw' });
      }
      item('共享区审核状态', () => HubUI.openReviewDialog(hubEntry), { icon: 'checkCircle' });
    }
    if (canWithdrawItem) {
      item('从共享区撤回', () => HubUI.withdrawEntryFlow(hubEntry), { icon: 'rotateCcw' });
    }
  }
  sep();
  item('删除条目', () => callbacks.quickDelete(e), { danger: true, icon: 'trash' });
  return menu;
}
