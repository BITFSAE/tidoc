import { Api, type ApiError, type EntryFieldValue } from '../api';
import type { ModalApi } from '../adapter/types';
import type { PaymentAiProgressHandle } from '../payment/types';
import { State } from './state';
import { el, toast, taskProgress, fmtMoney } from './common';
import { actualBatchId, refreshEntries } from './filters';
import {
  isEntryReimbursed,
  selectionHasReimbursed,
  verificationVisible,
  syncEntryAfterChange,
  sameMoney,
  checkLinesHtml,
  setQuickView,
  type WorkspaceEntry,
} from './entries';
import { addSelectionToBatch, tagSelectionFlow } from './batches';
import { modal, confirmDialog, mkBtn } from './modal';
import { openSettings } from './settings';
import { openEntryDetail } from './detail';
import { materialInfosForPaths, addMaterialInfosToEntry } from './drop';
import { doExport, openPrintDialog } from './export';
import { openOcrDialog } from './ocr';
import { HubUI } from '../hub-ui';

import BatchEntryNoteModal from '../actions/BatchEntryNoteModal.vue';
import BatchVerificationModal from '../actions/BatchVerificationModal.vue';
import InspectionReplacementModal from '../actions/InspectionReplacementModal.vue';
import OnlineVerificationModal from '../actions/OnlineVerificationModal.vue';
import QuickNoteModal from '../actions/QuickNoteModal.vue';
import QuickPaidModal from '../actions/QuickPaidModal.vue';
import RecognizedPaymentModal from '../actions/RecognizedPaymentModal.vue';
import UseInvoiceTotalModal from '../actions/UseInvoiceTotalModal.vue';
import { buildEntryContextMenu, dismissContextMenu, presentContextMenu } from '../actions/contextMenu';
import {
  asErrorMessage,
  formatVerificationAttachmentDetail,
  inspectionCardBadge,
  inspectionCountText,
  moneyText,
  paymentAmountSummary,
  sumMoneyText,
  verificationAutoTitle,
} from '../actions/helpers';
import { mountVue } from '../mount';
import type {
  ActionEntryLike,
  BatchVerificationModalHandle,
  ContextMenuOptions,
  InspectionChoice,
  InspectionConflictAttachment,
  InspectionConflictDetail,
  InspectionInfo,
  PaymentAddInfo,
  RecognizedPaymentChoice,
  VerificationBatchJob,
  VerificationFinishResult,
  VerificationInfoResponse,
  VerificationModalHandle,
} from '../actions/types';

export type {
  ActionEntryLike,
  ContextMenuOptions,
  InspectionChoice,
  InspectionConflictAttachment,
  InspectionConflictDetail,
  InspectionInfo,
  PaymentAddInfo,
};

export {
  inspectionCardBadge,
  inspectionCountText,
  moneyText,
  paymentAmountSummary,
  sumMoneyText,
};

// ------------------------------------------------------------------ 卡片快捷
export async function quickPaidFlow(e: ActionEntryLike): Promise<void> {
  if (isEntryReimbursed(e as WorkspaceEntry)) {
    toast('已报销锁定，如需调整请先撤回已报销', 'err');
    return;
  }
  const cur = (await Api.getEntry(e.id)).fields?.paid_amount?.current || '';
  const body = el('div') as HTMLElement;
  const mounted = mountVue<{ getValue: () => string }>(body, QuickPaidModal, {
    initialValue: cur,
  });
  let m!: ModalApi;
  m = modal({
    title: '填写实付金额',
    body,
    onClose: () => mounted.unmount(),
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      mkBtn('保存', 'primary', async () => {
        try {
          const val = mounted.instance.getValue();
          await Api.updateField(e.id, 'paid_amount', val, State.currentProfileId);
          m.close();
          await syncEntryAfterChange(e.id, { affectsStatus: true });
          toast('实付金额已保存', 'ok');
        } catch (err) {
          toast(asErrorMessage(err), 'err');
        }
      }),
    ],
  });
  setTimeout(() => (body.querySelector('#qpInput') as HTMLElement | null)?.focus(), 20);
}

