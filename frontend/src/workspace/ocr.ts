import { createApp } from 'vue';
import PaymentAiSummaryList from '../payment/PaymentAiSummaryList.vue';
import { PaymentAiUI, type PaymentAiConfig, type PaymentAiJobState } from '../payment-ai-ui';
import type { ModalApi } from '../adapter/types';
import { AdapterUI } from '../adapter-ui';
import { Api } from '../api';
import { State } from './state';
import { $, el, esc, toast, taskProgress, OCR_FIELD_LABEL, OCR_CONSOLE_URL, fmtMoney } from './common';
import { refreshOcrStatus, cloudRecognitionVisible, ocrReady } from './startup';
import { refreshEntries } from './filters';
import { renderEntries, isEntryReimbursed, selectionHasReimbursed, reopenEntryDetail } from './entries';
import { modal, mkBtn } from './modal';
import { openSettings } from './settings';
import { openUpdateDialog } from './help';
import { openEntryDetail } from './detail';

interface OcrStatus {
  available: boolean;
  credentials_configured?: boolean;
  needs_repair?: boolean;
}

interface OcrPreviewEntry {
  entry_id: string;
  invoice_no?: string;
  seller?: string;
  is_railway: boolean;
  has_invoice_pdf: boolean;
  page_count?: number;
  has_invoice_xml: boolean;
  existing_result?: boolean;
  existing_current_result?: boolean;
  pending_count?: number;
}

interface OcrPreviewResponse {
  entries?: OcrPreviewEntry[];
}

interface InvoiceRecognitionPreview {
  total?: number;
  pending?: number;
  current?: number;
  older?: number;
  newer?: number;
  unknown?: number;
  changed?: number;
  pending_ids?: string[];
}

interface PaymentRecognitionPreview {
  total?: number;
  pending?: number;
  current?: number;
  enabled?: boolean;
}

interface RecognitionPreviewResponse {
  invoice?: InvoiceRecognitionPreview;
  payment?: PaymentRecognitionPreview;
}

interface OcrSummaryRow {
  entry_id: string;
  ok: boolean;
  error?: string;
  applied_fields?: string[];
  items_replaced?: boolean;
  local_preferred_fields?: string[];
  pending_count?: number;
}

interface OcrSkippedRow {
  entry_id: string;
  reason?: string;
}

interface OcrRecognitionResponse {
  called?: number;
  results?: OcrSummaryRow[];
  skipped?: OcrSkippedRow[];
}

export interface OcrItemLike {
  name?: string | null;
  actual_name?: string | null;
  spec?: string | null;
  unit?: string | null;
  quantity?: string | number | null;
  total?: string | number | null;
}

export interface OcrAppliedFieldChange {
  field: string;
  label?: string;
  before: string | number | null | undefined;
  after: string | number | null | undefined;
  action?: string;
}

export interface OcrAppliedItemsChange {
  before: OcrItemLike[];
  after: OcrItemLike[];
}

export interface OcrAppliedChanges {
  fields?: OcrAppliedFieldChange[];
  items?: OcrAppliedItemsChange | null;
  inferred_from_legacy?: boolean;
}

interface OcrPlanFieldRow {
  field: string;
  label: string;
  local: string;
  ocr: string;
  action: string;
}

interface OcrPlan {
  closure_pass?: boolean;
  field_rows?: OcrPlanFieldRow[];
  items_differ?: boolean;
  items_action?: string;
  pending?: string[];
}

interface OcrLatestRecord {
  created_at: string;
  file_name?: string;
  api_calls?: number;
}

interface OcrLatestFailedRecord {
  error?: string;
}

interface OcrResultView {
  plan?: OcrPlan | null;
  latest?: OcrLatestRecord | null;
  latest_failed?: OcrLatestFailedRecord | null;
  ocr_items?: OcrItemLike[];
  stale?: boolean;
  page_count?: number;
  page_coverage_stale?: boolean;
  call_count?: number;
  applied_changes?: OcrAppliedChanges | null;
}

interface ApplyOcrFieldResponse {
  pending?: string[];
}

export interface ReparseFailure {
  entry_id: string;
  error?: string;
}

interface RerecognizeInvoiceResult {
  processed: number;
  resolved: number;
  remaining: number;
  failed: ReparseFailure[];
  results: unknown[];
  skipped_current: number;
  skipped_newer: number;
}

interface RerecognizeResponse {
  invoice?: Partial<RerecognizeInvoiceResult> | null;
}

const OCR_FIELD_LABELS: Record<string, string> = OCR_FIELD_LABEL;

function errMsg(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String((error as { message?: unknown }).message ?? error);
  }
  return String(error);
}

