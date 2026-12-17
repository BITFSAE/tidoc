import { createApp } from 'vue';
import { RailwayUI } from '../railway-ui';
import { AdapterUI } from '../adapter-ui';
import { Api } from '../api';
import { HubUI } from '../hub-ui';
import { State } from './state';
import {
  entryCardNodes,
  $,
  el,
  uiIcon,
  toast,
} from './common';
import { refreshEntries } from './filters';
import {
  entryReimbursedBatch,
  reopenEntryDetail,
  entryCards,
  syncEntryCardFocus,
  restoreEntryDetailFocus,
  bindCheckLineActions,
  type WorkspaceEntry,
} from './entries';
import { onlineVerificationFlow } from './actions';
import { modal, mkBtn } from './modal';
import { loadOcrDetail } from './ocr';
import EntryDetailModal from '../detail/EntryDetailModal.vue';
import type {
  DetailNavOptions,
  DetailReopenOptions,
  DetailSaveTracker,
  EntryBatchSummary,
  EntryDetail,
  ModalApi,
} from '../detail/types';

// ------------------------------------------------------------------ 条目详情
export let detailOpenSequence = 0;

export function detailEntryIds(): string[] {
  const cards = typeof entryCards === 'function' ? entryCards() : [];
  const ids = cards.map((card: HTMLElement) => card?.dataset?.entryId).filter(Boolean) as string[];
  if (ids.length) return ids;
  return (State.entries || []).map((entry: { id?: string }) => entry?.id).filter(Boolean) as string[];
}

export function buildDetailNav(
  entryId: string,
  onStep: (delta: number, fromButton: boolean) => boolean | void,
): HTMLElement | null {
  const ids = detailEntryIds();
  const index = ids.indexOf(entryId);
  if (ids.length <= 1 || index < 0) return null;
  const wrap = el('div', 'detail-nav') as HTMLElement;
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', '切换条目');
  const prevIcon = uiIcon('chevronLeft', 15) || '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
  const nextIcon = uiIcon('chevronRight', 15) || '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';
  const makeBtn = (dir: 'prev' | 'next', label: string, icon: string, disabled: boolean): HTMLButtonElement => {
    const btn = el('button', 'modal-head-action', icon) as HTMLButtonElement;
    btn.type = 'button';
    btn.dataset.detailNav = dir;
    btn.setAttribute('aria-label', label);
    btn.dataset.tooltip = label;
    btn.disabled = disabled;
    btn.onclick = () => onStep(dir === 'prev' ? -1 : 1, true);
    return btn;
  };
  const pos = el('span', 'detail-nav-pos', `${index + 1} / ${ids.length}`) as HTMLElement;
  pos.setAttribute('aria-live', 'polite');
  wrap.append(
    makeBtn('prev', '上一条（←）', prevIcon, index <= 0),
    pos,
    makeBtn('next', '下一条（→）', nextIcon, index >= ids.length - 1),
  );
  return wrap;
}