export function askInspectionReplacement(detail: InspectionConflictDetail): Promise<InspectionChoice | null> {
  return new Promise((resolve) => {
    const attachments = detail.attachments || [];
    let decided = false;
    let dialog!: ModalApi;
    const body = el('div') as HTMLElement;
    const mounted = mountVue<{ getReplaceId: () => string }>(
      body,
      InspectionReplacementModal,
      { attachments },
    );
    const finish = (action: 'keep' | 'replace' | null): void => {
      if (decided) return;
      decided = true;
      const replaceId = action ? mounted.instance.getReplaceId() : '';
      const choice: InspectionChoice | null = action ? {
        inspection_action: action,
        inspection_existing_ids: detail.existing_ids,
        inspection_replace_id: replaceId,
      } : null;
      dialog.close();
      resolve(choice);
    };
    const cancel = mkBtn('取消', 'ghost', () => finish(null)) as HTMLButtonElement;
    dialog = modal({
      title: '已有查验单',
      body,
      compact: true,
      transient: true,
      onClose: () => {
        mounted.unmount();
        finish(null);
      },
      footer: [
        cancel,
        mkBtn('仍添加一份', 'ghost', () => finish('keep')),
        mkBtn('替换所选查验单', 'primary', () => finish('replace')),
      ],
    });
    cancel.focus();
  });
}

export async function confirmInspectionOperation<T = unknown>(
  operation: (options: InspectionChoice | Record<string, never>) => Promise<T>,
  isCancelled: () => boolean = () => false,
): Promise<T | null> {
  let options: InspectionChoice | Record<string, never> = {};
  while (!isCancelled()) {
    try {
      return await operation(options);
    } catch (err) {
      const error = err as ApiError;
      if (error.code !== 'inspection_conflict' || !error.detail) throw error;
      const choice = await askInspectionReplacement(error.detail as InspectionConflictDetail);
      if (!choice || isCancelled()) return null;
      options = choice;
    }
  }
  return null;
}

export async function addAttachmentWithInspectionConfirmation(
  entryId: string,
  path: string,
  type: string,
  note = '',
  options: Record<string, unknown> = {},
): Promise<unknown> {
  return confirmInspectionOperation((choice) => Api.addAttachment(entryId, path, type, note, { ...options, ...choice }));
}

export async function quickAddAttachment(entryId: string, type: string): Promise<void> {
  const cachedEntry = (State.entries as ActionEntryLike[]).find((item) => item.id === entryId);
  if (cachedEntry && isEntryReimbursed(cachedEntry as WorkspaceEntry)) {
    toast('已报销锁定，如需补充材料请先撤回已报销', 'err');
    return;
  }
  let progress: ReturnType<typeof taskProgress> | null = null;
  try {
    const res = await Api.pickFiles(type === 'payment_screenshot' || type === 'physical_image');
    const paths = res.paths || [];
    if (!paths.length) return;
    progress = taskProgress(type === 'payment_screenshot'
      ? (State.paymentAiEnabled ? '正在识别付款截图金额…' : '正在添加付款截图…')
      : '正在校验并添加材料…');
    if (type === 'payment_screenshot') {
      const activeProgress = progress;
      const aiProgress: PaymentAiProgressHandle = {
        update: (next) => activeProgress.update(next),
        fraction: (done, total) => activeProgress.fraction(done, total),
        cancelable: (onCancel) => activeProgress.cancelable(onCancel ?? undefined),
        close: () => activeProgress.close(),
      };
      const infos = (await materialInfosForPaths(paths, aiProgress)).map((info) => ({ ...info, type }));
      activeProgress.update('正在添加截图并处理实付金额…');
      const result = await addMaterialInfosToEntry(entryId, infos);
      await syncEntryAfterChange(entryId, { affectsStatus: true });
      toast(result.message || '材料已添加', 'ok');
    } else {
      let added = 0;
      for (const p of paths) if (await addAttachmentWithInspectionConfirmation(entryId, p, type)) added++;
      if (!added) return;
      await syncEntryAfterChange(entryId, { affectsStatus: true });
      toast('材料已添加', 'ok');
    }
  } catch (err) {
    toast(asErrorMessage(err), 'err');
  } finally {
    progress?.close();
  }
}