// ------------------------------------------------------------------ 阿里云 OCR
export function updateOcrSuggestBar(): void {
  const bar = $('#ocrSuggestBar') as HTMLElement | null;
  if (!bar) return;
  const applicable = State.quickView === 'warning'
    ? State.entries.filter((entry) =>
        entry.invoice_type !== 'railway' && entry.attachment_types?.invoice_pdf && !entry.attachment_types?.invoice_xml && !entry.ocr_recognized && !isEntryReimbursed(entry))
    : [];
  if (!applicable.length || !ocrReady()) {
    bar.classList.add('hidden');
    bar.innerHTML = '';
    return;
  }
  bar.classList.remove('hidden');
  bar.innerHTML = `
    <span class="ocr-suggest-text">当前视图有 ${applicable.length} 张发票尚未用阿里云识别</span>
    <button class="btn small" id="ocrSuggestRun">识别全部</button>`;
  const suggestRunBtn = bar.querySelector<HTMLButtonElement>('#ocrSuggestRun');
  if (suggestRunBtn) {
    suggestRunBtn.onclick = () => {
      const ids = applicable.map((entry) => entry.id);
      State.selected = new Set(ids);
      State.lastSelectedId = null;
      renderEntries();
      void openOcrDialog(ids);
    };
  }
}

