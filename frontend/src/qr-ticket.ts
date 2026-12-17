import { Api } from './api';
import {
  $$,
  CLOSE_ICON,
  State,
  baseName,
  cleanupDroppedPaths,
  el,
  esc,
  mkBtn,
  modal,
  openBatchImportPreview,
  toast,
} from './app';

export interface QrTicketApi {
  fetchInvoiceByQr: (
    imagePath: string,
    options?: { preview_only?: boolean; request_id?: string; retry_url?: string } | null,
  ) => Promise<QrFetchResponse>;
  cancelInvoiceQr?: (requestId: string) => Promise<unknown>;
}

export interface QrFetchResponse {
  invoice_no?: string;
  host?: string;
  paths?: string[];
  warnings?: string[];
  files?: Array<{ kind?: string; [key: string]: unknown }>;
  [key: string]: unknown;
}

export interface QrTicketCandidate {
  path: string;
  name: string;
  invoice_no: string;
  host: string;
  request_id?: string;
}

export interface QrReportFetchedItem {
  name: string;
  invoice_no: string;
  warnings: string[];
  kinds?: Array<string | undefined>;
}

export interface QrReportFailure {
  path?: string;
  name: string;
  invoice_no: string;
  error: string;
  code: string;
  stage: string;
  detail?: string;
  open_url: string;
}

export interface QrDetectResult {
  tickets: QrTicketCandidate[];
  failures: QrReportFailure[];
  rest: string[];
  duplicates: string[];
  faceQr: number;
  unsupported: number;
}

export interface QrFetchOutcome {
  ticket: QrTicketCandidate;
  ok: boolean;
  data?: QrFetchResponse;
  error?: string;
  code?: string;
  stage?: string;
  detail?: string;
  open_url?: string;
}

export interface QrReport {
  fetched: QrReportFetchedItem[];
  failed: QrReportFailure[];
  duplicates?: number;
}

export interface QrProgressHandle {
  update: (message: string) => void;
  cancelable?: (onCancel: (() => void) | null) => void;
}

export interface ExpandQrOptions {
  api?: QrTicketApi;
  notify?: (msg: string, kind?: string, duration?: number) => void;
  cleanup?: (paths: string[]) => Promise<unknown>;
  now?: () => number;
}

export interface ExpandQrResult {
  paths: string[];
  report: QrReport | null;
  cancelled: boolean;
  fetchedFileCount: number;
}

interface QrErrorLike {
  code?: string;
  message?: string;
  stage?: string;
  detail?: string;
  open_url?: string;
}

/* qr-ticket.js — shared operator workflow; loaded before app.js. */
// ------------------------------------------------------------------ 二维码取票
// 商家给的取票二维码（图片或截图）→ 从税务平台取回发票 XML / PDF → 与拖入发票文件走同一条导入流程。
// 只对「拖到主界面空白处」和「不在条目详情里粘贴」的图片做判断；落在卡片或详情上的图片仍是材料。
// 判断分两步：先让后端只识别二维码（不联网、很快），确认是取票二维码才联网取票；
// 不是取票二维码的图片原样回到付款截图 / 实物图的处理，不打扰用户。
export const QR_IMAGE_RE = /\.(png|jpe?g|webp|bmp)$/i;
export const QR_CONCURRENCY = 2;
export const QR_WAIT_NOTICE_SECONDS = 6;
export const QR_TIP_KEY = 'tidoc.hint.qrTicket.dismissed';
export const QR_STAGE_LABEL: Record<string, string> = {
  decode: '识别二维码',
  link: '校验取票链接',
  download: '下载文件',
  content: '校验文件内容',
};
// 预检时出现这些错误，说明图片里确实是税务平台的取票二维码，只是软件读不懂它；这类图片要告诉用户，不能当材料。
export const QR_TICKET_LIKE_CODES = new Set(['platform_changed']);

export function isQrImagePath(path: unknown): boolean {
  return QR_IMAGE_RE.test(String(path || ''));
}