export async function onlineVerificationFlow(entryId: string): Promise<void> {
  const cachedEntry = (State.entries as ActionEntryLike[]).find((item) => item.id === entryId);
  if (cachedEntry && isEntryReimbursed(cachedEntry as WorkspaceEntry)) {
    toast('已报销锁定，如需查验请先撤回已报销', 'err');
    return;
  }
  let info: VerificationInfoResponse;
  try {
    info = (await Api.invoiceVerificationInfo(entryId)) as VerificationInfoResponse;
  } catch (err) {
    toast(asErrorMessage(err), 'err');
    return;
  }

  const body = el('div', 'verification-flow') as HTMLElement;
  const mounted = mountVue<VerificationModalHandle>(body, OnlineVerificationModal, {
    info,
    watchDirectory: State.verificationWatchDirectory,
    trashSource: !!State.verificationTrashSource,
  });

  let sessionId = '';
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let attached = false;
  let closed = false;

  const setStatus = (state: string, title: string, detail = ''): void => {
    mounted.instance.setStatus(state, title, detail);
  };
  const setLocked = (locked: boolean): void => {
    mounted.instance.setLocked(locked);
  };
  const stopPolling = (): void => {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = null;
  };

  let m!: ModalApi;
  let openBtn!: HTMLButtonElement;
  let closeBtn!: HTMLButtonElement;

  const finishAttachment = async (result: VerificationFinishResult = {}): Promise<void> => {
    attached = true;
    stopPolling();
    await syncEntryAfterChange(entryId, { affectsStatus: true });
    const warning = result.cleanup_warning || '';
    const detail = formatVerificationAttachmentDetail(result);
    setStatus(warning ? 'done warning' : 'done', '查验单已保存', detail);
    openBtn.style.display = 'none';
    chooseBtn.style.display = 'none';
    closeBtn.textContent = '完成';
    closeBtn.classList.remove('ghost');
    closeBtn.classList.add('primary');
    toast(result.message || '查验单已保存到当前条目', warning ? 'err' : 'ok');
  };

  const chooseBtn = mkBtn('上传已有 PDF', 'ghost verification-upload', async () => {
    try {
      const res = await Api.pickFiles(false, ['PDF 文件 (*.pdf)']);
      const path = (res.paths || [])[0];
      if (!path) return;
      setStatus('working', '正在核对查验单', '确认是否属于当前发票…');
      if (!await addAttachmentWithInspectionConfirmation(entryId, path, 'inspection_pdf', '手动选择的查验单')) {
        setStatus('waiting', '已取消添加', '已有查验单保持不变。');
        return;
      }
      if (sessionId) await Api.closeInvoiceVerification(sessionId);
      await finishAttachment();
    } catch (err) {
      const message = asErrorMessage(err);
      setStatus('error', '未能添加', message);
      toast(message, 'err');
    }
  }) as HTMLButtonElement;

  const poll = async (): Promise<void> => {
    if (!sessionId || attached || closed) return;
    try {
      const result = (await confirmInspectionOperation(
        (options) => Api.invoiceVerificationStatus(sessionId, options),
        () => closed,
      )) as VerificationFinishResult | null;
      if (closed) return;
      if (!result) {
        await Api.closeInvoiceVerification(sessionId);
        sessionId = '';
        openBtn.style.display = '';
        openBtn.disabled = false;
        setLocked(false);
        setStatus('waiting', '已取消添加', '已有查验单保持不变。');
        return;
      }
      if (result.state === 'attached') {
        await finishAttachment(result);
        return;
      }
      if (result.state === 'processing') {
        setStatus('working', '正在保存并核对查验单', '处理完成后会自动归入当前条目…');
      } else if (result.auto_save_rejected && result.message) {
        setStatus('error', '还未归档', result.message);
      } else if (result.auto_state === 'failed') {
        setStatus('error', '自动查验未完成', result.auto_message
          || '可以在官网手动填写验证码，或重新打开查验。');
      } else if (result.auto_state === 'backoff') {
        setStatus('working', '官网访问过于频繁', result.auto_message
          || '正在等待后重试，请保持窗口打开。');
      } else if (result.auto_state && result.auto_state !== 'success') {
        setStatus('working', verificationAutoTitle(result.auto_state), result.auto_message || '');
      } else if (result.auto_state === 'success') {
        setStatus('working', '验证码已通过', '正在等待查验单保存…');
      } else if (result.message) {
        setStatus('error', '还未归档', result.message);
      } else if (result.window_closed) {
        setStatus('waiting', '查验窗口已关闭', '请重新查验，或上传已有 PDF。');
      }
    } catch (err) {
      setStatus('error', '检测中断', asErrorMessage(err));
      return;
    }
    pollTimer = setTimeout(poll, 1200);
  };

  openBtn = mkBtn('打开查验官网', 'primary', async () => {
    const values = mounted.instance.getFields() ?? {};
    if (!values.invoice_no || !values.invoice_date || !values.verification_value) {
      setStatus('error', '信息还不完整', '请填写发票号码、开票日期和价税合计。');
      return;
    }
    const auto = mounted.instance.isAuto() ?? false;
    openBtn.disabled = true;
    setLocked(true);
    setStatus('working', '正在打开官网',
      auto ? 'AI 会自动填写验证码并提交，请等待查验结果…' : '加载完成后请填写验证码并点击“查验”…');
    try {
      const saveChoice = mounted.instance.getSaveChoice() ?? null;
      const result = await Api.startInvoiceVerification(entryId, values, auto, saveChoice);
      sessionId = result.session_id;
      openBtn.style.display = 'none';
      setStatus('waiting', auto ? 'AI 正在自动查验' : (result.auto_save ? '请在官网填写验证码并查验' : '请在官网完成查验并打印'),
        auto ? '验证码看不清或错误时会自动换一张，最多尝试 10 次。'
          : (result.auto_save ? '发票详情出现后会自动保存，请等待「查验单已保存」。'
            : '另存为 PDF 后请等待约 1–2 秒，软件会核对并自动归入当前条目。'));
      pollTimer = setTimeout(poll, 800);
    } catch (err) {
      openBtn.disabled = false;
      setLocked(false);
      setStatus('error', '官网未打开', asErrorMessage(err));
    }
  }) as HTMLButtonElement;

  closeBtn = mkBtn('取消', 'ghost', () => m.close()) as HTMLButtonElement;
  m = modal({
    title: '在线查验',
    body,
    footer: [chooseBtn, closeBtn, openBtn],
    onClose: () => {
      closed = true;
      stopPolling();
      mounted.unmount();
      if (sessionId) Api.closeInvoiceVerification(sessionId).catch(() => {});
    },
  });
  m.foot.classList.add('verification-foot');
}