export async function openOcrDialog(ids: string[]): Promise<void> {
  if (!ids?.length) { toast('请先选择条目', 'err'); return; }
  if (selectionHasReimbursed(ids)) {
    toast('所选条目包含已报销条目，不可云识别修改；如需调整请先撤回已报销', 'err');
    return;
  }
  let status: OcrStatus;
  let preview: OcrPreviewResponse;
  let recognition: RecognitionPreviewResponse;
  let paymentAi: PaymentAiConfig;
  try {
    [status, preview, recognition, paymentAi] = await Promise.all([
      Api.ocrComponentStatus() as Promise<OcrStatus>,
      Api.ocrPreview(ids) as Promise<OcrPreviewResponse>,
      Api.recognitionPreview(ids) as Promise<RecognitionPreviewResponse>,
      Api.paymentAiSettings() as Promise<PaymentAiConfig>,
    ]);
  } catch (error) { toast(errMsg(error), 'err'); return; }
  State.ocrStatus = status;
  const invoiceAllowed = AdapterUI.settings()['assist.cloud_ocr_visible'] !== false;
  const invoiceReady = status.available && status.credentials_configured && invoiceAllowed;
  const paymentReady = Boolean(paymentAi.available);
  const payment: PaymentRecognitionPreview = recognition.payment || {};
  const entries = preview.entries || [];
  const railwayCount = entries.filter((it) => it.is_railway).length;
  const withPdf = entries.filter((it) => it.has_invoice_pdf && !it.is_railway);
  const xmlCount = withPdf.filter((it) => it.has_invoice_xml).length;
  const existingCount = withPdf.filter((it) => it.existing_current_result).length;
  const canSkipExisting = ids.length > 1 && existingCount > 0;
  const noPdfCount = entries.filter((it) => !it.has_invoice_pdf).length;
  // 只剩已识别过的发票时默认不勾，避免顺手点「开始识别」重复计费。
  const invoiceFresh = withPdf.length - existingCount;
  const invoiceNote = invoiceReady
    ? (!withPdf.length ? '所选条目没有发票 PDF'
      : !invoiceFresh ? `${withPdf.length} 张都已识别过，再识别会重复计费`
      : `${invoiceFresh} 张未识别${existingCount ? ` · ${existingCount} 张已识别过` : ''}`)
    : !invoiceAllowed ? '方案未开启发票云识别'
    : !status.available ? `${status.needs_repair ? 'OCR 识别组件需要修复' : '需先安装 OCR 识别组件'} <button class="link-btn" type="button" id="cloudInstallOcr">${status.needs_repair ? '修复组件' : '安装组件'}</button>`
    : '未填写阿里云 AccessKey';
  const paymentNote = !paymentReady ? '未填写 AI 识别 Key'
    : !payment.total ? '所选条目没有付款截图'
    : payment.pending ? `${payment.pending} 张待识别${payment.current ? ` · ${payment.current} 张已识别` : ''}`
    : `${payment.current} 张都已识别`;
  const railwaySkipNote = railwayCount ? ` · ${railwayCount} 张铁路客票无需发票云识别` : '';
  const invoiceDefault = invoiceReady && invoiceFresh > 0 && !(paymentReady && payment.pending);

  const body = el('div') as HTMLDivElement;
  body.innerHTML = `
    <div class="recognition-choice-list">
      <label class="recognition-choice${invoiceReady && withPdf.length ? '' : ' disabled'}"><input type="checkbox" id="cloudInvoice" ${invoiceDefault ? 'checked' : ''} ${invoiceReady && withPdf.length ? '' : 'disabled'}/><span><b>发票 · 阿里云 OCR</b><small>${invoiceNote}${railwaySkipNote}</small></span></label>
      <label class="recognition-choice${paymentReady && payment.pending ? '' : ' disabled'}"><input type="checkbox" id="cloudPayment" ${paymentReady && payment.pending ? 'checked' : ''} ${paymentReady && payment.pending ? '' : 'disabled'}/><span><b>付款截图 · AI</b><small>${paymentNote}</small></span></label>
    </div>
    <div class="cloud-estimate" id="cloudInvoiceOptions" hidden>
      <div>发票：识别 <b id="ocrInvoiceCount">0</b> 张，调用 <b id="ocrCallCount">0</b> 次 · 阿里云每月有免费额度，超出按量计费 <button class="link-btn" id="ocrQuotaLink">查看额度</button></div>
      ${canSkipExisting ? `<label class="chk"><input type="checkbox" id="ocrSkipExisting" checked/> 跳过已识别过的 ${existingCount} 条</label>` : ''}
      ${xmlCount ? `<label class="chk"><input type="checkbox" id="ocrIncludeXml"/> 包含已有 XML 的 ${xmlCount} 条（仅作比对，同样计费）</label>` : ''}
      ${noPdfCount ? `<div class="bindle-inline-note">${noPdfCount} 条无发票 PDF，将自动跳过</div>` : ''}
    </div>
    <div class="cloud-estimate" id="cloudPaymentEstimate" hidden></div>
    <div class="cloud-settings-line">Key 和费用在「设置 › 开发者选项」 <button class="link-btn" id="cloudSettings">打开设置</button></div>`;

  const cloudInvoice = body.querySelector<HTMLInputElement>('#cloudInvoice')!;
  const cloudPayment = body.querySelector<HTMLInputElement>('#cloudPayment')!;
  const cloudSettingsBtn = body.querySelector<HTMLButtonElement>('#cloudSettings');
  if (cloudSettingsBtn) {
    cloudSettingsBtn.onclick = () => {
      // 从这里进设置就是为了改 Key 或费用，直接展开开发者选项。
      try { localStorage.setItem('tidoc.settings.devOptionsOpen', '1'); } catch (_) { /* 忽略 */ }
      m.close(); openSettings();
    };
  }
  body.querySelector('#cloudInstallOcr')?.addEventListener('click', (event: Event) => {
    event.preventDefault(); m.close(); openUpdateDialog();
  });
  const countEl = body.querySelector<HTMLElement>('#ocrCallCount')!;
  const invoiceCountEl = body.querySelector<HTMLElement>('#ocrInvoiceCount')!;
  body.querySelector('#ocrQuotaLink')?.addEventListener('click', () => {
    Api.openExternalUrl(OCR_CONSOLE_URL).catch((e: Error) => toast(e.message, 'err'));
  });
  const chk = body.querySelector<HTMLInputElement>('#ocrIncludeXml');
  const skipChk = body.querySelector<HTMLInputElement>('#ocrSkipExisting');
  const eligibleEntries = (): OcrPreviewEntry[] => {
    const includeXml = !!(chk && chk.checked);
    const skipExisting = !!(skipChk && skipChk.checked);
    return withPdf.filter((it) =>
      (includeXml || !it.has_invoice_xml)
      && (!skipExisting || !it.existing_current_result)
    );
  };
  let runBtn: HTMLButtonElement | null = null;
  const renderCount = (): void => {
    const eligible = eligibleEntries();
    const invoiceOptionsEl = body.querySelector<HTMLElement>('#cloudInvoiceOptions');
    if (invoiceOptionsEl) invoiceOptionsEl.hidden = !cloudInvoice.checked;
    const estimate = body.querySelector<HTMLElement>('#cloudPaymentEstimate');
    if (estimate) {
      estimate.hidden = !cloudPayment.checked;
      estimate.textContent = `付款截图：识别 ${payment.pending || 0} 张 · ${paymentAi.pricing?.period || ''}时段预计 ${PaymentAiUI.money(paymentAi.estimated_per_100 == null ? null : paymentAi.estimated_per_100 * (payment.pending || 0) / 100)} · 能确定的金额会直接填入实付`;
    }
    if (runBtn) runBtn.disabled = !cloudInvoice.checked && !cloudPayment.checked;
    invoiceCountEl.textContent = String(eligible.length);
    countEl.textContent = String(eligible.reduce((sum, item) => sum + Math.max(1, Number(item.page_count) || 1), 0));
  };
  cloudInvoice.onchange = renderCount;
  cloudPayment.onchange = renderCount;
  if (chk) chk.onchange = renderCount;
  if (skipChk) skipChk.onchange = renderCount;
  renderCount();

  runBtn = mkBtn('开始识别', 'primary', async () => {
    if (!runBtn) return;
    runBtn.disabled = true;
    runBtn.textContent = '识别中…';
    const includeXml = !!(chk && chk.checked);
    const skipExisting = !!(skipChk && skipChk.checked);
    const targets = cloudInvoice.checked ? eligibleEntries().map((it) => it.entry_id) : [];
    if (!targets.length && !cloudPayment.checked) { toast('请选择可识别的材料', 'err'); runBtn.disabled = false; runBtn.textContent = '开始识别'; return; }

    const progress = taskProgress(targets.length ? `阿里云 OCR 识别发票 0/${targets.length} 张…` : '付款截图 AI 识别：准备中…');
    const rows: OcrSummaryRow[] = [];
    const skipped: OcrSkippedRow[] = [];
    let done = 0;
    let apiCalls = 0;
    for (const entryId of targets) {
      try {
        const r = await Api.runOcrRecognition(
          [entryId], { include_xml: includeXml, skip_existing: skipExisting }
        ) as OcrRecognitionResponse;
        apiCalls += Number(r.called || 0);
        const row = (r.results || [])[0];
        if (row) rows.push(row);
        else (r.skipped || []).forEach((s) => skipped.push(s));
      } catch (e) {
        rows.push({ entry_id: entryId, ok: false, error: errMsg(e) });
      }
      done += 1;
      progress.update(`阿里云 OCR 识别发票 ${done}/${targets.length} 张…`);
    }
    let paymentJob: PaymentAiJobState | null = null;
    if (cloudPayment.checked) {
      try {
        paymentJob = await PaymentAiUI.run({ entryIds: ids }, progress);
      } catch (error) { toast(errMsg(error), 'err'); }
    }
    progress.close();
    m.close();
    State.selected.clear();
    await refreshEntries();
    refreshOcrStatus();
    if (targets.length || paymentJob?.entries?.length) showOcrSummary(targets.length ? rows : null, skipped, apiCalls, paymentJob);
  }) as HTMLButtonElement;

  const m: ModalApi = modal({
    title: '云识别',
    body,
    footer: [mkBtn('取消', 'ghost', () => m.close()), runBtn],
  });
  renderCount();
}