// 按顺序返回结果；最多同时跑 limit 个，stopped() 为真后不再启动新的。worker 自己处理异常。
export async function mapWithLimit<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
  stopped: () => boolean = () => false,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const lanes = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length && !stopped()) {
      const index = next++;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(lanes);
  return results;
}

// 预检：只识别二维码，不联网。tickets 是取票二维码；rest 是应回到原有流程的路径（含非图片文件）。
export async function detectQrTicketImages(
  paths: Iterable<string> | null | undefined,
  { api = Api, concurrency = QR_CONCURRENCY }: { api?: QrTicketApi; concurrency?: number } = {},
): Promise<QrDetectResult> {
  const list = [...(paths || [])];
  const candidates = list.filter(isQrImagePath);
  type Verdict =
    | { kind: 'ticket'; invoice_no: string; host: string }
    | { kind: 'other'; code: string; message: string; stage: string };
  const verdicts = new Map<string, Verdict>();
  await mapWithLimit(candidates, concurrency, async (path) => {
    try {
      const data = await api.fetchInvoiceByQr(path, { preview_only: true });
      verdicts.set(path, { kind: 'ticket', invoice_no: data?.invoice_no || '', host: data?.host || '' });
    } catch (error) {
      const err = error as QrErrorLike | null | undefined;
      verdicts.set(path, {
        kind: 'other',
        code: err?.code || '',
        message: err?.message || '',
        stage: err?.stage || '',
      });
    }
  });
  const found: QrDetectResult = {
    tickets: [],
    failures: [],
    rest: [],
    duplicates: [],
    faceQr: 0,
    unsupported: 0,
  };
  const seen = new Set<string>();
  for (const path of list) {
    const verdict = verdicts.get(path);
    if (!verdict) { found.rest.push(path); continue; }
    const name = baseName(path) || '';
    if (verdict.kind === 'ticket') {
      const key = verdict.invoice_no || path;
      if (seen.has(key)) { found.duplicates.push(path); continue; }
      seen.add(key);
      found.tickets.push({ path, name, invoice_no: verdict.invoice_no, host: verdict.host });
    } else if (QR_TICKET_LIKE_CODES.has(verdict.code)) {
      found.failures.push({
        path,
        name,
        invoice_no: '',
        error: verdict.message || '取票二维码无法识别',
        code: verdict.code,
        stage: verdict.stage,
        open_url: '',
      });
    } else {
      if (verdict.code === 'invoice_face_qr') found.faceQr += 1;
      else if (verdict.code === 'image_unsupported') found.unsupported += 1;
      found.rest.push(path);
    }
  }
  return found;
}

// 联网取票：同时最多 concurrency 张，一张失败不影响其余；isCancelled() 为真后不再启动新的。
export async function fetchQrTickets(
  tickets: QrTicketCandidate[],
  {
    api = Api,
    concurrency = QR_CONCURRENCY,
    isCancelled = () => false,
    onSettle = () => {},
  }: {
    api?: QrTicketApi;
    concurrency?: number;
    isCancelled?: () => boolean;
    onSettle?: (outcome: QrFetchOutcome) => void;
  } = {},
): Promise<QrFetchOutcome[]> {
  return mapWithLimit(tickets, concurrency, async (ticket) => {
    let outcome: QrFetchOutcome;
    try {
      const data = await api.fetchInvoiceByQr(
        ticket.path,
        ticket.request_id ? { request_id: ticket.request_id } : null,
      );
      outcome = { ticket, ok: true, data: data || {} };
    } catch (error) {
      const err = error as QrErrorLike | null | undefined;
      outcome = {
        ticket,
        ok: false,
        error: err?.message || '取票失败',
        code: err?.code || '',
        stage: err?.stage || '',
        detail: err?.detail || '',
        open_url: err?.open_url || '',
      };
    }
    onSettle(outcome);
    return outcome;
  }, isCancelled);
}

export function qrProgressText(done: number, total: number, seconds: number): string {
  const notes: string[] = [];
  if (total > 1) notes.push(`已完成 ${done}/${total}`);
  if (seconds >= QR_WAIT_NOTICE_SECONDS) notes.push(`已等待 ${seconds} 秒`);
  return `正在从税务平台取票…${notes.length ? `（${notes.join('，')}）` : ''}`;
}