export async function openBatchVerification(ids: string[]): Promise<void> {
  if (selectionHasReimbursed(ids)) {
    toast('所选条目包含已报销条目，不可批量查验；如需调整请先撤回已报销', 'err');
    return;
  }
  const wanted = new Set(ids);
  const entries = (State.entries as ActionEntryLike[]).filter((entry) => wanted.has(entry.id) && verificationVisible(entry));
  if (!entries.length) {
    toast('所选条目的方案没有开放在线查验', 'err');
    return;
  }

  const aiReady = !!State.paymentAiAvailable;
  const body = el('div', 'verification-batch') as HTMLElement;
  let jobId = '';
  let timer: ReturnType<typeof setTimeout> | null = null;
  let done = false;
  let skippedHere = 0;

  let m!: ModalApi;
  let startBtn!: HTMLButtonElement;
  let stopBtn!: HTMLButtonElement;
  let closeBtn!: HTMLButtonElement;

  const poll = async (): Promise<void> => {
    if (!jobId || done) return;
    try {
      const job = (await Api.invoiceVerificationBatchStatus(jobId)) as VerificationBatchJob;
      mounted.instance.applyJobProgress(job, skippedHere);
      if (job.done) {
        done = true;
        stopBtn.style.display = 'none';
        closeBtn.classList.remove('ghost');
        closeBtn.classList.add('primary');
        await refreshEntries();
        return;
      }
      timer = setTimeout(poll, 1500);
    } catch (err) {
      timer = setTimeout(poll, 2500);
      mounted.instance.setSummary(`读取进度失败：${asErrorMessage(err)}`);
    }
  };

  startBtn = mkBtn('开始查验', 'primary', async () => {
    const selectedIds = mounted.instance.getSelectedEntryIds() ?? [];
    const concurrency = mounted.instance.getConcurrency() ?? 2;
    const replaceExisting = mounted.instance.getReplaceExisting() ?? false;
    startBtn.disabled = true;
    startBtn.textContent = '正在打开…';
    mounted.instance.setRunning(true);
    try {
      const job = (await Api.startInvoiceVerificationBatch(
        selectedIds,
        concurrency,
        replaceExisting,
      )) as VerificationBatchJob;
      skippedHere = entries.length - selectedIds.length;
      jobId = job.id;
      stopBtn.disabled = false;
      startBtn.style.display = 'none';
      timer = setTimeout(poll, 800);
    } catch (err) {
      startBtn.disabled = false;
      startBtn.textContent = '开始查验';
      mounted.instance.setRunning(false);
      mounted.instance.setSummary(asErrorMessage(err));
    }
  }) as HTMLButtonElement;

  stopBtn = mkBtn('取消剩余', 'ghost', async () => {
    if (!jobId) return;
    stopBtn.disabled = true;
    stopBtn.textContent = '正在取消…';
    try {
      await Api.cancelInvoiceVerificationBatch(jobId);
    } catch (err) {
      toast(asErrorMessage(err), 'err');
    }
  }) as HTMLButtonElement;
  stopBtn.disabled = true;
  closeBtn = mkBtn('关闭', 'ghost', () => m.requestClose()) as HTMLButtonElement;

  const mounted = mountVue<BatchVerificationModalHandle>(body, BatchVerificationModal, {
    entries,
    aiReady,
    onOpenDevSettings: () => {
      // 没配 Key 时从这里直接进设置，省去自己找开发者选项。
      try { localStorage.setItem('tidoc.settings.devOptionsOpen', '1'); } catch (_) { /* 忽略 */ }
      m.close();
      openSettings();
    },
    onPlanChange: (runnableCount: number) => {
      startBtn.disabled = !aiReady || !runnableCount;
    },
  });

  m = modal({
    title: '批量查验',
    body,
    wide: true,
    footer: [closeBtn, stopBtn, startBtn],
    // 关闭窗口会取消剩余条目，进行中先确认，避免误以为会在后台继续。
    guard: async () => !jobId || done || Boolean(await confirmDialog({
      title: '批量查验还在进行',
      message: '关闭窗口会取消剩余条目，已保存的查验单会保留。',
      confirmText: '取消剩余并关闭',
      cancelText: '继续查验',
    })),
    onClose: () => {
      if (timer) clearTimeout(timer);
      mounted.unmount();
      if (jobId && !done) Api.cancelInvoiceVerificationBatch(jobId).catch(() => {});
    },
  });
}