export function showOcrSummary(
  rows: OcrSummaryRow[] | null,
  skipped: OcrSkippedRow[] | null,
  total: number,
  paymentJob: PaymentAiJobState | null = null,
): void {
  const labelFor = (entryId: string): string => {
    const entry = State.entries.find((it) => it.id === entryId);
    if (!entry) return '条目';
    return entry.invoice_no ? `发票 ${entry.invoice_no}` : (entry.seller || '未识别销售方');
  };
  const okCount = (rows || []).filter((r) => r.ok).length;
  const pendingCount = (rows || []).filter((r) => r.ok && r.pending_count).length;
  const failedCount = (rows || []).filter((r) => !r.ok).length;
  const rowHtml = (rows || []).map((r) => {
    if (!r.ok) {
      return `<div class="ocr-summary-row err">
        <span class="ocr-summary-icon">✗</span>
        <span class="ocr-summary-label">${esc(labelFor(r.entry_id))}</span>
        <span class="ocr-summary-note">${esc(r.error || '识别失败')}</span>
      </div>`;
    }
    const bits: string[] = [];
    if (r.applied_fields?.length) bits.push(`已补齐 ${r.applied_fields.map((f) => OCR_FIELD_LABELS[f] || f).join('、')}`);
    if (r.items_replaced) bits.push('明细已按识别结果修复');
    if (r.local_preferred_fields?.length) bits.push(
      `已保留软件识别的 ${r.local_preferred_fields.map((f) => OCR_FIELD_LABELS[f] || f).join('、')}`
    );
    if (r.pending_count) bits.push(`${r.pending_count} 项差异待确认`);
    if (!bits.length) bits.push('与当前数据一致');
    return `<button class="ocr-summary-row${r.pending_count ? ' warn' : ' ok'}" data-ocr-goto="${esc(r.entry_id)}">
      <span class="ocr-summary-icon">${r.pending_count ? '!' : '✓'}</span>
      <span class="ocr-summary-label">${esc(labelFor(r.entry_id))}</span>
      <span class="ocr-summary-note">${esc(bits.join(' · '))}</span>
    </button>`;
  }).join('');
  const skippedHtml = (skipped || []).map((s) => `
    <div class="ocr-summary-row muted">
      <span class="ocr-summary-icon">–</span>
      <span class="ocr-summary-label">${esc(labelFor(s.entry_id))}</span>
      <span class="ocr-summary-note">${esc(s.reason || '跳过')}</span>
    </div>`).join('');
  const heads: string[] = [];
  if (rows) heads.push(`发票调用 ${total} 次 · 成功 ${okCount}${pendingCount ? ` · 待确认 ${pendingCount}` : ''}${failedCount ? ` · 失败 ${failedCount}` : ''}`);

  if (paymentJob) {
    const filled = (paymentJob.entries || []).filter((row) => row.applied).length;
    const flagged = (paymentJob.entries || []).filter((row) => row.notes?.length).length;
    heads.push(`付款截图识别 ${(paymentJob as PaymentAiJobState & { recognized?: number }).recognized ?? paymentJob.completed} 张${filled ? ` · 填入实付 ${filled} 条` : ''}${flagged ? ` · 需核对 ${flagged} 条` : ''}${paymentJob.failed ? ` · 失败 ${paymentJob.failed} 张` : ''}`);
  }
  const section = (title: string, html: string): string => `<div class="cloud-summary-title">${title}</div>${html}`;
  const invoiceHtml = rows ? `<div class="ocr-summary-list">${rowHtml || '<div class="hint">没有识别结果。</div>'}</div>${skippedHtml ? `<div class="ocr-summary-list muted-list">${skippedHtml}</div>` : ''}` : '';
  const paymentHtml = paymentJob?.entries?.length ? '<div class="ocr-summary-list" data-payment-summary></div>' : '';
  const paymentList = paymentHtml ? createApp(PaymentAiSummaryList, {
    job: paymentJob,
    onGotoEntry: (id: string) => { m.close(); openEntryDetail(id); },
  }) : null;
  const both = invoiceHtml && paymentHtml;
  const m: ModalApi = modal({
    title: '云识别完成',
    onClose: () => paymentList?.unmount(),
    subhead: heads.join('；'),
    wide: true,
    body: both ? section('发票', invoiceHtml) + section('付款截图', paymentHtml) : invoiceHtml || paymentHtml,
    footer: [mkBtn('完成', 'primary', () => m.close())],
  });
  m.body.querySelectorAll<HTMLButtonElement>('[data-ocr-goto]').forEach((btn) => {
    btn.onclick = () => { m.close(); if (btn.dataset.ocrGoto) openEntryDetail(btn.dataset.ocrGoto); };
  });
  const paymentSummaryEl = m.body.querySelector<HTMLElement>('[data-payment-summary]');
  if (paymentSummaryEl) paymentList?.mount(paymentSummaryEl);
}