export async function openEntryDetail(
  entryId: string,
  currentDetail: EntryDetail | null = null,
  navOptions: DetailNavOptions = {},
): Promise<void> {
  const seq = ++detailOpenSequence;
  let e: EntryDetail;
  try {
    e = currentDetail || await Api.getEntry(entryId);
  } catch (err) {
    toast((err as Error).message, 'err');
    return;
  }
  if (seq !== detailOpenSequence) return;
  if (navOptions.replaceModal && !navOptions.replaceModal.mask?.isConnected) return;
  if (!e) {
    toast('条目不存在', 'err');
    return;
  }

  const body = el('div') as HTMLElement;
  const railway = typeof RailwayUI !== 'undefined' && RailwayUI.isRailway(e);
  const reimbBatch = (entryReimbursedBatch(e as unknown as WorkspaceEntry) || null) as EntryBatchSummary | null;
  const reimbLocked = !!reimbBatch;

  const pendingDetailSaves = new Set<Promise<unknown>>();
  const trackDetailSave: DetailSaveTracker = (fn) => {
    const p = Promise.resolve().then(fn);
    pendingDetailSaves.add(p);
    const cleanup = () => pendingDetailSaves.delete(p);
    p.then(cleanup, cleanup);
    return p;
  };
  const flushDetailSaves = async (): Promise<boolean> => {
    const activeEl = document.activeElement;
    if (
      activeEl instanceof HTMLElement
      && body.contains(activeEl)
      && activeEl.matches('[data-edit], .locked-input, .cell-input')
    ) {
      activeEl.blur();
    }
    while (pendingDetailSaves.size) {
      const results = await Promise.all([...pendingDetailSaves]);
      if (results.some((ok) => ok === false)) return false;
    }
    return State.activeDetailEntryId === entryId;
  };

  let mm!: ModalApi;
  const reopen = (opts?: DetailReopenOptions) => reopenEntryDetail(mm, entryId, opts);

  const payments = (e.attachments || []).filter((a) => a.type === 'payment_screenshot');
  const showPayAiSection = !!(
    payments.length
    && (State.paymentAiAvailable || payments.some((a) => a.recognition_status))
  );
  const payAiFlagged = (e.check_lines || []).some((line) => line.category === 'payment' && !line.reviewed);
  const hubBannerHtml = HubUI.detailBannerHtml(e as any);
  const vueApp = createApp(EntryDetailModal, {
    entry: e,
    reimbBatch,
    reimbLocked,
    railway,
    hubBannerHtml,
    showOcrSection: Boolean(e.ocr_recognized || (!railway && (State.ocrStatus as { available?: boolean } | null)?.available)),
    showPayAiSection,
    payAiFlagged,
    trackDetailSave,
    getModal: () => mm,
    onReopen: reopen,
    onOnlineVerification: () => {
      mm.close();
      void onlineVerificationFlow(entryId);
    },
  });
  vueApp.mount(body);

  HubUI.bindDetailBanner(
    body,
    e as any,
    async () => {
      await reopen({ affectsStatus: true });
    },
    { beforeAction: flushDetailSaves },
  );

  const stepDetail = (delta: number, fromButton = false): boolean => {
    const ids = detailEntryIds();
    const pos = ids.indexOf(entryId);
    if (pos < 0) return false;
    const targetId = ids[pos + delta];
    if (!targetId) return false;
    const activeEl = document.activeElement;
    if (
      activeEl instanceof HTMLElement
      && mm?.mask?.contains(activeEl)
      && activeEl.matches('[data-edit], .locked-input, .cell-input')
    ) {
      activeEl.blur();
    }
    const focusNav = fromButton ? (delta < 0 ? 'prev' : 'next') : '';
    void openEntryDetail(targetId, null, { replaceModal: mm, focusNav });
    return true;
  };
  const navControl = buildDetailNav(entryId, stepDetail);
  const hubAction = typeof HubUI !== 'undefined' && typeof HubUI.detailHeaderAction === 'function'
    ? HubUI.detailHeaderAction(e as any, async () => { await reopen({ relist: true }); })
    : null;
  const prevMask = navOptions.replaceModal?.mask || null;
  mm = modal({
    title: railway
      ? `铁路电子客票${RailwayUI.facts(e as any).business_type === 'refund' ? ' · 退票费' : ''}`
      : e.seller || (e.invoice_no ? '发票 ' + e.invoice_no : '报账条目'),
    headerActions: [navControl, hubAction].filter(Boolean) as HTMLElement[],
    replace: prevMask || undefined,
    wide: true,
    body,
    onClose: () => {
      vueApp.unmount();
      if (State.activeDetailModal === mm) {
        State.activeDetailEntryId = null;
        State.activeDetailModal = null;
        restoreEntryDetailFocus(entryId);
      }
    },
    footer: [
      ...(reimbLocked
        ? []
        : [
          mkBtn('删除条目', 'danger', async () => {
            if (!confirm('确认删除该条目及其材料？此操作不可撤销。')) return;
            try {
              const result = await Api.deleteEntry(entryId);
              State.selected.delete(entryId);
              if (State.lastSelectedId === entryId) State.lastSelectedId = null;
              mm.close();
              await refreshEntries();
              toast(result.cleanup_warning || '已删除', result.cleanup_warning ? 'err' : 'ok');
            } catch (err) {
              toast((err as Error).message, 'err');
            }
          }),
        ]),
      mkBtn('关闭', 'ghost', () => mm.close()),
    ],
  });
  State.activeDetailEntryId = entryId;
  State.activeDetailModal = mm;
  if (navOptions.replaceModal) {
    const targetCard = entryCardNodes.get(entryId) as HTMLElement | undefined;
    if (targetCard) {
      (mm.mask as HTMLElement & { _opener?: HTMLElement })._opener = targetCard;
      syncEntryCardFocus(targetCard);
      targetCard.scrollIntoView?.({ block: 'nearest' });
    }
    navOptions.replaceModal.close();
  }
  if (navOptions.focusNav && navControl) {
    const preferred = (
      navControl.querySelector(`[data-detail-nav="${navOptions.focusNav}"]:not(:disabled)`)
      || navControl.querySelector('[data-detail-nav]:not(:disabled)')
    ) as HTMLElement | null;
    preferred?.focus({ preventScroll: true });
  }
  const canStepDetail = (): boolean => {
    const modalRoot = $('#modalRoot') as HTMLElement | null;
    if (modalRoot && modalRoot.lastChild !== mm.mask) return false;
    const selectMenu = document.getElementById('selectMenu');
    if (selectMenu && !selectMenu.hidden) return false;
    return !document.querySelector?.('.entry-context-menu');
  };
  mm.mask.addEventListener('keydown', (ev: KeyboardEvent) => {
    if (ev.defaultPrevented || ev.isComposing || ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey) return;
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    if (!canStepDetail()) return;
    const target = ev.target as HTMLElement | null;
    if (
      target?.isContentEditable
      || target?.matches?.('input, textarea, select')
      || target?.closest?.('input, textarea, select, [contenteditable="true"]')
    ) {
      return;
    }
    ev.preventDefault();
    stepDetail(ev.key === 'ArrowLeft' ? -1 : 1, false);
  });
  const blockSideNav = (ev: MouseEvent) => {
    if (ev.button === 3 || ev.button === 4) ev.preventDefault();
  };
  mm.mask.addEventListener('mousedown', blockSideNav);
  mm.mask.addEventListener('auxclick', blockSideNav);
  mm.mask.addEventListener('mouseup', (ev: MouseEvent) => {
    if (ev.button !== 3 && ev.button !== 4) return;
    if (ev.defaultPrevented) return;
    ev.preventDefault();
    if (!canStepDetail()) return;
    stepDetail(ev.button === 3 ? -1 : 1, false);
  });
  if (!reimbLocked) bindCheckLineActions(body, entryId, e.check_lines || []);
  AdapterUI.decorateEntry(body, e as any, () => reopen({ affectsStatus: true }));
  if (reimbLocked) {
    body.querySelectorAll('.adapter-entry button').forEach((node) => {
      const btn = node as HTMLButtonElement;
      btn.disabled = true;
      btn.title = '所属批次已报销锁定，不可修改';
    });
  }

  // ---- 阿里云识别结果（有差异时默认展开）：必须在 modal 创建后再加载，
  // loadOcrDetail 的回调会引用 mm，提前调用会触发 TDZ 错误。
  const ocrSection = body.querySelector('#deOcrSection') as HTMLDetailsElement | null;
  if (ocrSection) {
    if (e.ocr_pending) ocrSection.open = true;
    void loadOcrDetail(body.querySelector('#deOcrBody'), mm, entryId, e.items || [], { readonly: reimbLocked });
  }
}