export async function maybeSetPaidFromInvoice(entryId: string): Promise<void> {
  const entry = await Api.getEntry(entryId);
  const paid = entry.fields?.paid_amount?.current || '';
  if (!entry.total) return;
  if (paid && !sameMoney(paid, entry.total)) return;
  if (await askUseInvoiceTotal(entry.total, !!paid)) {
    if (paid) return;
    await Api.updateField(entryId, 'paid_amount', entry.total, State.currentProfileId);
  } else {
    await quickPaidFlow(entry);
  }
}

export function askUseInvoiceTotal(total: string | number, alreadyDefault: boolean): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    let m!: ModalApi;
    const done = (value: boolean): void => {
      if (settled) return;
      settled = true;
      m.close();
      resolve(value);
    };
    const body = el('div', 'hint') as HTMLElement;
    const mounted = mountVue(body, UseInvoiceTotalModal);
    if (!mounted) body.textContent = '付款截图已添加。';
    m = modal({
      title: '实付金额',
      body,
      footer: [
        mkBtn('修改实付', 'ghost', () => done(false)),
        mkBtn(`${alreadyDefault ? '保持' : '按'} ${fmtMoney(total)}`, 'primary', () => done(true)),
      ],
      onClose: () => {
        mounted.unmount();
        if (!settled) {
          settled = true;
          resolve(false);
        }
      },
    });
  });
}