export async function runOcrFromDetail(mm: ModalApi, entryId: string): Promise<void> {
  const entry = State.entries.find((it) => it.id === entryId);
  const xmlNote = entry?.attachment_types?.invoice_xml
    ? '该条目已有 XML 权威数据，本次结果仅作比对。' : '';
  let pageCount = 1;
  try {
    const preview = await Api.ocrPreview([entryId]) as OcrPreviewResponse;
    pageCount = Math.max(1, Number(preview.entries?.[0]?.page_count) || 1);
  } catch (_) { /* 识别调用会返回实际错误 */ }
  const pageNote = pageCount > 1 ? `这张发票共 ${pageCount} 页，将调用 ${pageCount} 次。` : '将调用 1 次。';
  if (!confirm(`${pageNote}${xmlNote}按量计费，继续？`)) return;
  const progress = taskProgress('阿里云 OCR 正在识别这张发票…');
  try {
    const r = await Api.runOcrRecognition([entryId], { include_xml: true }) as OcrRecognitionResponse;
    progress.close();
    const row = (r.results || [])[0];
    const skip = (r.skipped || [])[0];
    if (row && row.ok) {
      toast(row.pending_count ? `识别完成，${row.pending_count} 项差异待确认` : '识别完成', row.pending_count ? '' : 'ok');
      await reopenEntryDetail(mm, entryId, { relist: true });
    } else {
      toast((row && row.error) || (skip && skip.reason) || '识别失败', 'err');
    }
  } catch (e) {
    progress.close();
    toast(errMsg(e), 'err');
  }
}

export function ocrItemValueSame(field: string, left: unknown, right: unknown): boolean {
  if (field === 'spec') return true;
  const a = String(left ?? '').trim();
  const b = String(right ?? '').trim();
  if (!b) return true; // 另一侧没认出来的单元格不构成差异，不标黄
  if (field === 'quantity' || field === 'total') {
    const na = Number(a);
    const nb = Number(b);
    if (a !== '' && b !== '' && Number.isFinite(na) && Number.isFinite(nb)) return Math.abs(na - nb) < 0.000001;
  }
  return a.normalize('NFKC').replace(/\s/g, '') === b.normalize('NFKC').replace(/\s/g, '');
}

export function ocrItemCell(value: unknown, field: string, other?: unknown): string {
  const different = other !== undefined && !ocrItemValueSame(field, value, other);
  const shown = field === 'total' ? fmtMoney(value) : esc(value || '—');
  return `<td class="${field === 'quantity' || field === 'total' ? 'num ' : ''}${different ? 'ocr-cell-diff' : ''}"${different ? ' title="与另一侧识别结果不同"' : ''}>${shown}</td>`;
}

export function ocrItemsMiniTable(
  items: OcrItemLike[] | null | undefined,
  compareItems?: OcrItemLike[] | null,
): string {
  const comparing = Array.isArray(compareItems);
  const rows = (items || []).map((it, index) => {
    const other: OcrItemLike | null = comparing ? (compareItems[index] || {}) : null;
    return `
    <tr>
      ${ocrItemCell(it.actual_name || it.name, 'name', comparing && other ? (other.actual_name || other.name || '') : undefined)}
      ${ocrItemCell(it.spec, 'spec', comparing && other ? (other.spec ?? '') : undefined)}
      ${ocrItemCell(it.unit, 'unit', comparing && other ? (other.unit ?? '') : undefined)}
      ${ocrItemCell(it.quantity, 'quantity', comparing && other ? (other.quantity ?? '') : undefined)}
      ${ocrItemCell(it.total, 'total', comparing && other ? (other.total ?? '') : undefined)}
    </tr>`;
  }).join('');
  return `<div class="ocr-items-scroll"><table class="ocr-items-table">
    <colgroup><col class="ocr-item-name"><col class="ocr-item-spec"><col class="ocr-item-unit"><col class="ocr-item-qty"><col class="ocr-item-money"></colgroup>
    <thead><tr>
    <th>名称</th><th>规格</th><th>单位</th><th style="text-align:right">数量</th><th style="text-align:right">金额</th>
  </tr></thead><tbody>${rows || '<tr><td colspan="5" style="color:var(--ink-soft)">无明细</td></tr>'}</tbody></table></div>`;
}

