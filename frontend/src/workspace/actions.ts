import { PaymentAiUI } from '../payment-ai-ui';
import { RailwayUI } from '../railway-ui';
import { Api, type ApiError, type CheckLine, type Entry, type EntryFieldValue } from '../api';
import { HubUI } from '../hub-ui';
import { State } from './state';
import { $, el, esc, uiIcon, toast, taskProgress, CHECK_CATEGORY_LABEL, fmtMoney } from './common';
import { cloudRecognitionVisible } from './startup';
import { actualBatchId, refreshEntries } from './filters';
import {
  isEntryReimbursed,
  selectionHasReimbursed,
  entryMaterialRole,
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
import type { ModalApi } from '../adapter/types';

export interface InspectionInfo {
  files?: number;
  count?: number | null;
  count_scope?: string;
  checked_at?: string;
  invoice_no?: string;
}

export interface InspectionConflictAttachment {
  id: string;
  original_name?: string;
  added_at?: string;
}

export interface InspectionConflictDetail {
  existing_ids: string[];
  attachments?: InspectionConflictAttachment[];
}

export interface InspectionChoice {
  inspection_action: 'keep' | 'replace';
  inspection_existing_ids: string[];
  inspection_replace_id: string;
}

export interface PaymentAddInfo {
  paid_amount?: string;
  payment_ai?: {
    paid_amount?: string;
    needs_review?: boolean;
    reason?: string;
  };
}

export interface ContextMenuOptions {
  keyboard?: boolean;
}

export type ActionEntryLike = Omit<Partial<Entry>, 'inspection'> & {
  id: string;
  check_lines?: CheckLine[];
  inspection?: InspectionInfo | null;
};

interface VerificationExistingAttachment {
  id: string;
  name: string;
  count?: number | null;
  count_scope?: string;
  checked_at?: string;
}

interface VerificationInfoResponse {
  invoice_no?: string;
  invoice_date?: string;
  verification_value?: string;
  verification_value_label?: string;
  auto_save?: boolean;
  auto_available?: boolean;
  existing_inspections?: VerificationExistingAttachment[];
}

interface VerificationFinishResult {
  state?: string;
  message?: string;
  cleanup_warning?: string;
  source_trashed?: boolean;
  replaced?: boolean;
  auto_cost?: number | string;
  inspection?: InspectionInfo | null;
  auto_save_rejected?: boolean;
  auto_state?: string;
  auto_message?: string;
  window_closed?: boolean;
}

interface VerificationBatchItem {
  entry_id: string;
  state: string;
  auto_state?: string;
  attempts?: number;
  message?: string;
}

interface VerificationBatchJob {
  id: string;
  done: boolean;
  completed: number;
  total: number;
  succeeded: number;
  failed: number;
  skipped: number;
  cost: number;
  items?: VerificationBatchItem[];
}

interface ContextMenuElement extends HTMLElement {
  _opener?: Element | null;
  _onKeydown?: (ev: KeyboardEvent) => void;
  _onViewport?: (ev: Event) => void;
}

const onDocumentMenuClick = () => {
  closeEntryMenu();
};

// ------------------------------------------------------------------ 卡片快捷
export async function quickPaidFlow(e: ActionEntryLike): Promise<void> {
  if (isEntryReimbursed(e as WorkspaceEntry)) {
    toast('已报销锁定，如需调整请先撤回已报销', 'err');
    return;
  }
  const cur = (await Api.getEntry(e.id)).fields?.paid_amount?.current || '';
  const body = el('div') as HTMLElement;
  body.innerHTML = `
    <div class="form-row">
      <label>实付金额</label>
      <input id="qpInput" type="number" step="0.01" value="${esc(cur)}" placeholder="例如 128.50"/>
    </div>`;
  let m!: ModalApi;
  m = modal({
    title: '填写实付金额',
    body,
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      mkBtn('保存', 'primary', async () => {
        try {
          const val = (body.querySelector('#qpInput') as HTMLInputElement | null)?.value || '';
          await Api.updateField(e.id, 'paid_amount', val, State.currentProfileId);
          m.close();
          await syncEntryAfterChange(e.id, { affectsStatus: true });
          toast('实付金额已保存', 'ok');
        } catch (err) {
          toast((err as Error).message, 'err');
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
    body.innerHTML = `<p class="confirm-message">当前条目已有 ${attachments.length} 份查验单。通常只需保留一份，请确认如何处理新文件。</p>
      <div class="form-row"><label>要替换的查验单</label><select data-inspection-replace>
        ${attachments.map((att, index) => `<option value="${esc(att.id)}"${index === attachments.length - 1 ? ' selected' : ''}>${esc(att.original_name || '查验单')} · ${esc(att.added_at || '')}</option>`).join('')}
      </select></div><p class="hint">「替换」只更换所选文件。选择「仍添加一份」会保留已有材料，并加入多份查验单的识别提醒。</p>`;
    const finish = (action: 'keep' | 'replace' | null): void => {
      if (decided) return;
      decided = true;
      const replaceSelect = body.querySelector('[data-inspection-replace]') as HTMLSelectElement | null;
      const choice: InspectionChoice | null = action ? {
        inspection_action: action,
        inspection_existing_ids: detail.existing_ids,
        inspection_replace_id: replaceSelect?.value || '',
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
      onClose: () => finish(null),
      footer: [
        cancel,
        mkBtn('仍添加一份', 'ghost', () => finish('keep')),
        mkBtn('替换所选查验单', 'primary', () => finish('replace')),
      ],
    });
    cancel.focus();
  });
}

export async function confirmInspectionOperation<T = any>(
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
): Promise<any> {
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
      const infos = (await materialInfosForPaths(paths, progress)).map((info) => ({ ...info, type }));
      progress.update('正在添加截图并处理实付金额…');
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
    toast((err as Error).message, 'err');
  } finally {
    progress?.close();
  }
}

// 查验单正文里读到的次数，例如「当日第 2 次查验 · 2026-10-29 13:56」；读不出时直说读不出。
export function inspectionCountText(info?: InspectionInfo | null, withTime = true): string {
  if (!info?.count) return '未读出查验次数';
  const text = `${info.count_scope === 'day' ? '当日' : ''}第 ${info.count} 次查验`;
  return withTime && info.checked_at ? `${text} · ${info.checked_at.slice(0, 16)}` : text;
}

// 卡片「查验」按钮上的小标记：最新一份不是第 1 次时写序数（2nd、4th），读不出次数写 ?，
// 有多份查验单写 ×N；第 1 次且只有一份时不显示。查验单提醒已核对过的标记变灰。
export function inspectionCardBadge(entry: ActionEntryLike): { html: string; tip: string } {
  const info = entry.inspection;
  if (!info?.files) return { html: '', tip: '' };
  const count = Number(info.count) || 0;
  const ordinal = (n: number): string => `${n}${['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th'}`;
  const chips: string[] = [];
  if (count > 1) chips.push(ordinal(count));
  else if (!count) chips.push('?');
  if (info.files > 1) chips.push(`×${info.files}`);
  const tips = [count ? `最新一份：${inspectionCountText(info)}` : '最新一份没有读出查验次数'];
  if (info.files > 1) tips.push(`共 ${info.files} 份查验单`);
  const open = (entry.check_open || []).includes('inspection');
  return {
    html: chips.map((chip) => `<span class="inspection-count${open ? ' warn' : ''}">${esc(chip)}</span>`).join(''),
    tip: chips.length ? tips.join('；') : '',
  };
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
    toast((err as Error).message, 'err');
    return;
  }

  const watchDirectory = State.verificationWatchDirectory;
  const archiveLocationHint = watchDirectory
    ? '设置中的归档目录，或下载、桌面、文档'
    : '下载、桌面或文档';
  const saveGuide = info.auto_save
    ? '<li>官网显示发票详情后会自动保存查验单，不需要点击官网「打印」</li><li>请等待「查验单已保存」，材料会归入当前条目</li>'
    : `<li>查验成功后点击官网「打印」，在系统窗口另存为 PDF</li>
       <li>保存到${esc(archiveLocationHint)}后，请等待约 1–2 秒，软件会核对并归入当前条目</li>`;
  const existing = info.existing_inspections || [];
  const existingBlock = existing.length ? `
    <div class="verification-existing">
      <b>条目已有 ${existing.length} 份查验单</b>
      <ul>${existing.map((att) => `<li><span data-tooltip-overflow="${esc(att.name)}">${esc(att.name)}</span><small>${esc(inspectionCountText(att))}</small></li>`).join('')}</ul>
      <label><span>重新查验后</span>
        <select data-verification-save>
          ${existing.map((att, index) => `<option value="replace:${esc(att.id)}"${index === existing.length - 1 ? ' selected' : ''}>${existing.length > 1 ? `替换「${esc(att.name)}」` : '替换这份查验单'}</option>`).join('')}
          <option value="keep">另加一份，保留已有的</option>
        </select>
      </label>
      <small>同一天内重新查验，新查验单会是第 2 次或以后，条目的「识别提醒」会写明次数。没查验成功时保留已有的查验单</small>
    </div>` : '';
  const body = el('div', 'verification-flow') as HTMLElement;
  body.innerHTML = `
    <div class="verification-fields">
      <label><span>发票号码</span>
        <input data-verification-field="invoice_no" value="${esc(info.invoice_no || '')}"/>
      </label>
      <label><span>开票日期 <small>YYYYMMDD</small></span>
        <input data-verification-field="invoice_date" value="${esc(info.invoice_date || '')}" inputmode="numeric"/>
      </label>
      <label><span>${esc(info.verification_value_label || '价税合计')}</span>
        <input data-verification-field="verification_value" value="${esc(info.verification_value || '')}" inputmode="decimal"
          placeholder="按发票价税合计填写"/>
      </label>
    </div>
    ${existingBlock}
    ${info.auto_available ? `
    <label class="verification-auto">
      <input type="checkbox" data-verification-auto checked/>
      <span>用 AI 自动填写验证码</span>
      <small>识别后自动提交，看不清或填错时换一张再试，最多 10 次。验证码图片会上传到 AI 服务商，按量计费</small>
    </label>` : ''}
    <div class="verification-guide">
      <ul>
        <li>${info.auto_available
          ? '取消勾选，或 AI 没有通过验证码时，可以在官网手动填写，通常不区分大小写'
          : '验证码在官网填写，通常不区分大小写'}</li>
        ${saveGuide}
        ${!info.auto_save && State.verificationTrashSource
          ? '<li>归档完成后，原 PDF 会移到系统废纸篓或回收站</li>'
          : ''}
      </ul>
    </div>
    <div class="verification-status hidden" data-verification-status>
      <span class="verification-status-dot"></span>
      <div><b></b><small></small></div>
    </div>`;

  let sessionId = '';
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let attached = false;
  let closed = false;
  const status = body.querySelector('[data-verification-status]') as HTMLElement;
  const autoToggle = body.querySelector('[data-verification-auto]') as HTMLInputElement | null;
  const saveSelect = body.querySelector('[data-verification-save]') as HTMLSelectElement | null;
  // 开始前选好替换哪一份或另加一份，保存时就不再询问；没有已有查验单时为 null。
  const saveChoice = () => {
    if (!saveSelect) return null;
    return saveSelect.value === 'keep'
      ? { mode: 'keep' }
      : { mode: 'replace', replace_id: saveSelect.value.slice('replace:'.length) };
  };
  const fields = (): Record<string, string> => Object.fromEntries(
    [...body.querySelectorAll('[data-verification-field]')].map((node) => {
      const input = node as HTMLInputElement;
      return [input.dataset.verificationField || '', input.value.trim()];
    }),
  );
  const setStatus = (state: string, title: string, detail?: string): void => {
    status.classList.remove('hidden');
    status.className = `verification-status ${state || ''}`;
    const titleEl = status.querySelector('b');
    if (titleEl) titleEl.textContent = title;
    const detailEl = status.querySelector('small');
    if (detailEl) {
      detailEl.textContent = detail || '';
      detailEl.hidden = !detail;
    }
  };
  const stopPolling = (): void => {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = null;
  };

  let m!: ModalApi;
  let openBtn!: HTMLButtonElement;
  let closeBtn!: HTMLButtonElement;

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
      setStatus('error', '未能添加', (err as Error).message);
      toast((err as Error).message, 'err');
    }
  }) as HTMLButtonElement;

  const finishAttachment = async (result: VerificationFinishResult = {}): Promise<void> => {
    attached = true;
    stopPolling();
    await syncEntryAfterChange(entryId, { affectsStatus: true });
    const warning = result.cleanup_warning || '';
    const captchaCost = Number(result.auto_cost) > 0
      ? `验证码识别费用：${PaymentAiUI.money(Number(result.auto_cost))}。` : '';
    const countLine = result.inspection
      ? (Number(result.inspection.count) > 1
        ? `这是${inspectionCountText(result.inspection, false)}，条目的「识别提醒」里会写明次数。`
        : result.inspection.count
          ? `这是${inspectionCountText(result.inspection, false)}。`
          : '查验单正文没有读出查验次数，「识别提醒」里会请你核对。')
      : '';
    const detail = warning || ((result.source_trashed
      ? '已归入当前条目，原 PDF 已移到废纸篓或回收站。'
      : result.replaced ? '已替换原有的查验单。' : '已归入当前条目的查验材料。') + countLine + captchaCost);
    setStatus(warning ? 'done warning' : 'done', '查验单已保存', detail);
    openBtn.style.display = 'none';
    chooseBtn.style.display = 'none';
    closeBtn.textContent = '完成';
    closeBtn.classList.remove('ghost');
    closeBtn.classList.add('primary');
    toast(result.message || '查验单已保存到当前条目', warning ? 'err' : 'ok');
  };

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
        if (autoToggle) autoToggle.disabled = false;
        if (saveSelect) saveSelect.disabled = false;
        body.querySelectorAll('[data-verification-field]').forEach((node) => {
          (node as HTMLInputElement).readOnly = false;
        });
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
        const autoTitles: Record<string, string> = {
          starting: '正在打开查验平台',
          waiting: '正在读取验证码',
          recognizing: 'AI 正在识别验证码',
          submitting: '正在提交验证码',
          retry: '正在换一张验证码重试',
        };
        setStatus('working', autoTitles[result.auto_state] || 'AI 正在自动查验',
          result.auto_message || '');
      } else if (result.auto_state === 'success') {
        setStatus('working', '验证码已通过', '正在等待查验单保存…');
      } else if (result.message) {
        setStatus('error', '还未归档', result.message);
      } else if (result.window_closed) {
        setStatus('waiting', '查验窗口已关闭', '请重新查验，或上传已有 PDF。');
      }
    } catch (err) {
      setStatus('error', '检测中断', (err as Error).message);
      return;
    }
    pollTimer = setTimeout(poll, 1200);
  };

  openBtn = mkBtn('打开查验官网', 'primary', async () => {
    const values = fields();
    if (!values.invoice_no || !values.invoice_date || !values.verification_value) {
      setStatus('error', '信息还不完整', '请填写发票号码、开票日期和价税合计。');
      return;
    }
    const auto = !!(autoToggle && autoToggle.checked);
    openBtn.disabled = true;
    if (autoToggle) autoToggle.disabled = true;
    if (saveSelect) saveSelect.disabled = true;
    body.querySelectorAll('[data-verification-field]').forEach((node) => {
      (node as HTMLInputElement).readOnly = true;
    });
    setStatus('working', '正在打开官网',
      auto ? 'AI 会自动填写验证码并提交，请等待查验结果…' : '加载完成后请填写验证码并点击“查验”…');
    try {
      const result = await Api.startInvoiceVerification(entryId, values, auto, saveChoice() as any);
      sessionId = result.session_id;
      openBtn.style.display = 'none';
      setStatus('waiting', auto ? 'AI 正在自动查验' : (result.auto_save ? '请在官网填写验证码并查验' : '请在官网完成查验并打印'),
        auto ? '验证码看不清或错误时会自动换一张，最多尝试 10 次。'
          : (result.auto_save ? '发票详情出现后会自动保存，请等待「查验单已保存」。'
            : '另存为 PDF 后请等待约 1–2 秒，软件会核对并自动归入当前条目。'));
      pollTimer = setTimeout(poll, 800);
    } catch (err) {
      openBtn.disabled = false;
      if (autoToggle) autoToggle.disabled = false;
      if (saveSelect) saveSelect.disabled = false;
      body.querySelectorAll('[data-verification-field]').forEach((node) => {
        (node as HTMLInputElement).readOnly = false;
      });
      setStatus('error', '官网未打开', (err as Error).message);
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
  // 已有查验单的条目默认跳过；勾选「重新查验」后也查验，成功后替换原查验单。
  let replaceExisting = false;
  const inspectionCount = (entry: ActionEntryLike): number => Number(entry.attachment_types?.inspection_pdf || 0);
  const hasInspection = (entry: ActionEntryLike): boolean => inspectionCount(entry) > 0;
  // 查验单有未核对的提醒（读不出次数、第 2 次或以后、号码不一致、多份）：这些才最有理由重新查验。
  const flagged = (entry: ActionEntryLike): boolean => (entry.check_open || []).includes('inspection');
  const complete = (entry: ActionEntryLike): boolean => !!(entry.invoice_no && entry.invoice_date && entry.total);
  const noteFor = (entry: ActionEntryLike): string => {
    if (!complete(entry)) return '缺少发票号码、开票日期或价税合计';
    if (hasInspection(entry) && !replaceExisting) return `已有查验单${flagged(entry) ? '（有查验单提醒）' : ''}，跳过`;
    return '';
  };
  const waitingText = (entry: ActionEntryLike): string => {
    if (!hasInspection(entry)) return '等待开始';
    return inspectionCount(entry) > 1 ? '等待开始 · 成功后替换最近的一份，其余保留' : '等待开始 · 成功后替换原查验单';
  };
  const runnableCount = (): number => entries.filter((entry) => !noteFor(entry)).length;
  const reverifiableEntries = entries.filter((entry) => complete(entry) && hasInspection(entry));
  const reverifiable = reverifiableEntries.length;
  const reverifiableFlagged = reverifiableEntries.filter(flagged).length;
  const stateLabels: Record<string, string> = {
    queued: '排队中',
    opening: '正在打开',
    verifying: '自动查验中',
    done: '已保存',
    failed: '未完成',
    skipped: '已跳过',
    cancelled: '已取消',
  };
  const autoLabels: Record<string, string> = {
    waiting: '读取验证码',
    recognizing: '识别验证码',
    submitting: '提交验证码',
    retry: '重试中',
    backoff: '等待官网限流',
    success: '保存查验单',
    starting: '正在打开平台',
    failed: '未完成',
  };
  const body = el('div', 'verification-batch') as HTMLElement;
  const aiReady = !!State.paymentAiAvailable;
  body.innerHTML = `
    <div class="hint">${aiReady
      ? 'AI 自动识别验证码，每条最多 10 次；验证码图片会上传到 AI 服务商，按量计费。'
      : '尚未保存 AI 识别 Key，请先在「设置 → 开发者选项 → 付款截图 AI 识别」填写。 <button type="button" class="link-btn" data-open-dev-settings>打开设置</button>'}</div>
    <div class="verification-batch-head">
      <label>同时查验
        <select data-batch-concurrency>
          <option value="1">1 个窗口</option>
          <option value="2" selected>2 个窗口</option>
          <option value="3">3 个窗口</option>
          <option value="4">4 个窗口</option>
        </select>
      </label>
      <span data-batch-count></span>
    </div>
    ${reverifiable ? `<label class="verification-batch-replace">
      <input type="checkbox" data-batch-replace/>
      <span>已有查验单的 ${reverifiable} 条也重新查验${reverifiableFlagged ? `（${reverifiableFlagged} 条的查验单有提醒）` : ''}，成功后替换原查验单</span>
      <small>同日重验会增加查验次数并记入「识别提醒」，且需再付验证码费用；未成功条目保留原查验单。</small>
    </label>` : ''}
    <div class="verification-batch-list" data-batch-list>
      ${entries.map((entry) => `<div class="verification-batch-row" data-batch-row="${esc(entry.id)}">
          <span class="verification-batch-name">${esc(entry.invoice_no || entry.seller || '未识别销售方')}</span>
          <span class="verification-batch-amount">${entry.total ? fmtMoney(entry.total) : ''}</span>
          <span class="verification-batch-state"></span>
        </div>`).join('')}
    </div>
    <div class="verification-batch-summary hidden" data-batch-summary></div>`;
  const list = body.querySelector('[data-batch-list]') as HTMLElement;
  const concurrent = body.querySelector('[data-batch-concurrency]') as HTMLSelectElement;
  const summary = body.querySelector('[data-batch-summary]') as HTMLElement;
  const replaceBox = body.querySelector('[data-batch-replace]') as HTMLInputElement | null;
  let jobId = '';
  let timer: ReturnType<typeof setTimeout> | null = null;
  let done = false;
  let skippedHere = 0;

  let m!: ModalApi;
  let startBtn!: HTMLButtonElement;
  let stopBtn!: HTMLButtonElement;
  let closeBtn!: HTMLButtonElement;

  // 开始前按「重新查验」勾选情况刷新每行的说明和可查验数量。
  const renderPlan = (): void => {
    entries.forEach((entry) => {
      const row = list.querySelector(`[data-batch-row="${entry.id}"]`);
      if (!row) return;
      const note = noteFor(entry);
      row.classList.toggle('muted', !!note);
      const stateEl = row.querySelector('.verification-batch-state');
      if (stateEl) stateEl.textContent = note || waitingText(entry);
    });
    const runnable = runnableCount();
    const countEl = body.querySelector('[data-batch-count]');
    if (countEl) countEl.textContent = `共 ${entries.length} 条，可立即查验 ${runnable} 条`;
    startBtn.disabled = !aiReady || !runnable;
  };

  const describe = (job: VerificationBatchJob): string => {
    const cancelled = (job.items || []).filter((item) => item.state === 'cancelled').length;
    const parts = [job.done ? '已结束' : `进度 ${job.completed}/${job.total}`, `已保存 ${job.succeeded} 条`];
    if (job.failed) parts.push(`未完成 ${job.failed} 条`);
    if (cancelled) parts.push(`已取消 ${cancelled} 条`);
    if (skippedHere + job.skipped) parts.push(`跳过 ${skippedHere + job.skipped} 条`);
    if (job.cost > 0) parts.push(`识别费用 ${PaymentAiUI.money(job.cost)}`);
    return parts.join(' · ');
  };

  const render = (items: VerificationBatchItem[]): void => {
    items.forEach((item) => {
      const row = list.querySelector(`[data-batch-row="${item.entry_id}"]`);
      if (!row) return;
      row.classList.toggle('done', item.state === 'done');
      row.classList.toggle('failed', item.state === 'failed');
      row.classList.toggle('muted', item.state === 'skipped');
      const label = stateLabels[item.state] || item.state;
      const detail = item.state === 'verifying'
        ? `${autoLabels[item.auto_state || ''] || '自动查验中'}${item.attempts ? ` · 第 ${item.attempts} 次` : ''}`
        : (item.message || label);
      const stateNode = row.querySelector('.verification-batch-state') as HTMLElement | null;
      if (stateNode) {
        stateNode.textContent = detail;
        stateNode.title = item.state === 'failed' ? detail : '';
      }
    });
  };

  const poll = async (): Promise<void> => {
    if (!jobId || done) return;
    try {
      const job = (await Api.invoiceVerificationBatchStatus(jobId)) as VerificationBatchJob;
      render(job.items || []);
      summary.classList.remove('hidden');
      summary.textContent = describe(job);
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
      summary.classList.remove('hidden');
      summary.textContent = `读取进度失败：${(err as Error).message}`;
    }
  };

  startBtn = mkBtn('开始查验', 'primary', async () => {
    startBtn.disabled = true;
    startBtn.textContent = '正在打开…';
    concurrent.disabled = true;
    if (replaceBox) replaceBox.disabled = true;
    try {
      const job = (await Api.startInvoiceVerificationBatch(
        entries.filter((entry) => !noteFor(entry)).map((entry) => entry.id),
        Number(concurrent.value) || 2,
        replaceExisting,
      )) as VerificationBatchJob;
      skippedHere = entries.length - runnableCount();
      jobId = job.id;
      stopBtn.disabled = false;
      startBtn.style.display = 'none';
      timer = setTimeout(poll, 800);
    } catch (err) {
      startBtn.disabled = false;
      startBtn.textContent = '开始查验';
      concurrent.disabled = false;
      if (replaceBox) replaceBox.disabled = false;
      summary.classList.remove('hidden');
      summary.textContent = (err as Error).message;
    }
  }) as HTMLButtonElement;
  stopBtn = mkBtn('取消剩余', 'ghost', async () => {
    if (!jobId) return;
    stopBtn.disabled = true;
    stopBtn.textContent = '正在取消…';
    try {
      await Api.cancelInvoiceVerificationBatch(jobId);
    } catch (err) {
      toast((err as Error).message, 'err');
    }
  }) as HTMLButtonElement;
  stopBtn.disabled = true;
  if (replaceBox) replaceBox.onchange = () => { replaceExisting = replaceBox.checked; renderPlan(); };
  renderPlan();
  closeBtn = mkBtn('关闭', 'ghost', () => m.requestClose()) as HTMLButtonElement;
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
      if (jobId && !done) Api.cancelInvoiceVerificationBatch(jobId).catch(() => {});
    },
  });
  body.querySelector('[data-open-dev-settings]')?.addEventListener('click', () => {
    // 没配 Key 时从这里直接进设置，省去自己找开发者选项。
    try { localStorage.setItem('tidoc.settings.devOptionsOpen', '1'); } catch (_) { /* 忽略 */ }
    m.close();
    openSettings();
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
    const body = el('div', 'hint', '付款截图已添加。') as HTMLElement;
    m = modal({
      title: '实付金额',
      body,
      footer: [
        mkBtn('修改实付', 'ghost', () => done(false)),
        mkBtn(`${alreadyDefault ? '保持' : '按'} ${fmtMoney(total)}`, 'primary', () => done(true)),
      ],
      onClose: () => {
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

  const notes = [...new Set(paymentInfos.map((info) => info.payment_ai?.reason).filter(Boolean) as string[])].join('；');
  const choice = await askUseRecognizedPaymentAmount(amounts, sum, paid, total, notes);
  if (choice === 'use') {
    await Api.setRecognizedPaidAmount(entryId, sum);
    return `已填写实付 ${fmtMoney(sum)}`;
  } else if (choice === 'manual') {
    await quickPaidFlow(entry);
  }
  return '';
}

export function moneyText(value: unknown): string {
  const text = String(value ?? '').replace(/,/g, '').trim();
  if (!text) return '';
  const n = Number(text);
  if (!isFinite(n) || n < 0) return '';
  return n.toFixed(2);
}

export function sumMoneyText(values: Array<string | number>): string {
  const cents = values.reduce<number>((acc, v) => acc + Math.round(Number(v) * 100), 0);
  return (cents / 100).toFixed(2);
}

export function paymentAmountSummary(amounts: Array<string | number>): string {
  if (amounts.length === 1) return String(fmtMoney(amounts[0]));
  return `${amounts.map((a) => fmtMoney(a)).join(' + ')} = ${fmtMoney(sumMoneyText(amounts))}`;
}

export function askUseRecognizedPaymentAmount(
  amounts: Array<string | number>,
  sum: string | number,
  currentPaid: string | number = '',
  invoiceTotal: string | number = '',
  notes = '',
): Promise<'keep' | 'manual' | 'use'> {
  return new Promise((resolve) => {
    let settled = false;
    let m!: ModalApi;
    const done = (value: 'keep' | 'manual' | 'use'): void => {
      if (settled) return;
      settled = true;
      m.close();
      resolve(value);
    };
    const body = el('div') as HTMLElement;
    body.innerHTML = `
      <div class="hint">识别到付款金额：${esc(paymentAmountSummary(amounts))}</div>
      ${notes ? `<div class="hint warn">${esc(notes)}</div>` : ''}
      ${invoiceTotal ? `<div class="hint">发票金额：${fmtMoney(invoiceTotal)}${
        sameMoney(sum, invoiceTotal) ? '' : '，与截图金额不一致，请确认。'
      }</div>` : ''}`;
    m = modal({
      title: '实付金额',
      body,
      footer: [
        mkBtn(currentPaid ? `保持当前 ${fmtMoney(currentPaid)}` : '暂不修改', 'ghost', () => done('keep')),
        mkBtn('手动填写', 'ghost', () => done('manual')),
        mkBtn(`按截图 ${fmtMoney(sum)}`, 'primary', () => done('use')),
      ],
      onClose: () => {
        if (!settled) {
          settled = true;
          resolve('keep');
        }
      },
    });
  });
}

export function openEntryMenu(x: number, y: number, e: ActionEntryLike, options?: ContextMenuOptions): void {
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
    b.onclick = async () => { closeEntryMenu({ restoreFocus: true }); await fn(); };
    menu.appendChild(b);
  };
  const sep = (): void => {
    if (!menu.lastElementChild || menu.lastElementChild.classList.contains('menu-sep')) return;
    const d = el('div', 'menu-sep') as HTMLElement;
    d.setAttribute('role', 'separator');
    menu.appendChild(d);
  };
  const reimbLocked = isEntryReimbursed(e as WorkspaceEntry);
  if (reimbLocked) {
    item('打开详情', () => openEntryDetail(e.id), { keys: 'Enter', icon: 'eye' });
    sep();
    item('编辑条目备注', () => quickNoteFlow(e), { icon: 'note' });
    item('打标签', () => tagSelectionFlow([e.id]), { icon: 'tag' });
    if (actualBatchId()) item('批次催办备注', () => batchEntryNoteFlow(e), { icon: 'pencil' });
    sep();
    item('导出', () => doExport([e.id]), { icon: 'upload' });
    item('打印', () => openPrintDialog([e.id]), { icon: 'doc' });
    showContextMenu(menu, x, y, options);
    return;
  }
  // 方案关掉快捷操作或隐藏起来的材料角色不进菜单；旧条目没有方案角色时保持原有菜单。
  const hasRoles = !!e.material_roles?.length;
  const roleQuick = (roleId: string): boolean => {
    const role = entryMaterialRole(e, roleId);
    return hasRoles ? !!role && role.presentation !== 'hidden' && !!role.quick_action : true;
  };
  item('打开详情', () => openEntryDetail(e.id), { keys: 'Enter', icon: 'eye' });
  sep();
  item('填写实付金额', () => quickPaidFlow(e), { icon: 'wallet' });
  if (roleQuick('payment_screenshot')) item('添加付款截图', () => quickAddAttachment(e.id, 'payment_screenshot'), { icon: 'image' });
  if (roleQuick('inspection_pdf') && verificationVisible(e) && !(typeof RailwayUI !== 'undefined' && RailwayUI.isRailway(e as any))) {
    item(e.has_inspection ? '重新在线查验' : '在线查验', () => onlineVerificationFlow(e.id), { icon: 'inspect' });
  }
  if (roleQuick('inspection_pdf')) item('上传已有查验单', () => quickAddAttachment(e.id, 'inspection_pdf'), { icon: 'upload' });
  item('添加发票 PDF', () => quickAddAttachment(e.id, 'invoice_pdf'), { icon: 'pdf' });
  if (cloudRecognitionVisible()) item('云识别', () => openOcrDialog([e.id]), { icon: 'cloud' });
  sep();
  item('编辑条目备注', () => quickNoteFlow(e), { icon: 'note' });
  item('打标签', () => tagSelectionFlow([e.id]), { icon: 'tag' });
  // 有待核对的提醒时，可以直接跳到同类提醒，或在不打开详情的情况下整条标为已核对。
  (e.check_open || []).forEach((id) => {
    if (State.quickView === 'warning' && State.checkCategory === id) return;
    item(`只看「${id === 'other' ? '其他' : CHECK_CATEGORY_LABEL[id]}」提醒`, () => setQuickView('warning', id), { icon: 'filter' });
  });
  if (e.check_status === 'warning' && (e.check_open || []).length) {
    item('提醒全部标为已核对', async () => {
      const texts = (e.check_lines || []).filter((line) => !line.reviewed).map((line) => line.text);
      try {
        const detail = await Api.reviewCheckLines(e.id, texts, true, State.currentProfileId);
        await syncEntryAfterChange(e.id, { affectsStatus: true }, detail);
        toast(`已核对 ${texts.length} 条提醒`, 'ok');
      } catch (err) {
        toast((err as Error).message, 'err');
      }
    }, { icon: 'checkCircle' });
  }
  if (actualBatchId()) item('批次催办备注', () => batchEntryNoteFlow(e), { icon: 'pencil' });
  if (actualBatchId()) item('移动到其他批次…', () => addSelectionToBatch([e.id]), { icon: 'folder' });
  item(actualBatchId() ? '移出当前批次' : '批次', async () => {
    if (actualBatchId()) {
      try {
        if (typeof HubUI !== 'undefined' && typeof HubUI.confirmAndWithdrawBeforeBatchLeave === 'function') {
          if (!(await HubUI.confirmAndWithdrawBeforeBatchLeave([e.id], ''))) return;
        }
        const r = await Api.removeEntriesFromBatch(actualBatchId(), [e.id]);
        State.selected.delete(e.id);
        await refreshEntries();
        toast(r.removed ? '已移出当前批次' : '条目已不在当前批次', 'ok');
      } catch (err) {
        toast((err as Error).message, 'err');
      }
      return;
    }
    await addSelectionToBatch([e.id]);
  }, { icon: actualBatchId() ? 'folderOutput' : 'folder' });
  if (HubUI.isConnected()) {
    const hubLinked = HubUI.matchesCurrentHub(e.hub) && e.hub?.space_id && e.hub?.review_state !== 'withdrawn';
    const inSharedBatch = typeof HubUI.entrySharedBatch === 'function' ? HubUI.entrySharedBatch(e as any) : null;
    const canPushItem = (hubLinked && (e.hub?.review_state !== 'locked' || HubUI.isAdmin()))
      || (!hubLinked && !!inSharedBatch);
    const canReviewItem = HubUI.matchesCurrentHub(e.hub) && HubUI.isAdmin() && e.hub?.review_state !== 'withdrawn';
    const canWithdrawItem = HubUI.matchesCurrentHub(e.hub) && e.hub?.review_state !== 'withdrawn'
      && (e.hub?.review_state !== 'locked' || HubUI.isAdmin());
    if (canPushItem || canReviewItem || canWithdrawItem) sep();
    if (hubLinked && (e.hub?.review_state !== 'locked' || HubUI.isAdmin())) {
      item('上传更新到共享区', () => HubUI.pushEntryUpdate(e as any), { icon: 'cloudUpload' });
    } else if (!hubLinked && inSharedBatch) {
      item('上传到当前共享区', () => HubUI.pushEntryUpdate(e as any), { icon: 'cloudUpload' });
    }
    if (canReviewItem) {
      if (typeof HubUI.canQuickApprove === 'function' && HubUI.canQuickApprove(e as any)) {
        item('审核通过并锁定', () => HubUI.quickApproveEntry(e as any), { icon: 'checkCircle' });
        item('退回修改…', () => HubUI.openReturnDialog(e as any), { icon: 'rotateCcw' });
      } else if (typeof HubUI.canRevertReview === 'function' && HubUI.canRevertReview(e as any)) {
        item('恢复待审核', () => HubUI.quickRevertReview(e as any), { icon: 'rotateCcw' });
      }
      item('共享区审核状态', () => HubUI.openReviewDialog(e as any), { icon: 'checkCircle' });
    }
    if (canWithdrawItem) {
      item('从共享区撤回', () => HubUI.withdrawEntryFlow(e as any), { icon: 'rotateCcw' });
    }
  }
  sep();
  item('删除条目', () => quickDelete(e), { danger: true, icon: 'trash' });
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
      toast((err as Error).message, 'err');
    }
  };
  const menu = el('div', 'entry-context-menu check-menu') as ContextMenuElement;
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
  const ids = [...State.selected] as string[];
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
    toast((err as Error).message, 'err');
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
  { keyboard = false }: ContextMenuOptions = {},
): void {
  const menu = menuNode as ContextMenuElement;
  closeEntryMenu();
  const items = [...menu.querySelectorAll('button')] as HTMLButtonElement[];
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
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8)) + 'px';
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
    if (ev.key === 'Escape') { handled(); closeEntryMenu({ restoreFocus: true }); }
    else if (ev.key === 'Tab') { ev.preventDefault(); closeEntryMenu({ restoreFocus: true }); }
    else if (ev.key === 'ArrowDown') { handled(); focusItem(current + 1); }
    else if (ev.key === 'ArrowUp') { handled(); focusItem(current < 0 ? -1 : current - 1); }
    else if (ev.key === 'Home') { handled(); focusItem(0); }
    else if (ev.key === 'End') { handled(); focusItem(-1); }
    // 在菜单外按了别的键：菜单收起，这个键照常生效。
    else if (!menu.contains(ev.target as Node | null) && !['Shift', 'Control', 'Alt', 'Meta'].includes(ev.key)) closeEntryMenu();
  };
  menu._onViewport = (ev: Event) => {
    if (ev && ev.target instanceof Node && menu.contains(ev.target)) return;
    closeEntryMenu();
  };
  document.addEventListener('keydown', menu._onKeydown, true);
  window.addEventListener('resize', menu._onViewport, true);
  window.addEventListener('scroll', menu._onViewport, true);
  setTimeout(() => { if (menu.isConnected) document.addEventListener('click', onDocumentMenuClick, { once: true }); }, 0);
  if (keyboard) items[0]?.focus();
}