export async function settlePaymentAmountAfterAdd(entryId: string, paymentInfos: PaymentAddInfo[]): Promise<string> {
  if (!paymentInfos.length) return '';
  const entry = await Api.getEntry(entryId);
  const paidField = (entry.fields?.paid_amount || {}) as Partial<EntryFieldValue>;
  const paid = paidField.current || '';
  const total = entry.total || '';
  if (!State.paymentAiEnabled) {
    if (State.defaultPaidToInvoice && total && !paid) {
      await Api.updateField(entryId, 'paid_amount', total, State.currentProfileId);
      return `已按发票金额填写实付 ${fmtMoney(total)}`;
    }
    if (State.defaultPaidToInvoice && total && sameMoney(paid, total)) {
      return `付款截图已添加，实付保持 ${fmtMoney(total)}`;
    }
    return paid ? `付款截图已添加，保留当前实付 ${fmtMoney(paid)}` : '付款截图已添加';
  }
  const currentIsUserSet = !!paid
    && (paidField.value_source === 'manual' || ((!total || !sameMoney(paid, total))
      && !['payment_ai', 'payment_ocr'].includes(paidField.value_source || '')));
  const amounts = paymentInfos
    .map((info) => moneyText(info.paid_amount || info.payment_ai?.paid_amount || ''))
    .filter(Boolean);

  if (!amounts.length) {
    await maybeSetPaidFromInvoice(entryId);
    return '';
  }
  if (currentIsUserSet) {
    return `已识别付款 ${paymentAmountSummary(amounts)}，保留当前实付 ${fmtMoney(paid)}`;
  }

  const sum = sumMoneyText(amounts);
  const differsFromInvoice = !!total && !sameMoney(sum, total);
  if (paymentInfos.length === 1 && amounts.length === 1 && !differsFromInvoice && !paymentInfos[0].payment_ai?.needs_review) {
    await Api.setRecognizedPaidAmount(entryId, amounts[0]);
    return `已按付款截图填写实付 ${fmtMoney(amounts[0])}`;
  }

  const notes = Array.from(new Set(paymentInfos.map((info) => info.payment_ai?.reason).filter(Boolean) as string[])).join('；');
  const choice = await askUseRecognizedPaymentAmount(amounts, sum, paid, total, notes);
  if (choice === 'use') {
    await Api.setRecognizedPaidAmount(entryId, sum);
    return `已填写实付 ${fmtMoney(sum)}`;
  } else if (choice === 'manual') {
    await quickPaidFlow(entry);
  }
  return '';
}

export function askUseRecognizedPaymentAmount(
  amounts: Array<string | number>,
  sum: string | number,
  currentPaid: string | number = '',
  invoiceTotal: string | number = '',
  notes = '',
): Promise<RecognizedPaymentChoice> {
  return new Promise((resolve) => {
    let settled = false;
    let m!: ModalApi;
    const done = (value: RecognizedPaymentChoice): void => {
      if (settled) return;
      settled = true;
      m.close();
      resolve(value);
    };
    const body = el('div') as HTMLElement;
    const mounted = mountVue(body, RecognizedPaymentModal, {
      amountSummary: paymentAmountSummary(amounts),
      notes,
      invoiceTotalText: invoiceTotal ? fmtMoney(invoiceTotal) : '',
      invoiceMatchesSum: sameMoney(sum, invoiceTotal),
    });
    m = modal({
      title: '实付金额',
      body,
      footer: [
        mkBtn(currentPaid ? `保持当前 ${fmtMoney(currentPaid)}` : '暂不修改', 'ghost', () => done('keep')),
        mkBtn('手动填写', 'ghost', () => done('manual')),
        mkBtn(`按截图 ${fmtMoney(sum)}`, 'primary', () => done('use')),
      ],
      onClose: () => {
        mounted.unmount();
        if (!settled) {
          settled = true;
          resolve('keep');
        }
      },
    });
  });
}