export function ocrAppliedChangesHtml(changes: OcrAppliedChanges | null | undefined): string {
  const fields = changes?.fields || [];
  const itemChange = changes?.items || null;
  if (!changes || (!fields.length && !itemChange)) return '';
  const historicalCorrection = !!changes.inferred_from_legacy || fields.some((row) => row.action === 'autofix');
  const beforeLabel = historicalCorrection ? '变动前' : '补齐前';
  const afterLabel = historicalCorrection ? '变动后' : '补齐后';
  const fieldRows = fields.map((row) => {
    const moneyField = row.field === 'total';
    const before = row.before === '' ? '—' : (moneyField ? fmtMoney(row.before) : esc(row.before));
    const after = row.after === '' ? '—' : (moneyField ? fmtMoney(row.after) : esc(row.after));
    return `<tr><td>${esc(row.label || OCR_FIELD_LABELS[row.field] || row.field)}</td><td>${before}</td><td class="ocr-ocr-col">${after}</td></tr>`;
  }).join('');
  const fieldBlock = fieldRows ? `<table class="ocr-diff-table"><thead><tr>
    <th>字段</th><th>${beforeLabel}</th><th>${afterLabel}</th>
  </tr></thead><tbody>${fieldRows}</tbody></table>` : '';
  const itemsBlock = itemChange ? `<div class="ocr-compare">
    <div><div class="ocr-compare-title">${beforeLabel}明细</div>${ocrItemsMiniTable(itemChange.before)}</div>
    <div><div class="ocr-compare-title">${afterLabel}明细</div>${ocrItemsMiniTable(itemChange.after)}</div>
  </div>` : '';
  const count = fields.length + (itemChange ? 1 : 0);
  const legacyNote = changes.inferred_from_legacy
    ? '<div class="hint">早期识别记录未直接保存变动前明细，以下原值由原发票重新读取。</div>' : '';
  return `<details class="ocr-applied-log" open>
    <summary>${historicalCorrection ? '历史自动改动' : '本次自动补齐'} ${count} 项</summary>
    <div class="ocr-applied-log-body">${legacyNote}${fieldBlock}${itemsBlock}</div>
  </details>`;
}

export const OCR_ACTION_LABEL: Record<string, string> = {
  same: '一致', ocr_empty: '阿里云为空', fill: '可补齐', autofix: '可修复',
  local_preferred: '保留软件值', pending: '有差异',
};

export async function loadOcrDetail(
  container: HTMLElement | null,
  mm: ModalApi,
  entryId: string,
  currentItems: OcrItemLike[],
  { readonly = false }: { readonly?: boolean } = {},
): Promise<void> {
  if (!container) return;
  let view: OcrResultView;
  try { view = await Api.getOcrResult(entryId) as OcrResultView; } catch (e) {
    container.innerHTML = `<div class="hint warn">${esc(errMsg(e))}</div>`;
    return;
  }
  const plan = view.plan;
  const latest = view.latest;
  if (!latest || !plan) {
    const failed = view.latest_failed;
    container.innerHTML = `
      ${failed ? `<div class="hint warn">上次识别失败：${esc(failed.error || '')}</div>` : ''}
      <div class="hint">尚未进行阿里云识别。</div>
      ${readonly ? '' : `<div class="ocr-detail-actions"><button class="btn small" id="deOcrRun">${failed ? '重新识别' : '识别此发票'}</button></div>`}`;
    const runBtn = container.querySelector<HTMLButtonElement>('#deOcrRun');
    if (runBtn) runBtn.onclick = () => runOcrFromDetail(mm, entryId);
    return;
  }

  const closure = plan.closure_pass
    ? '<span class="settings-ok">通过</span>'
    : '<span class="settings-warn">未通过</span>';
  const fieldRows = (plan.field_rows || []).map((row) => {
    const isMoney = row.field === 'total';
    const local = row.local === '' ? '—' : (isMoney ? fmtMoney(row.local) : esc(row.local));
    const ocr = row.ocr === '' ? '—' : (isMoney ? fmtMoney(row.ocr) : esc(row.ocr));
    const adoptable = !readonly && ['fill', 'autofix', 'local_preferred', 'pending'].includes(row.action);
    return `<tr class="ocr-field-row ${row.action}">
      <td>${esc(row.label)}</td>
      <td class="ocr-field-value">${local}</td>
      <td class="ocr-ocr-col">${ocr}</td>
      <td><div class="ocr-field-decision"><span class="ocr-status ${row.action}">${OCR_ACTION_LABEL[row.action] || row.action}</span>${adoptable ? `<button class="btn small ghost" data-adopt-field="${esc(row.field)}" ${row.ocr === '' ? 'disabled' : ''}>采用</button>` : ''}</div></td>
    </tr>`;
  }).join('');

  const ocrHasNoItems = !(view.ocr_items || []).length && (currentItems || []).length > 0;
  const itemsBlock = !plan.items_differ
    ? (ocrHasNoItems
        ? '<div class="hint">阿里云未返回明细，已保留软件识别结果，无需处理。</div>'
        : '<div class="hint ok-hint">明细与当前一致。</div>')
    : `
      <div class="ocr-compare">
        <div><div class="ocr-compare-title">当前明细</div>${ocrItemsMiniTable(currentItems, view.ocr_items)}</div>
        <div><div class="ocr-compare-title">阿里云明细</div>${ocrItemsMiniTable(view.ocr_items, currentItems)}</div>
      </div>
      ${plan.items_action === 'pending' ? '<div class="hint warn">明细存在差异，已保留软件识别结果，请核对后决定是否采用阿里云明细。</div>' : ''}
      ${plan.closure_pass ? '' : '<div class="hint warn">阿里云明细未通过金额闭合校验，采用前请逐行核对。</div>'}
      ${readonly ? '' : '<div class="ocr-detail-actions"><button class="btn small" id="deOcrAdoptItems">采用阿里云明细</button></div>'}`;

  container.innerHTML = `
    <div class="ocr-detail-meta">
      <span>识别于 ${esc(latest.created_at)}</span>
      ${latest.file_name ? `<span class="sep">·</span><span data-tooltip-overflow="${esc(latest.file_name)}">${esc(latest.file_name)}</span>` : ''}
      <span class="sep">·</span><span>金额闭合 ${closure}</span>
      ${Number(latest.api_calls || 1) > 1 ? `<span class="sep">·</span><span>本次调用 ${Number(latest.api_calls)} 次</span>` : ''}
      <span class="sep">·</span><span>本机累计调用 ${view.call_count} 次</span>
    </div>
    ${view.stale ? '<div class="hint warn">发票文件在识别后被替换过，以下结果对应旧文件，建议重新识别。</div>' : ''}
    ${view.page_coverage_stale ? `<div class="hint warn">这份发票共 ${Number(view.page_count)} 页，当前结果只识别了 ${Number(latest.api_calls || 1)} 页，请重新识别以补齐全部页面。</div>` : ''}
    ${ocrAppliedChangesHtml(view.applied_changes)}
    ${plan.pending?.length ? `<div class="hint">待确认：${plan.pending.map((f) => OCR_FIELD_LABELS[f] || f).map(esc).join('、')}。</div>` : ''}
    <table class="ocr-diff-table ocr-field-table">
      <colgroup><col class="ocr-field-name"><col class="ocr-field-current"><col class="ocr-field-cloud"><col class="ocr-field-action"></colgroup>
      <thead><tr>
      <th>字段</th><th>当前值</th><th>阿里云值</th><th>处理</th>
    </tr></thead><tbody>${fieldRows}</tbody></table>
    ${itemsBlock}
    ${readonly ? '' : '<div class="ocr-detail-actions"><button class="btn small ghost" id="deOcrRerun">重新识别</button></div>'}`;

  const rerunBtn = container.querySelector<HTMLButtonElement>('#deOcrRerun');
  if (rerunBtn) rerunBtn.onclick = () => runOcrFromDetail(mm, entryId);
  container.querySelectorAll<HTMLButtonElement>('[data-adopt-field]').forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        const r = await Api.applyOcrField(entryId, btn.dataset.adoptField || '') as ApplyOcrFieldResponse;
        toast(r.pending?.length ? `已采用；剩余待确认 ${r.pending.length} 项` : '已采用并记录', 'ok');
        await reopenEntryDetail(mm, entryId, { relist: true });
      } catch (e) {
        toast(errMsg(e), 'err');
        btn.disabled = false;
      }
    };
  });
  const adoptItemsBtn = container.querySelector<HTMLButtonElement>('#deOcrAdoptItems');
  if (adoptItemsBtn) adoptItemsBtn.onclick = async () => {
    if (!confirm('用阿里云明细替换当前明细？明细表内的手动修改会被覆盖；人工修改过的「实际物资名称」会保留。')) return;
    adoptItemsBtn.disabled = true;
    try {
      await Api.applyOcrItems(entryId);
      toast('明细已采用', 'ok');
      await reopenEntryDetail(mm, entryId, { relist: true });
    } catch (e) {
      toast(errMsg(e), 'err');
      adoptItemsBtn.disabled = false;
    }
  };
}