export async function batchEntryNoteFlow(e: ActionEntryLike): Promise<void> {
  const batch = State.currentBatch || await Api.getBatch(actualBatchId());
  const body = el('div') as HTMLElement;
  body.innerHTML = `<div class="form-row"><textarea id="batchEntryNote" rows="4" placeholder="这条在本批次中的催办事项">${esc(batch?.entry_notes?.[e.id] || '')}</textarea></div>`;
  let m!: ModalApi;
  m = modal({
    title: '批次催办备注',
    body,
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      mkBtn('保存', 'primary', async () => {
        try {
          const val = (body.querySelector('#batchEntryNote') as HTMLTextAreaElement | null)?.value.trim() || '';
          await Api.setBatchEntryNote(actualBatchId(), e.id, val);
          m.close();
          await refreshEntries();
          toast('批次备注已保存', 'ok');
        } catch (err) {
          toast((err as Error).message, 'err');
        }
      }),
    ],
  });
  setTimeout(() => (body.querySelector('#batchEntryNote') as HTMLElement | null)?.focus(), 20);
}

export async function quickNoteFlow(e: ActionEntryLike): Promise<void> {
  const cur = (await Api.getEntry(e.id)).fields?.notes?.current || '';
  const body = el('div') as HTMLElement;
  body.innerHTML = `
    <div class="form-row" style="margin-top:14px">
      <label>条目备注</label>
      <textarea id="qnInput" rows="5" style="width:100%;font-family:inherit;font-size:13px;padding:10px;border-radius:9px;border:1px solid var(--line);resize:vertical">${esc(cur)}</textarea>
    </div>`;
  let m!: ModalApi;
  m = modal({
    title: '条目备注',
    body,
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      mkBtn('保存', 'primary', async () => {
        try {
          const val = (body.querySelector('#qnInput') as HTMLTextAreaElement | null)?.value || '';
          await Api.updateField(e.id, 'notes', val, State.currentProfileId);
          m.close();
          await syncEntryAfterChange(e.id, { searchable: true, notes: true });
          toast('备注已保存', 'ok');
        } catch (err) {
          toast((err as Error).message, 'err');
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
    toast((err as Error).message, 'err');
  }
}

export function closeEntryMenu({ restoreFocus = false }: { restoreFocus?: boolean } = {}): void {
  const menu = $('.entry-context-menu') as ContextMenuElement | null;
  if (!menu) return;
  if (menu._onKeydown) document.removeEventListener('keydown', menu._onKeydown, true);
  if (menu._onViewport) {
    window.removeEventListener('resize', menu._onViewport, true);
    window.removeEventListener('scroll', menu._onViewport, true);
  }
  document.removeEventListener('click', onDocumentMenuClick);
  menu.remove();
  if (restoreFocus && menu._opener instanceof HTMLElement && menu._opener.isConnected) {
    menu._opener.focus({ preventScroll: true });
  }
}
