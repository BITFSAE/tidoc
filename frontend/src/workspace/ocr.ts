import { replaceSelection } from './selection';
import { reactive } from 'vue';
import { PaymentAiUI, type PaymentAiConfig, type PaymentAiJobState } from '../payment-ai-ui';
import type { ModalApi } from '../adapter/types';
import { AdapterUI } from '../adapter-ui';
import { Api } from '../api';
import { mountVue, type MountedVue } from '../mount';
import { filterState, entryState, selectionState, updateState } from './state';
import { $, el, toast, taskProgress, OCR_CONSOLE_URL } from './common';
import { refreshOcrStatus, cloudRecognitionVisible, ocrReady } from './startup';
import { refreshEntries } from './filters';
import { isEntryReimbursed, selectionHasReimbursed, reopenEntryDetail } from './entries';
import { modal, mkBtn } from './modal';
import { openSettings } from './settings';
import { openUpdateDialog } from './help';
import { openEntryDetail } from './detail';
import OcrSuggestBar from './ocr/OcrSuggestBar.vue';
import CloudRecognitionDialog from './ocr/CloudRecognitionDialog.vue';
import OcrSummaryDialog from './ocr/OcrSummaryDialog.vue';
import OcrDetailPanel from './ocr/OcrDetailPanel.vue';
import ReparseDialog from './ocr/ReparseDialog.vue';
import ReparseFailuresDialog from './ocr/ReparseFailuresDialog.vue';
import type {
  CloudRecognitionSelection,
  InvoiceRecognitionPreview,
  OcrItemLike,
  OcrPreviewEntry,
  OcrPreviewResponse,
  OcrRecognitionResponse,
  OcrSkippedRow,
  OcrStatus,
  OcrSuggestBarState,
  OcrSummaryRow,
  PaymentRecognitionPreview,
  RecognitionPreviewResponse,
  ReparseFailure,
  ReparseSelection,
  RerecognizeInvoiceResult,
  RerecognizeResponse,
} from './ocr/types';

export type {
  OcrAppliedChanges,
  OcrAppliedFieldChange,
  OcrAppliedItemsChange,
  OcrItemLike,
  ReparseFailure,
} from './ocr/types';

function errMsg(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String((error as { message?: unknown }).message ?? error);
  }
  return String(error);
}

// ------------------------------------------------------------------ 阿里云 OCR
const suggestBarState = reactive<OcrSuggestBarState>({
  count: 0,
  ids: [],
});
let mountedSuggestBar: MountedVue | null = null;
let mountedSuggestHost: HTMLElement | null = null;