export async function batchDelete(): Promise<void> {
  const ids = [...State.selected];
  if (!ids.length) return;
  if (selectionHasReimbursed(ids)) {
    toast('所选条目包含已报销条目，不可删除；如需删除请先撤回已报销', 'err');
    return;
  }
  if (!confirm(`确认删除所选 ${ids.length} 条？此操作不可撤销。`)) return;
  try {
    const result = await Api.deleteEntries(ids) as { cleanup_warning?: string };
    State.selected.clear();
    await refreshEntries();
    toast(result.cleanup_warning || '已删除', result.cleanup_warning ? 'err' : 'ok');
  } catch (e) { toast(errMsg(e), 'err'); }
}

// 「重新识别」只在本机重新读发票文件，不联网、不计费；付款截图 AI 识别在「云识别」里。
export function openReparseFailures(failures: ReparseFailure[], labels: Map<string, string>): void {
  const body = el('div', '', `
    <p class="bindle-inline-note" style="margin-bottom:10px">核对原发票材料后可重试。</p>
    <div class="diagnostic-section is-blocked" role="alert">
      <b class="diagnostic-title">${failures.length} 张发票识别失败</b>
      <ul class="diagnostic-list">${failures.map((row, index) => `
        <li><b>${esc(labels.get(row.entry_id) || `第 ${index + 1} 个条目`)}</b>
          <div>${esc(row.error || '未返回失败原因，请重试。')}</div>
          <button type="button" class="link-btn" data-reparse-failure="${index}">打开详情</button>
        </li>`).join('')}</ul>
    </div>`);
  body.querySelectorAll('[data-reparse-failure]').forEach((button: HTMLButtonElement) => {
    button.onclick = () => openEntryDetail(failures[Number(button.dataset.reparseFailure)].entry_id);
  });
  const m: ModalApi = modal({
    title: '重新识别失败明细', body,
    footer: [
      mkBtn('关闭', 'ghost', () => m.close()),
      mkBtn('重试失败条目', 'primary', () => {
        m.close();
        return batchReparse(failures.map((row) => row.entry_id));
      }),
    ],
  });
}