export function openEntryMenu(x: number, y: number, e: ActionEntryLike, options?: ContextMenuOptions): void {
  const menu = buildEntryContextMenu(e, actualBatchId(), {
    closeMenu: () => closeEntryMenu({ restoreFocus: true }),
    openEntryDetail: (entryId) => openEntryDetail(entryId),
    quickNoteFlow: (entry) => quickNoteFlow(entry),
    tagSelectionFlow: (ids) => tagSelectionFlow(ids),
    batchEntryNoteFlow: (entry) => batchEntryNoteFlow(entry),
    doExport: (ids) => doExport(ids),
    openPrintDialog: (ids) => openPrintDialog(ids),
    quickPaidFlow: (entry) => quickPaidFlow(entry),
    quickAddAttachment: (entryId, type) => quickAddAttachment(entryId, type),
    onlineVerificationFlow: (entryId) => onlineVerificationFlow(entryId),
    openOcrDialog: (ids) => openOcrDialog(ids),
    setQuickView: (view, category) => setQuickView(view, category),
    reviewAllLines: async (entry) => {
      const texts = (entry.check_lines || []).filter((line) => !line.reviewed).map((line) => line.text);
      try {
        const detail = await Api.reviewCheckLines(entry.id, texts, true, State.currentProfileId);
        await syncEntryAfterChange(entry.id, { affectsStatus: true }, detail);
        toast(`已核对 ${texts.length} 条提醒`, 'ok');
      } catch (err) {
        toast(asErrorMessage(err), 'err');
      }
    },
    addSelectionToBatch: (ids) => addSelectionToBatch(ids),
    removeEntryFromCurrentBatch: async (entry) => {
      try {
        if (typeof HubUI !== 'undefined' && typeof HubUI.confirmAndWithdrawBeforeBatchLeave === 'function') {
          if (!(await HubUI.confirmAndWithdrawBeforeBatchLeave([entry.id], ''))) return;
        }
        const r = await Api.removeEntriesFromBatch(actualBatchId(), [entry.id]);
        State.selected.delete(entry.id);
        await refreshEntries();
        toast(r.removed ? '已移出当前批次' : '条目已不在当前批次', 'ok');
      } catch (err) {
        toast(asErrorMessage(err), 'err');
      }
    },
    quickDelete: (entry) => quickDelete(entry),
  });
  showContextMenu(menu, x, y, options);
}

// 卡片提醒弹层沿用详情的提醒行，只在明确点击核对或撤销按钮时更新。
export function openCheckMenu(x: number, y: number, e: ActionEntryLike): void {
  const lines = e.check_lines || [];
  if (!lines.length) {
    void openEntryDetail(e.id);
    return;
  }
  const run = async (texts: string[], reviewed: boolean): Promise<void> => {
    closeEntryMenu({ restoreFocus: true });
    try {
      const detail = await Api.reviewCheckLines(e.id, texts, reviewed, State.currentProfileId);
      await syncEntryAfterChange(e.id, { affectsStatus: true }, detail);
      toast(reviewed ? `已核对 ${texts.length} 条提醒` : '已撤销核对', 'ok');
    } catch (err) {
      toast(asErrorMessage(err), 'err');
    }
  };
  const menu = el('div', 'entry-context-menu check-menu') as HTMLElement;
  menu.innerHTML = checkLinesHtml(e as WorkspaceEntry);
  menu.querySelectorAll('[data-check-review]').forEach((node) => {
    const button = node as HTMLButtonElement;
    button.onclick = () => {
      const line = lines[Number(button.dataset.checkReview)];
      if (line) void run([line.text], button.dataset.reviewed === '1');
    };
  });
  const all = menu.querySelector('[data-check-review-all]') as HTMLButtonElement | null;
  if (all) all.onclick = () => void run(lines.filter((line) => !line.reviewed).map((line) => line.text), true);
  showContextMenu(menu, x, y);
}