// 没有当成取票二维码、却值得让用户知道的两种图片。其余不是二维码的图片不提示。
export function qrFallbackNotice({ faceQr = 0, unsupported = 0 }: { faceQr?: number; unsupported?: number } = {}): string {
  const notes: string[] = [];
  if (faceQr) notes.push(`有 ${faceQr} 张图片是发票票面上的二维码（无取票地址），已按普通材料处理；取票请用商家给的取票二维码。`);
  if (unsupported) notes.push(`有 ${unsupported} 张图片是 HEIC 格式，无法识别二维码，已按普通材料处理；请转存 JPG / PNG 后再试。`);
  return notes.join('');
}

// 把拖入 / 粘贴的路径里的取票二维码图片换成从税务平台取回的发票文件，其余路径原样保留。
// 返回 { paths, report, cancelled }：paths 可直接接着走原有的识别与导入；report 记录成功、警告和失败。
export async function expandQrTicketImages(
  paths: Iterable<string> | null | undefined,
  progress?: QrProgressHandle | null,
  {
    api = Api,
    notify = toast,
    cleanup = cleanupDroppedPaths,
    now = () => Date.now(),
  }: ExpandQrOptions = {},
): Promise<ExpandQrResult> {
  const list = [...(paths || [])];
  if (!list.some(isQrImagePath)) return { paths: list, report: null, cancelled: false, fetchedFileCount: 0 };
  progress?.update('正在检查图片里是否有取票二维码…');
  const found = await detectQrTicketImages(list, { api });
  const notice = qrFallbackNotice(found);
  if (notice) notify(notice, '', 7000);
  const consumed = list.filter((path) => !found.rest.includes(path));
  if (!found.tickets.length && !found.failures.length) {
    return { paths: found.rest, report: null, cancelled: false, fetchedFileCount: 0 };
  }

  const report: QrReport = { fetched: [], failed: [...found.failures], duplicates: found.duplicates.length };
  const stagedFiles: string[] = [];
  let cancelled = false;
  try {
    if (found.tickets.length) {
      const batchKey = `qr-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      found.tickets.forEach((ticket, index) => { ticket.request_id = `${batchKey}-${index}`; });
      const total = found.tickets.length;
      const settled: QrFetchOutcome[] = [];
      let done = 0;
      let stop: (value: 'cancelled') => void = () => {};
      const cancelSignal = new Promise<'cancelled'>((resolve) => { stop = resolve; });
      const startedAt = now();
      const show = () => progress?.update(qrProgressText(done, total, Math.floor((now() - startedAt) / 1000)));
      progress?.cancelable?.(() => {
        cancelled = true;
        for (const ticket of found.tickets) api.cancelInvoiceQr?.(ticket.request_id || '')?.catch(() => {});
        stop('cancelled');
      });
      show();
      const ticker = setInterval(show, 1000);
      let outcomes: QrFetchOutcome[] = [];
      try {
        const run = fetchQrTickets(found.tickets, {
          api,
          isCancelled: () => cancelled,
          onSettle: (outcome) => {
            done += 1;
            // 取消后才返回的结果没人再等，取回的文件直接丢弃。
            if (cancelled) {
              if (outcome.ok) void cleanup(outcome.data?.paths || []);
              return;
            }
            settled.push(outcome);
            show();
          },
        });
        const winner = await Promise.race([run, cancelSignal]);
        if (!cancelled && Array.isArray(winner)) outcomes = winner;
      } finally {
        clearInterval(ticker);
        progress?.cancelable?.(null);
      }
      if (cancelled) {
        await cleanup(settled.filter((outcome) => outcome.ok).flatMap((outcome) => outcome.data?.paths || []));
        notify('已取消取票，正在停止下载', '', 3200);
      } else {
        for (const outcome of outcomes) {
          const { ticket } = outcome;
          const filePaths = outcome.ok ? outcome.data?.paths || [] : [];
          if (outcome.ok && filePaths.length) {
            stagedFiles.push(...filePaths);
            report.fetched.push({
              name: ticket.name,
              invoice_no: outcome.data?.invoice_no || ticket.invoice_no,
              warnings: outcome.data?.warnings || [],
              kinds: (outcome.data?.files || []).map((file) => file.kind),
            });
          } else {
            report.failed.push({
              name: ticket.name,
              invoice_no: ticket.invoice_no,
              error: outcome.ok ? '没有取回发票文件，请稍后再试。' : (outcome.error || '取票失败'),
              code: outcome.code || '',
              stage: outcome.stage || '',
              detail: outcome.detail || '',
              open_url: outcome.open_url || '',
            });
          }
        }
      }
    }
  } catch (error) {
    await cleanup(stagedFiles);
    throw error;
  } finally {
    // 二维码图片本身只是取票的凭据，用完即删（不会动用户原来的文件，它们只是中转区里的副本）。
    await cleanup(consumed);
  }
  return { paths: [...found.rest, ...stagedFiles], report, cancelled, fetchedFileCount: stagedFiles.length };
}

export function qrTicketLabel(item: { name?: string; invoice_no?: string }): string {
  return `${esc(item.name || '图片')}${item.invoice_no ? ` · 发票号码 ${esc(item.invoice_no)}` : ''}`;
}

// 取票结果：取回几张、哪些只拿到一部分文件、哪些没成功以及原因。standalone 用于单独的失败窗口，不再重复标题。
export function qrReportHtml(report: QrReport | null | undefined, { standalone = false }: { standalone?: boolean } = {}): string {
  const fetched = report?.fetched || [];
  const failed = report?.failed || [];
  if (!fetched.length && !failed.length) return '';
  const warned = fetched.filter((item) => (item.warnings || []).length);
  const duplicates = report?.duplicates ? `<small>另有 ${report.duplicates} 张图片的发票号码重复，已合并。</small>` : '';
  const warnRows = warned.map((item) => `
    <div class="qr-report-row warn">
      <b>${qrTicketLabel(item)}</b>
      <span>${item.warnings.map(esc).join('；')}</span>
    </div>`).join('');
  const openable = failed.filter((item) => item.open_url).length;
  const failRows = failed.map((item, index) => {
    const tip = [QR_STAGE_LABEL[item.stage], item.detail].filter(Boolean).join('：');
    const guide = item.open_url
      ? `<div class="qr-report-actions"><button type="button" class="btn small" data-qr-retry="${index}">重试</button><button type="button" class="btn small" data-qr-open="${index}">在浏览器中打开</button></div>`
      : item.code === 'platform_changed'
        ? '<small>软件没能读出取票链接，可以用手机扫描这张二维码，在浏览器里下载发票文件后拖进软件。</small>' : '';
    return `
    <div class="qr-report-row err">
      <b>${qrTicketLabel(item)}</b>
      <span${tip ? ` title="${esc(tip)}"` : ''}>${esc(item.error)}</span>
      ${guide}
    </div>`;
  }).join('');
  if (!failed.length && !warned.length) {
    return `<div class="hint ok qr-report-head">已从税务平台取回 ${fetched.length} 张发票的文件。${duplicates}</div>`;
  }
  const dragTip = openable ? '<small>下载 PDF / XML 后，把文件拖进软件即可。</small>' : '';
  const head = standalone
    ? (dragTip ? `<div class="qr-report-head">${dragTip}</div>` : '')
    : `<div class="qr-report-head">二维码取票：${fetched.length ? `取回 ${fetched.length} 张` : ''}${fetched.length && failed.length ? '，' : ''}${failed.length ? `${failed.length} 张没有成功` : ''}${duplicates}${dragTip}</div>`;
  return `<div class="qr-report${failed.length ? ' has-error' : ''}">${head}${failRows}${warnRows}</div>`;
}

export function bindQrReport(root: HTMLElement, report: QrReport): void {
  root.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    const retry = target?.closest?.('[data-qr-retry]') as HTMLButtonElement | null;
    if (retry?.dataset?.qrRetry !== undefined) {
      const item = (report.failed || [])[Number(retry.dataset.qrRetry)];
      if (item?.open_url && !retry.disabled) void retryQrTicket(item, retry);
      return;
    }
    const button = target?.closest?.('[data-qr-open]') as HTMLElement | null;
    if (!button) return;
    const item = (report.failed || [])[Number(button.dataset.qrOpen)];
    if (item?.open_url) Api.openExternalUrl(item.open_url).catch((e: Error) => toast(e.message, 'err'));
  });
}

export async function retryQrTicket(item: QrReportFailure, button: HTMLButtonElement): Promise<void> {
  button.disabled = true;
  button.textContent = '正在重试…';
  button.setAttribute('aria-busy', 'true');
  let paths: string[] = [];
  try {
    const data = await Api.fetchInvoiceByQr('', { retry_url: item.open_url }) as QrFetchResponse;
    paths = data.paths || [];
    if (!paths.length) throw new Error('没有取回发票文件，请稍后再试。');
    const scan = await Api.scanFiles(paths);
    openBatchImportPreview(scan, '二维码取票重试', { cleanupPaths: paths });
    paths = []; // The import preview now owns these staged files.
    button.textContent = '已取回';
  } catch (error) {
    await cleanupDroppedPaths(paths);
    button.disabled = false;
    button.textContent = '重试';
    toast((error as Error)?.message || '取票失败，请稍后重试', 'err');
  } finally {
    button.removeAttribute('aria-busy');
  }
}

export function openQrFailureDialog(report: QrReport) {
  const body = el('div', 'qr-report-dialog', qrReportHtml(report, { standalone: true })) as HTMLElement;
  bindQrReport(body, report);
  const m = modal({
    title: '二维码取票没有成功',
    body,
    footer: [mkBtn('关闭', 'ghost', () => m.close())],
  });
  return m;
}

// 没有进入导入窗口时（全部失败，或同批的其余文件走了别的流程），把取票失败单独告诉用户。
export function reportQrOutcome(qr: { report?: QrReport | null } | null | undefined): void {
  if (qr?.report?.failed?.length) openQrFailureDialog(qr.report);
}

export function qrSourceLabel(
  fallback: string,
  qr: { report?: QrReport | null; fetchedFileCount?: number } | null | undefined,
  invoiceCount: number,
): string {
  const fetched = qr?.report?.fetched?.length || 0;
  if (!fetched) return fallback;
  return (qr?.fetchedFileCount || 0) >= invoiceCount
    ? `${fetched} 张取票二维码`
    : `${fallback}（含 ${fetched} 张取票二维码）`;
}

// 「也可以把取票二维码图片拖进来」：低调的一行说明，关掉后不再出现。
export function mountQrTip(slot: Element | null | undefined): void {
  if (!slot) return;
  slot.replaceChildren();
  if (State.qrTipDismissed) return;
  const tip = el('div', 'qr-tip', `<span>也可以把商家给的取票二维码图片拖进来，或截图后粘贴。</span>
    <button type="button" class="qr-tip-close" aria-label="不再显示这条说明" title="不再显示">${CLOSE_ICON}</button>`) as HTMLElement;
  const closeBtn = tip.querySelector('button');
  if (closeBtn) {
    closeBtn.onclick = () => {
      dismissQrTip();
      $$('.qr-tip').forEach((node) => node.remove());
    };
  }
  slot.appendChild(tip);
}

export function dismissQrTip(): void {
  State.qrTipDismissed = true;
  try { localStorage.setItem(QR_TIP_KEY, '1'); } catch (e) { /* 浏览器存储不可用时只在本次运行内生效 */ }
  Api.setAppPreference(QR_TIP_KEY, '1').catch(() => {});
}

export async function loadQrTipPreference(): Promise<void> {
  let dismissed = false;
  try { dismissed = localStorage.getItem(QR_TIP_KEY) === '1'; } catch (e) {}
  if (!dismissed) {
    try { dismissed = !!(await Api.appPreference(QR_TIP_KEY, '')); } catch (e) {}
    if (dismissed) { try { localStorage.setItem(QR_TIP_KEY, '1'); } catch (e) {} }
  }
  State.qrTipDismissed = dismissed;
}