export async function batchReparse(entryIds?: string[] | MouseEvent | null, fromNotice = false): Promise<void> {
  const explicitIds = Array.isArray(entryIds);
  const ids = explicitIds ? [...entryIds] : [...State.selected];
  if (!ids.length) return;
  if (selectionHasReimbursed(ids)) {
    toast('所选条目包含已报销条目，不可重新识别；如需调整请先撤回已报销', 'err');
    return;
  }
  // 刷新后条目可能被当前筛选移走，先保留可辨认的名称供失败明细使用。
  const labels = new Map(State.entries.map((entry) => [entry.id,
    entry.invoice_no ? `发票 ${entry.invoice_no}` : (entry.seller || '')]));
  let preview: RecognitionPreviewResponse;
  try { preview = await Api.recognitionPreview(ids) as RecognitionPreviewResponse; }
  catch (e) { toast(errMsg(e), 'err'); return; }

  const invoice: InvoiceRecognitionPreview = preview.invoice || {};
  const payment: PaymentRecognitionPreview = preview.payment || {};
  const newer = Number(invoice.newer || 0);
  const pending = Array.isArray(invoice.pending_ids) ? invoice.pending_ids.length : Number(invoice.pending || 0);
  const body = el('div') as HTMLDivElement;
  body.innerHTML = `
    <div class="recognition-choice-list">
      <label class="recognition-choice${invoice.total ? '' : ' disabled'}">
        <input type="checkbox" id="recognizeInvoice" ${pending || newer ? 'checked' : ''} ${invoice.total ? '' : 'disabled'}/>
        <span><b>发票</b><small>${invoice.total ? `${pending} 张待识别${invoice.current ? `，${invoice.current} 张已处理` : ''}${newer ? `，${newer} 张由更新方法处理，默认跳过` : ''}` : '所选条目没有发票文件'}</small></span>
      </label>
    </div>
    ${newer ? `<p class="hint">部分结果来自更新的识别方法，建议先检查软件更新。</p>
      <label class="recognition-choice"><input type="checkbox" id="recognizeNewer"/><span>仍用本机方法重新识别这 ${newer} 张发票</span></label>` : ''}
    <div class="cloud-settings-line">在本机重新读取发票文件，不联网、不计费。${payment.total && cloudRecognitionVisible() ? '付款截图请用「云识别」识别。' : ''}</div>`;

  const runBtn = mkBtn('开始识别', 'primary', async () => {
    if (!body.querySelector<HTMLInputElement>('#recognizeInvoice')?.checked) { toast('没有需要重新识别的发票', 'err'); return; }
    runBtn.disabled = true;
    runBtn.textContent = '识别中…';
    const progress = taskProgress(`本机重新识别发票 0/${ids.length} 条`);
    try {
      const result: RerecognizeInvoiceResult = {
        processed: 0, resolved: 0, remaining: 0, failed: [], results: [], skipped_current: 0, skipped_newer: 0,
      };
      const forceNewer = !!body.querySelector<HTMLInputElement>('#recognizeNewer')?.checked;
      const countKeys = ['processed', 'resolved', 'remaining', 'skipped_current', 'skipped_newer'] as const;
      for (let index = 0; index < ids.length; index++) {
        progress.update(`本机重新识别发票 ${index + 1}/${ids.length} 条`);
        await new Promise((resolve) => setTimeout(resolve, 0));
        const part = await Api.rerecognizeMaterials([ids[index]], ['invoice'], forceNewer) as RerecognizeResponse;
        if (part.invoice) {
          const invoicePart = part.invoice;
          countKeys.forEach((key) => {
            result[key] += Number(invoicePart[key] || 0);
          });
          result.failed.push(...(invoicePart.failed || []));
          result.results.push(...(invoicePart.results || []));
        }
      }
      m.close();
      if (!explicitIds) State.selected.clear();
      await refreshEntries();
      const parts: string[] = [];
      const succeeded = Math.max(0, result.processed - result.failed.length);
      if (succeeded) parts.push(`成功 ${succeeded} 张`);
      if (result.skipped_current) parts.push(`跳过 ${result.skipped_current} 张已是最新`);
      if (result.skipped_newer) parts.push(`保留 ${result.skipped_newer} 张更新方法的结果`);
      if (result.failed.length) parts.push(`${result.failed.length} 张失败`);
      toast(parts.join('，') || '当前规则已处理，无需重复识别', result.failed.length ? 'err' : 'ok');
      if (result.failed.length) openReparseFailures(result.failed, labels);
    } catch (e) {
      toast(errMsg(e), 'err');
      runBtn.disabled = false;
      runBtn.textContent = '开始识别';
    } finally {
      progress.close();
    }
  }) as HTMLButtonElement;
  const m: ModalApi = modal({
    title: '重新识别发票',
    subhead: fromNotice ? `当前列表中 ${ids.length} 张发票可更新` : `已选择 ${ids.length} 张发票`,
    body,
    footer: [mkBtn('取消', 'ghost', () => m.close()), runBtn],
  });
}