// 「识别提醒」视图里多选后一起核对：所选条目当前的提醒全部标为已核对，有严重问题的跳过。
export async function batchReviewChecks(): Promise<void> {
  const ids = Array.from(State.selected);
  if (!ids.length) return;
  if (selectionHasReimbursed(ids)) {
    toast('所选条目包含已报销条目，不可核对修改；如需调整请先撤回已报销', 'err');
    return;
  }
  try {
    const result = await Api.reviewAllCheckLines(ids, State.currentProfileId);
    State.selected.clear();
    await refreshEntries();
    if (result.lines) toast(`已核对 ${result.entries} 个条目的 ${result.lines} 条提醒`, 'ok');
    else toast('所选条目没有待核对的提醒');
  } catch (err) {
    toast(asErrorMessage(err), 'err');
  }
}

/*
 * 右键菜单的共用部分：定位、键盘操作和关闭。鼠标右键打开时焦点不动；键盘打开
 * （options.keyboard：菜单键、Shift+F10、回车点「⋯」）时焦点进入菜单，↑↓ 移动并首尾循环，
 * Home/End 跳到头尾，Enter 或空格执行，Esc 或 Tab 关闭并把焦点还给打开前的位置。
 */
export function showContextMenu(
  menuNode: HTMLElement,
  x: number,
  y: number,
  options: ContextMenuOptions = {},
): void {
  presentContextMenu(menuNode, x, y, options, closeEntryMenu);
}

export async function batchEntryNoteFlow(e: ActionEntryLike): Promise<void> {
  const batch = State.currentBatch || await Api.getBatch(actualBatchId());
  const body = el('div') as HTMLElement;
  const mounted = mountVue<{ getValue: () => string }>(body, BatchEntryNoteModal, {
    initialValue: batch?.entry_notes?.[e.id] || '',
  });
  let m!: ModalApi;
  m = modal({
    title: '批次催办备注',
    body,
    onClose: () => mounted.unmount(),
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      mkBtn('保存', 'primary', async () => {
        try {
          const val = mounted.instance.getValue().trim();
          await Api.setBatchEntryNote(actualBatchId(), e.id, val);
          m.close();
          await refreshEntries();
          toast('批次备注已保存', 'ok');
        } catch (err) {
          toast(asErrorMessage(err), 'err');
        }
      }),
    ],
  });
  setTimeout(() => (body.querySelector('#batchEntryNote') as HTMLElement | null)?.focus(), 20);
}

export async function quickNoteFlow(e: ActionEntryLike): Promise<void> {
  const cur = (await Api.getEntry(e.id)).fields?.notes?.current || '';
  const body = el('div') as HTMLElement;
  const mounted = mountVue<{ getValue: () => string }>(body, QuickNoteModal, {
    initialValue: cur,
  });
  let m!: ModalApi;
  m = modal({
    title: '条目备注',
    body,
    onClose: () => mounted.unmount(),
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      mkBtn('保存', 'primary', async () => {
        try {
          const val = mounted.instance.getValue();
          await Api.updateField(e.id, 'notes', val, State.currentProfileId);
          m.close();
          await syncEntryAfterChange(e.id, { searchable: true, notes: true });
          toast('备注已保存', 'ok');
        } catch (err) {
          toast(asErrorMessage(err), 'err');
        }
      }),
    ],
  });
}

export async function quickDelete(e: ActionEntryLike): Promise<void> {
  if (!confirm(`确认删除「${e.seller || '该条目'}」？此操作不可撤销。`)) return;
  try {
    const result = await Api.deleteEntry(e.id);
    State.selected.delete(e.id);
    if (State.lastSelectedId === e.id) State.lastSelectedId = null;
    await refreshEntries();
    toast(result.cleanup_warning || '已删除', result.cleanup_warning ? 'err' : 'ok');
  } catch (err) {
    toast(asErrorMessage(err), 'err');
  }
}

export function closeEntryMenu(options: { restoreFocus?: boolean } = {}): void {
  dismissContextMenu(options);
}