export function updateOcrSuggestBar(): void {
  const bar = $('#ocrSuggestBar') as HTMLElement | null;
  if (!bar) return;
  const applicable = filterState.quickView === 'warning'
    ? entryState.entries.filter((entry) =>
        entry.invoice_type !== 'railway' && entry.attachment_types?.invoice_pdf && !entry.attachment_types?.invoice_xml && !entry.ocr_recognized && !isEntryReimbursed(entry))
    : [];
  if (!applicable.length || !ocrReady()) {
    if (mountedSuggestBar) {
      mountedSuggestBar.unmount();
      mountedSuggestBar = null;
      mountedSuggestHost = null;
    }
    bar.classList.add('hidden');
    bar.innerHTML = '';
    return;
  }
  bar.classList.remove('hidden');
  suggestBarState.count = applicable.length;
  suggestBarState.ids = applicable.map((entry) => entry.id);
  if (!mountedSuggestBar || mountedSuggestHost !== bar || !bar.querySelector('#ocrSuggestRun')) {
    if (mountedSuggestBar) mountedSuggestBar.unmount();
    mountedSuggestHost = bar;
    mountedSuggestBar = mountVue(bar, OcrSuggestBar, {
      state: suggestBarState,
      onRun: () => {
        const ids = [...suggestBarState.ids];
        replaceSelection(ids);
        void openOcrDialog(ids);
      },
    });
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
  updateState.ocrStatus = status;
  const invoiceAllowed = AdapterUI.settings()['assist.cloud_ocr_visible'] !== false;
  const payment: PaymentRecognitionPreview = recognition.payment || {};
  const entries: OcrPreviewEntry[] = preview.entries || [];

  const body = el('div') as HTMLDivElement;
  let m!: ModalApi;
  let runBtn: HTMLButtonElement | null = null;
  let canRun = false;

  const mounted = mountVue<{ getSelection: () => CloudRecognitionSelection }>(body, CloudRecognitionDialog, {
    entries,
    status,
    invoiceAllowed,
    payment,
    paymentAi,
    idsCount: ids.length,
    onOpenSettings: () => {
      // 从这里进设置就是为了改 Key 或费用，直接展开开发者选项。
      try { localStorage.setItem('tidoc.settings.devOptionsOpen', '1'); } catch (_) { /* 忽略 */ }
      m.close();
      openSettings();
    },
    onInstallOcr: () => {
      m.close();
      openUpdateDialog();
    },
    onOpenQuota: () => {
      Api.openExternalUrl(OCR_CONSOLE_URL).catch((e: unknown) => toast(errMsg(e), 'err'));
    },
    onCanRunChange: (nextCanRun: boolean) => {
      canRun = nextCanRun;
      if (runBtn) runBtn.disabled = !nextCanRun;
    },
  });

  runBtn = mkBtn('开始识别', 'primary', async () => {
    if (!runBtn) return;
    runBtn.disabled = true;
    runBtn.textContent = '识别中…';
    const selection = mounted.instance.getSelection();
    const targets = selection.targets;
    if (!targets.length && !selection.runPayment) {
      toast('请选择可识别的材料', 'err');
      runBtn.disabled = false;
      runBtn.textContent = '开始识别';
      return;
    }

    const progress = taskProgress(targets.length ? `阿里云 OCR 识别发票 0/${targets.length} 张…` : '付款截图 AI 识别：准备中…');
    const rows: OcrSummaryRow[] = [];
    const skipped: OcrSkippedRow[] = [];
    let done = 0;
    let apiCalls = 0;
    for (const entryId of targets) {
      try {
        const r = await Api.runOcrRecognition(
          [entryId], { include_xml: selection.includeXml, skip_existing: selection.skipExisting },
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
    if (selection.runPayment) {
      try {
        paymentJob = await PaymentAiUI.run({ entryIds: ids }, progress);
      } catch (error) { toast(errMsg(error), 'err'); }
    }
    progress.close();
    m.close();
    replaceSelection();
    await refreshEntries();
    refreshOcrStatus();
    if (targets.length || paymentJob?.entries?.length) {
      showOcrSummary(targets.length ? rows : null, skipped, apiCalls, paymentJob);
    }
  }) as HTMLButtonElement;
  runBtn.disabled = !canRun;

  m = modal({
    title: '云识别',
    body,
    onClose: () => mounted.unmount(),
    footer: [mkBtn('取消', 'ghost', () => m.close()), runBtn],
  });
}

export function showOcrSummary(
  rows: OcrSummaryRow[] | null,
  skipped: OcrSkippedRow[] | null,
  total: number,
  paymentJob: PaymentAiJobState | null = null,
): void {
  const entryLabels: Record<string, string> = {};
  for (const row of rows || []) {
    const entry = entryState.entries.find((it) => it.id === row.entry_id);
    if (entry) entryLabels[row.entry_id] = entry.invoice_no ? `发票 ${entry.invoice_no}` : (entry.seller || '未识别销售方');
  }
  for (const item of skipped || []) {
    if (entryLabels[item.entry_id]) continue;
    const entry = entryState.entries.find((it) => it.id === item.entry_id);
    if (entry) entryLabels[item.entry_id] = entry.invoice_no ? `发票 ${entry.invoice_no}` : (entry.seller || '未识别销售方');
  }

  const okCount = (rows || []).filter((r) => r.ok).length;
  const pendingCount = (rows || []).filter((r) => r.ok && r.pending_count).length;
  const failedCount = (rows || []).filter((r) => !r.ok).length;

  const heads: string[] = [];
  if (rows) heads.push(`发票调用 ${total} 次 · 成功 ${okCount}${pendingCount ? ` · 待确认 ${pendingCount}` : ''}${failedCount ? ` · 失败 ${failedCount}` : ''}`);
  if (paymentJob) {
    const filled = (paymentJob.entries || []).filter((row) => row.applied).length;
    const flagged = (paymentJob.entries || []).filter((row) => row.notes?.length).length;
    heads.push(`付款截图识别 ${(paymentJob as PaymentAiJobState & { recognized?: number }).recognized ?? paymentJob.completed} 张${filled ? ` · 填入实付 ${filled} 条` : ''}${flagged ? ` · 需核对 ${flagged} 条` : ''}${paymentJob.failed ? ` · 失败 ${paymentJob.failed} 张` : ''}`);
  }

  const body = el('div') as HTMLElement;
  let m!: ModalApi;
  const mounted = mountVue(body, OcrSummaryDialog, {
    rows,
    skipped,
    paymentJob,
    entryLabels,
    onGotoEntry: (id: string) => {
      m.close();
      openEntryDetail(id);
    },
  });

  m = modal({
    title: '云识别完成',
    onClose: () => mounted.unmount(),
    subhead: heads.join('；'),
    wide: true,
    body,
    footer: [mkBtn('完成', 'primary', () => m.close())],
  });
}

export async function runOcrFromDetail(mm: ModalApi, entryId: string): Promise<void> {
  const entry = entryState.entries.find((it) => it.id === entryId);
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

export const OCR_ACTION_LABEL: Record<string, string> = {
  same: '一致', ocr_empty: '阿里云为空', fill: '可补齐', autofix: '可修复',
  local_preferred: '保留软件值', pending: '有差异',
};

const mountedDetailPanels = new WeakMap<HTMLElement, MountedVue>();

export async function loadOcrDetail(
  container: HTMLElement | null,
  mm: ModalApi,
  entryId: string,
  currentItems: OcrItemLike[],
  { readonly = false }: { readonly?: boolean } = {},
): Promise<void> {
  if (!container) return;
  mountedDetailPanels.get(container)?.unmount();
  const mounted = mountVue(container, OcrDetailPanel, {
    mm,
    entryId,
    currentItems: currentItems || [],
    readonly,
  });
  mountedDetailPanels.set(container, mounted);
}

export async function batchDelete(): Promise<void> {
  const ids = [...selectionState.selected];
  if (!ids.length) return;
  if (selectionHasReimbursed(ids)) {
    toast('所选条目包含已报销条目，不可删除；如需删除请先撤回已报销', 'err');
    return;
  }
  if (!confirm(`确认删除所选 ${ids.length} 条？此操作不可撤销。`)) return;
  try {
    const result = await Api.deleteEntries(ids) as { cleanup_warning?: string };
    replaceSelection();
    await refreshEntries();
    toast(result.cleanup_warning || '已删除', result.cleanup_warning ? 'err' : 'ok');
  } catch (e) { toast(errMsg(e), 'err'); }
}

// 「重新识别」只在本机重新读发票文件，不联网、不计费；付款截图 AI 识别在「云识别」里。
export function openReparseFailures(failures: ReparseFailure[], labels: Map<string, string>): void {
  const body = el('div') as HTMLElement;
  const mounted = mountVue(body, ReparseFailuresDialog, {
    failures,
    labels: Object.fromEntries(labels),
    onOpen: (id: string) => openEntryDetail(id),
  });
  const m: ModalApi = modal({
    title: '重新识别失败明细',
    body,
    onClose: () => mounted.unmount(),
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
  const ids = explicitIds ? [...entryIds] : [...selectionState.selected];
  if (!ids.length) return;
  if (selectionHasReimbursed(ids)) {
    toast('所选条目包含已报销条目，不可重新识别；如需调整请先撤回已报销', 'err');
    return;
  }
  // 刷新后条目可能被当前筛选移走，先保留可辨认的名称供失败明细使用。
  const labels = new Map(entryState.entries.map((entry) => [entry.id,
    entry.invoice_no ? `发票 ${entry.invoice_no}` : (entry.seller || '')]));
  let preview: RecognitionPreviewResponse;
  try { preview = await Api.recognitionPreview(ids) as RecognitionPreviewResponse; }
  catch (e) { toast(errMsg(e), 'err'); return; }

  const invoice: InvoiceRecognitionPreview = preview.invoice || {};
  const payment: PaymentRecognitionPreview = preview.payment || {};
  const newer = Number(invoice.newer || 0);
  const pending = Array.isArray(invoice.pending_ids) ? invoice.pending_ids.length : Number(invoice.pending || 0);
  const body = el('div') as HTMLDivElement;
  const mounted = mountVue<{ getSelection: () => ReparseSelection }>(body, ReparseDialog, {
    total: Number(invoice.total || 0),
    pending,
    current: Number(invoice.current || 0),
    newer,
    showCloudHint: Boolean(payment.total && cloudRecognitionVisible()),
  });

  let m!: ModalApi;
  const runBtn = mkBtn('开始识别', 'primary', async () => {
    const vueSelection = mounted.instance.getSelection();
    const recognizeInvoice = Boolean(
      body.querySelector<HTMLInputElement>('#recognizeInvoice')?.checked ?? vueSelection.recognizeInvoice,
    );
    if (!recognizeInvoice) { toast('没有需要重新识别的发票', 'err'); return; }
    runBtn.disabled = true;
    runBtn.textContent = '识别中…';
    const progress = taskProgress(`本机重新识别发票 0/${ids.length} 条`);
    try {
      const result: RerecognizeInvoiceResult = {
        processed: 0, resolved: 0, remaining: 0, failed: [], results: [], skipped_current: 0, skipped_newer: 0,
      };
      const forceNewer = newer > 0
        ? Boolean(body.querySelector<HTMLInputElement>('#recognizeNewer')?.checked ?? vueSelection.forceNewer)
        : false;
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
      if (!explicitIds) replaceSelection();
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
  m = modal({
    title: '重新识别发票',
    subhead: fromNotice ? `当前列表中 ${ids.length} 张发票可更新` : `已选择 ${ids.length} 张发票`,
    body,
    onClose: () => mounted.unmount(),
    footer: [mkBtn('取消', 'ghost', () => m.close()), runBtn],
  });
}
