import { RailwayUI } from '../railway-ui';
import { Api } from '../api';
import { HubUI } from '../hub-ui';
import { entryState, preferenceState, selectionState, updateState } from './state';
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
} from './entries';
import { onlineVerificationFlow } from './actions';
import { modal, mkBtn } from './modal';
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
  const ids = cards
    .map((card: HTMLElement) => card?.dataset?.entryId)
    .filter((id): id is string => Boolean(id));
  if (ids.length) return ids;
  return (entryState.entries || [])
    .map((entry) => entry?.id)
    .filter((id): id is string => Boolean(id));
}

function blurActiveDetailInput(container: HTMLElement | null | undefined): void {
  const activeEl = document.activeElement;
  if (
    activeEl instanceof HTMLElement
    && container?.contains(activeEl)
    && activeEl.matches('[data-edit], .locked-input, .cell-input')
  ) {
    activeEl.blur();
  }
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

  const railway = typeof RailwayUI !== 'undefined' && RailwayUI.isRailway(e);
  const reimbBatch = (entryReimbursedBatch(e) || null) as EntryBatchSummary | null;
  const reimbLocked = !!reimbBatch;

  const pendingDetailSaves = new Set<Promise<unknown>>();
  const trackDetailSave: DetailSaveTracker = (fn) => {
    const p = Promise.resolve().then(fn);
    pendingDetailSaves.add(p);
    const cleanup = () => pendingDetailSaves.delete(p);
    p.then(cleanup, cleanup);
    return p;
  };
  let mm!: ModalApi;
  const flushDetailSaves = async (): Promise<boolean> => {
    blurActiveDetailInput(mm?.body);
    while (pendingDetailSaves.size) {
      const results = await Promise.all([...pendingDetailSaves]);
      if (results.some((ok) => ok === false)) return false;
    }
    return entryState.activeDetailEntryId === entryId;
  };

  const reopen = (opts?: DetailReopenOptions) => reopenEntryDetail(mm, entryId, opts);

  const payments = (e.attachments || []).filter((a) => a.type === 'payment_screenshot');
  const showPayAiSection = !!(
    payments.length
    && (preferenceState.paymentAiAvailable || payments.some((a) => a.recognition_status))
  );
  const payAiFlagged = (e.check_lines || []).some((line) => line.category === 'payment' && !line.reviewed);
  const bodyProps = {
    entry: e,
    reimbBatch,
    reimbLocked,
    railway,
    banner: HubUI.detailBanner(e, async () => { await reopen({ affectsStatus: true }); },
      { beforeAction: flushDetailSaves }),
    showOcrSection: Boolean(e.ocr_recognized || (!railway && updateState.ocrStatus?.available)),
    showPayAiSection,
    payAiFlagged,
    trackDetailSave,
    getModal: () => mm,
    onReopen: reopen,
    onOnlineVerification: () => {
      mm.close();
      void onlineVerificationFlow(entryId);
    },
  };

  const stepDetail = (delta: number, fromButton = false): boolean => {
    const ids = detailEntryIds();
    const pos = ids.indexOf(entryId);
    if (pos < 0) return false;
    const targetId = ids[pos + delta];
    if (!targetId) return false;
    blurActiveDetailInput(mm?.mask);
    const focusNav = fromButton ? (delta < 0 ? 'prev' : 'next') : '';
    void openEntryDetail(targetId, null, { replaceModal: mm, focusNav });
    return true;
  };
  const navControl = buildDetailNav(entryId, stepDetail);
  const hubAction = typeof HubUI !== 'undefined' && typeof HubUI.detailHeaderAction === 'function'
    ? HubUI.detailHeaderAction(e, async () => { await reopen({ relist: true }); })
    : null;
  const prevMask = navOptions.replaceModal?.mask || null;
  mm = modal({
    title: railway
      ? `铁路电子客票${RailwayUI.facts(e).business_type === 'refund' ? ' · 退票费' : ''}`
      : e.seller || (e.invoice_no ? '发票 ' + e.invoice_no : '报账条目'),
    headerActions: [navControl, hubAction].filter(Boolean) as HTMLElement[],
    replace: prevMask || undefined,
    wide: true,
    bodyComponent: EntryDetailModal,
    bodyProps,
    onClose: () => {
      if (entryState.activeDetailModal === mm) {
        entryState.activeDetailEntryId = null;
        entryState.activeDetailModal = null;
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
              selectionState.selected.delete(entryId);
              if (selectionState.lastSelectedId === entryId) selectionState.lastSelectedId = null;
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
  entryState.activeDetailEntryId = entryId;
  entryState.activeDetailModal = mm;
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
}
