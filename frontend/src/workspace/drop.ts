import { openBindleImportPreview, openBindleBatch } from '../bindle-ui';
import type { BindleInspection } from '../bindle/types';
import { PaymentAiUI } from '../payment-ai-ui';
import type { PaymentAiMaterialInfo, PaymentAiProgressHandle } from '../payment/types';
import { AdapterUI } from '../adapter-ui';
import { Api, type AttachmentType, type Entry, type EntryAttachment } from '../api';
import type { ModalApi } from '../adapter/types';
import { expandQrTicketImages, reportQrOutcome, qrSourceLabel, type ExpandQrResult } from '../qr-ticket';
import { profileState, entryState, preferenceState } from './state';
import AttachDroppedFilesDialog from '../dialogs/AttachDroppedFilesDialog.vue';
import AddAttachmentDialog from '../dialogs/AddAttachmentDialog.vue';
import { $, $$, el, toast, taskProgress, fmtMoney, baseName } from './common';
import { refreshEntries } from './filters';
import { isEntryReimbursed, reopenEntryDetail, type WorkspaceEntry } from './entries';
import { asErrorMessage } from '../actions/helpers';
import {
  addAttachmentWithInspectionConfirmation,
  settlePaymentAmountAfterAdd,
  type PaymentAddInfo,
} from './actions';
import { getTopModalMask } from '../dialogs/modalManager';
import { openEntryDetail } from './detail';
import { confirmDialog, modal, mkBtn } from './modal';
import { openBatchImportPreview } from './import';
import { ATTACHMENT_TYPE_OPTS } from '../detail/helpers';

export type MaterialFileType = AttachmentType | 'adapter_package' | 'bindle_package' | string;

export interface MaterialPaymentAiInfo {
  amount?: string;
  paid_amount?: string;
  needs_review?: boolean;
  reason?: string;
}

export interface MaterialFileInfo extends PaymentAiMaterialInfo {
  path: string;
  name?: string;
  type: MaterialFileType;
  type_label?: string;
  invoice_no?: string;
  paid_amount?: string;
  warning?: string;
  role_id?: string | null;
  binding_reason?: string;
  suggested_entry_id?: string;
  payment_ai_job_id?: string;
  payment_ai?: MaterialPaymentAiInfo;
}

export interface DroppedFileLike {
  name?: string;
  size?: number;
  type?: string;
  path?: string;
  webkitRelativePath?: string;
}

export interface ClipboardItemLike {
  kind: string;
  getAsFile(): DroppedFileLike | null;
}

export interface ClipboardDataLike {
  files?: Iterable<DroppedFileLike> | ArrayLike<DroppedFileLike> | null;
  items?: Iterable<ClipboardItemLike> | ArrayLike<ClipboardItemLike> | null;
}

export interface ClipboardEventLike {
  clipboardData?: ClipboardDataLike | null;
}

export interface DropProgressHandle {
  update: (message: string) => void;
}

export interface AddMaterialsResult {
  message: string;
  added_paths: string[];
}

export interface EntryBindingCandidate {
  id?: string;
  entry_id?: string;
}

export interface AutoBindResult {
  auto: MaterialFileInfo[];
  manual: MaterialFileInfo[];
  skipped: number;
}

export interface OpenAttachDroppedFilesOptions {
  infos?: MaterialFileInfo[];
  cleanupPaths?: string[];
}

interface SelectedAttachMaterial extends MaterialFileInfo {
  entryId: string;
  role_id: string | null;
}

export function classifyAttachmentByName(
  name?: string | null,
): AttachmentType | 'adapter_package' | 'bindle_package' {
  const raw = String(name || '');
  const n = raw.toLowerCase();
  if (n.endsWith('.tidoc-preset')) return 'adapter_package';
  if (n.endsWith('.tidoc')) return 'bindle_package';
  if (n.endsWith('.xml')) return 'invoice_xml';
  if (/\.(jpg|jpeg|png|webp|bmp|gif)$/i.test(n)) return 'payment_screenshot';
  if (n.endsWith('.pdf') && (raw.includes('查验') || raw.includes('验真'))) return 'inspection_pdf';
  if (n.endsWith('.pdf')) return 'invoice_pdf';
  return 'other';
}

export function dragFilePath(file: DroppedFileLike): string {
  return file.path || file.webkitRelativePath || '';
}

export function isInvoiceImportInfo(info?: MaterialFileInfo | null): boolean {
  return Boolean(info && (info.type === 'invoice_pdf' || info.type === 'invoice_xml'));
}

export function isBindlePackageInfo(info?: MaterialFileInfo | null): boolean {
  return Boolean(info && info.type === 'bindle_package');
}

export function isLooseMaterialInfo(info?: MaterialFileInfo | null): boolean {
  return Boolean(
    info && ['payment_screenshot', 'physical_image', 'inspection_pdf', 'other'].includes(info.type),
  );
}

export async function materialInfosForPaths(
  paths?: string[] | null,
  progress: PaymentAiProgressHandle | null = null,
): Promise<MaterialFileInfo[]> {
  const infos = await Api.classifyMaterialFiles(paths || []);
  return PaymentAiUI.enrich(
    (infos || []).map((info): MaterialFileInfo => ({
      ...info,
      type: String(info.path || info.name || '').toLowerCase().endsWith('.tidoc-preset')
        ? 'adapter_package'
        : info.type || classifyAttachmentByName(String(info.path || info.name || '')),
    })),
    progress,
  );
}

export async function openInboundBindle(
  infos: MaterialFileInfo[] | null | undefined,
  cleanupPaths: string[] | null | undefined,
  progress: DropProgressHandle | null = null,
): Promise<boolean> {
  const list = infos || [];
  const adapters = list.filter((info) => info.type === 'adapter_package');
  if (adapters.length) {
    if (adapters.length !== 1 || list.length !== 1) throw new Error('请单独拖入一个报账方案包。');
    try { await AdapterUI.importPackage(adapters[0].path); } finally { await cleanupDroppedPaths(cleanupPaths || []); }
    return true;
  }
  const packages = list.filter(isBindlePackageInfo);
  if (!packages.length) return false;
  if (packages.length !== list.length) {
    throw new Error('请将绑定包与发票、材料分开导入。多个 .tidoc 文件可以一起导入。');
  }
  if (!profileState.currentProfileId) throw new Error('请先创建报账人，再导入绑定包。');
  const activeBatch = window.ActiveBindleBatch;
  if (activeBatch && $('#modalRoot')?.lastChild === activeBatch.mask) {
    if (activeBatch.isBusy()) {
      throw new Error('正在导入绑定包，请等待当前操作结束后再添加。');
    }
    activeBatch.addPaths(packages.map((info) => info.path), cleanupPaths || []);
    return true;
  }
  if (packages.length > 1) {
    openBindleBatch(packages.map((info) => info.path), {
      cleanupPaths: cleanupPaths || [],
    });
    return true;
  }
  progress?.update('正在检查绑定包完整性…');
  const info = packages[0];
  const insp = (await Api.inspectBindle(info.path, profileState.scheme?.id)) as BindleInspection;
  await openBindleImportPreview(info.path, insp, {
    onClose: () => cleanupDroppedPaths(cleanupPaths || [info.path]),
  });
  return true;
}

export async function addDroppedMaterialFiles(
  entryId: string,
  files: DroppedFileLike[],
  progress: PaymentAiProgressHandle | null = null,
): Promise<boolean> {
  if (!files.length) return false;
  progress?.update('正在读取拖入材料…');
  const paths = await droppedFilesToPaths(files, { dropped: true });
  let cleanupDeferred = false, added = false;
  try {
    progress?.update(preferenceState.paymentAiEnabled ? '正在识别文件类型和付款金额…' : '正在识别文件类型…');
    const infos = await materialInfosForPaths(paths, progress);
    if (await openInboundBindle(infos, paths, progress)) {
      cleanupDeferred = true;
      return false;
    }
    progress?.update('正在校验并添加到当前条目…');
    const result = await addTargetedMaterials(entryId, infos, progress, paths);
    if ('previewOpened' in result) {
      cleanupDeferred = result.previewOpened;
      return false;
    }
    // 全部在确认框里取消时没有新增材料，调用方不应再提示“已添加”。
    added = result.added_paths ? result.added_paths.length > 0 : true;
  } finally {
    if (!cleanupDeferred) await cleanupDroppedPaths(paths);
  }
  return added;
}

export async function addMaterialInfosToEntry(
  entryId: string,
  infos: MaterialFileInfo[],
): Promise<AddMaterialsResult> {
  await validateDroppedMaterialsForEntry(entryId, infos);
  const paymentInfos: PaymentAddInfo[] = [];
  const addedPaths: string[] = [];
  for (const info of infos) {
    const options: { role_id?: string; apply_payment_ai?: boolean; payment_ai_job_id?: string } = info.type === 'payment_screenshot'
      ? {
          apply_payment_ai: false,
          payment_ai_job_id: info.payment_ai_job_id,
        }
      : {};
    if (info.role_id) options.role_id = info.role_id;
    const att = (await addAttachmentWithInspectionConfirmation(
      entryId,
      info.path,
      info.type,
      '',
      options,
    )) as EntryAttachment | null;
    if (!att) continue;
    addedPaths.push(info.path);
    if (info.type === 'payment_screenshot') {
      paymentInfos.push({
        ...info,
        paid_amount: info.paid_amount || att.payment_ai?.paid_amount || '',
      });
    }
  }
  const message = await settlePaymentAmountAfterAdd(entryId, paymentInfos);
  return { message: message || (addedPaths.length ? '' : '未添加材料，已有查验单保持不变。'), added_paths: addedPaths };
}

class DifferentInvoice extends Error {
  constructor(readonly entry: Entry, readonly files: MaterialFileInfo[]) {
    super('所选发票与当前条目的发票号码不同，请单独导入。');
  }
}

// 仅在明确指定条目的入口转入导入预览。自动绑定、批量绑定仍由调用方处理错误。
async function addTargetedMaterials(
  entryId: string, infos: MaterialFileInfo[], progress: PaymentAiProgressHandle | null,
  cleanupPaths: string[], closePicker?: () => void,
): Promise<AddMaterialsResult | { previewOpened: boolean }> {
  const detail = entryState.activeDetailModal;
  const origin = getTopModalMask();
  const isCurrent = () => getTopModalMask() === origin
    && entryState.activeDetailModal === detail
    && (!detail || entryState.activeDetailEntryId === entryId);
  try {
    return await addMaterialInfosToEntry(entryId, infos);
  } catch (error) {
    if (!(error instanceof DifferentInvoice)) throw error;
    if (!isCurrent()) return { previewOpened: false };
    const { entry, files } = error;
    const scan = await Api.scanFiles(files.map(file => file.path));
    if (!scan.groups.length || scan.ignored?.length || scan.ungrouped?.length
      || scan.groups.some(group => !group.invoice_no || group.invoice_no === entry.invoice_no)) {
      throw new Error(scan.ignored?.[0]?.warning || scan.ungrouped?.[0]?.warning || '无法确认发票号码，请检查原始发票文件。');
    }
    const invoiceNo = scan.groups.length === 1 ? scan.groups[0].invoice_no : '';
    const existing = invoiceNo
      ? (await Api.listEntries({ keyword: invoiceNo })).find(item => item.invoice_no === invoiceNo)
      : undefined;
    progress?.close();
    const skipped = files.length < infos.length ? '本次未添加其他材料，请另行添加。' : '';
    if (!isCurrent()) return { previewOpened: false };
    const confirmed = await confirmDialog({
      title: existing ? '这张发票已导入' : scan.groups.length === 1 ? '这是另一张发票' : '这些发票与当前条目不同',
      message: (existing
        ? '这张发票已有对应条目，可以打开查看或补充材料。'
        : '所选发票与当前条目的发票号码不同。每张发票需要单独建一个条目。') + skipped,
      confirmText: existing ? '打开已有条目' : '新建条目',
    });
    if (!confirmed || !isCurrent()) return { previewOpened: false };

    closePicker?.();
    if (existing) {
      await openEntryDetail(existing.id, null, { replaceModal: detail || undefined });
      return { previewOpened: false };
    }
    openBatchImportPreview(scan, undefined, {
      fromEntry: { profileId: entry.profile_id, batchId: entry.batches?.[0]?.id || '' },
      cleanupPaths,
    });
    return { previewOpened: true };
  }
}

export async function validateDroppedMaterialsForEntry(
  entryId: string,
  infos: MaterialFileInfo[],
): Promise<void> {
  const entry = await Api.getEntry(entryId);
  if (isEntryReimbursed(entry as WorkspaceEntry)) {
    throw new Error('该条目所属批次已报销锁定，如需补充材料请先撤回已报销');
  }
  const wrongInvoices: MaterialFileInfo[] = [];
  const unconfirmedInvoices: string[] = [];
  for (const info of infos) {
    const path = info.path;
    const type = info.type || classifyAttachmentByName(path);
    if (type !== 'invoice_pdf' && type !== 'invoice_xml') continue;
    try {
      const result = type === 'invoice_xml'
        ? await Api.parseFiles(path, null)
        : await Api.parseFiles(null, path);
      const invoiceNo = result?.parsed?.invoice_no || '';
      if (entry.invoice_no && invoiceNo && invoiceNo !== entry.invoice_no) {
        wrongInvoices.push(info);
      } else if (entry.invoice_no && !invoiceNo) {
        unconfirmedInvoices.push(baseName(path));
      }
    } catch (error) {
      if (infos.length === 1) throw error;
      if (entry.invoice_no || entry.has_invoice) unconfirmedInvoices.push(baseName(path));
    }
  }
  if (unconfirmedInvoices.length) {
    throw new Error(`无法确认发票是否属于当前条目：${unconfirmedInvoices.join('、')}。请检查文件是否为原始发票 PDF 或 XML。`);
  }
  if (wrongInvoices.length) throw new DifferentInvoice(entry, wrongInvoices);
}

export async function autoBindMaterialInfos(
  infos: MaterialFileInfo[],
  extraEntries: Array<EntryBindingCandidate | string> = [],
  options: { cleanupPaths?: string[] } = {},
): Promise<AutoBindResult> {
  const candidates = (extraEntries || [])
    .map((entry) => (typeof entry === 'string' ? entry : entry.entry_id || entry.id || ''))
    .filter(Boolean);
  const planned = (await Api.suggestMaterialBindings(infos, candidates)) as MaterialFileInfo[];
  const auto: Array<{ info: MaterialFileInfo; entryId: string }> = [];
  const manual: MaterialFileInfo[] = [];

  for (const info of planned) {
    if (info.suggested_entry_id) auto.push({ info, entryId: info.suggested_entry_id });
    else manual.push(info);
  }

  const grouped = new Map<string, MaterialFileInfo[]>();
  for (const item of auto) {
    const group = grouped.get(item.entryId);
    if (group) group.push(item.info);
    else grouped.set(item.entryId, [item.info]);
  }
  const added: MaterialFileInfo[] = [];
  for (const [entryId, group] of grouped) {
    const result = await addMaterialInfosToEntry(entryId, group);
    added.push(...group.filter((info) => !result?.added_paths || result.added_paths.includes(info.path)));
  }
  if (manual.length) openAttachDroppedFiles(manual.map((info) => info.path), {
    infos: manual,
    cleanupPaths: options.cleanupPaths,
  });
  return { auto: added, manual, skipped: auto.length - added.length };
}

export async function handleLooseMaterialInfos(
  infos: MaterialFileInfo[],
  cleanupPaths?: string[],
): Promise<boolean> {
  if (!infos.length) return false;
  // 独立拖入或粘贴的材料应按全库匹配，含已归档条目。只有与一批发票同时导入的
  // 材料才由 openBatchImportPreview 显式限定到本次新建条目。
  const bind = await autoBindMaterialInfos(infos, [], { cleanupPaths });
  const manualPaths = new Set(bind.manual.map((info) => info.path));
  await cleanupDroppedPaths((cleanupPaths || infos.map((info) => info.path)).filter((p) => !manualPaths.has(p)));
  if (bind.auto.length) {
    await refreshEntries();
    toast(`已自动绑定 ${bind.auto.length} 份材料`, 'ok');
  } else if (bind.skipped) {
    toast('未添加材料，已有查验单保持不变。', 'ok');
  }
  return true;
}

export function readFileAsDataURL(file: Blob | DroppedFileLike): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : String(reader.result ?? ''));
    const fileName = 'name' in file && file.name ? file.name : '拖入的文件';
    // 微信等应用的缓存文件受系统保护，WebKit 读不到时只会报英文的 "The I/O read operation failed."。
    reader.onerror = () => reject(new Error(
      `无法读取「${fileName}」：文件可能在受系统保护的位置（如微信的缓存），请先另存到桌面或「下载」文件夹再拖入。`));
    reader.readAsDataURL(file as Blob);
  });
}

// 拖入时原生层已经知道文件的真实位置，后端直接从磁盘复制到中转区，不把文件内容读进页面再回传。
// 粘贴的文件没有磁盘位置，只能读取内容；拿不到原生路径时（返回 null）也退回读取内容。
export async function nativeDroppedPaths(list: DroppedFileLike[]): Promise<string[] | null> {
  const result = await Api.takeDroppedPaths(list.map((file) => ({ name: file.name, size: file.size })));
  return result?.paths?.length === list.length ? result.paths : null;
}

// 截图粘贴有时没有文件名，或名字不带扩展名；按图片类型补上，后面按扩展名识别图片时才认得出来。
export const IMAGE_MIME_EXTENSIONS: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/bmp': '.bmp',
  'image/gif': '.gif',
};

export function droppedFileName(file: DroppedFileLike): string {
  const name = file.name || 'dropped-file';
  const extension = IMAGE_MIME_EXTENSIONS[String(file.type || '').toLowerCase()];
  return extension && !/\.[A-Za-z0-9]{1,5}$/.test(name) ? name + extension : name;
}

export async function droppedFilesToPaths(
  files: Iterable<DroppedFileLike> | ArrayLike<DroppedFileLike> | null | undefined,
  { dropped = false }: { dropped?: boolean } = {},
): Promise<string[]> {
  const list = Array.from(files || []);
  if (!list.length) return [];
  const directPaths = list.map(dragFilePath).filter(Boolean);
  if (directPaths.length === list.length) return directPaths;
  if (dropped) {
    const nativePaths = await nativeDroppedPaths(list);
    if (nativePaths) return nativePaths;
  }
  const payload: Array<{ name: string; data_url: string }> = [];
  for (const file of list) {
    payload.push({ name: droppedFileName(file), data_url: await readFileAsDataURL(file) });
  }
  const saved = await Api.saveDroppedFiles(payload);
  return saved.paths || [];
}

export async function cleanupDroppedPaths(paths?: string[] | null): Promise<void> {
  if (!paths || !paths.length) return;
  try { await Api.cleanupDroppedFiles(paths); }
  catch (_) { /* 清理失败不影响用户当前操作 */ }
}

export function setupMaterialDrop(
  zone: HTMLElement | null | undefined,
  entryId: string,
  onDone: () => void | Promise<void>,
): void {
  if (!zone) return;
  zone.ondragover = (ev: DragEvent) => {
    ev.preventDefault();
    zone.classList.add('dragging');
  };
  zone.ondragleave = () => zone.classList.remove('dragging');
  zone.ondrop = async (ev: DragEvent) => {
    ev.preventDefault();
    zone.classList.remove('dragging');
    const files = Array.from(ev.dataTransfer?.files || []);
    const progress = taskProgress('正在读取拖入材料…');
    try {
      const added = await addDroppedMaterialFiles(entryId, files, progress);
      progress.close();
      if (added) await onDone();
    } catch (err) { toast(asErrorMessage(err), 'err'); }
    finally { progress.close(); }
  };
}

export function setupGlobalDrop(): void {
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  const hasFiles = (dt: DataTransfer | null | undefined) => Boolean(dt && Array.from(dt.types || []).includes('Files'));
  const keepOverlayVisible = (ev: DragEvent) => {
    showDragOverlay();
    updateDragHint(ev.target instanceof Element && !!ev.target.closest('.entry-card'), dragItemsAreImages(ev.dataTransfer));
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hideDragOverlay, 220);
  };
  document.addEventListener('dragenter', (ev: DragEvent) => {
    if (!hasFiles(ev.dataTransfer)) return;
    keepOverlayVisible(ev);
  });
  document.addEventListener('dragleave', (ev: DragEvent) => {
    if (ev.clientX <= 0 || ev.clientY <= 0 ||
        ev.clientX >= window.innerWidth || ev.clientY >= window.innerHeight) {
      clearTimeout(hideTimer);
      hideDragOverlay();
    }
  });
  document.addEventListener('dragover', (ev: DragEvent) => {
    if (!hasFiles(ev.dataTransfer)) return;
    ev.preventDefault();
    keepOverlayVisible(ev);
  });
  document.addEventListener('drop', async (ev: DragEvent) => {
    if (!ev.dataTransfer?.files?.length) return;
    ev.preventDefault();
    clearTimeout(hideTimer);
    hideDragOverlay();
    if (ev.target instanceof Element && ev.target.closest('.entry-card, .material-drop, .modal-mask')) return;
    const progress = taskProgress('正在读取拖入文件…');
    let paths: string[] = [];
    let cleanupDeferred = false;
    try {
      paths = await droppedFilesToPaths(Array.from(ev.dataTransfer.files), { dropped: true });
      // 空白处拖入的图片可能是商家给的取票二维码：先换成从税务平台取回的发票文件，其余照旧。
      const qr = await expandQrTicketImages(paths, progress);
      paths = qr.paths;
      if (!paths.length) { reportQrOutcome(qr); return; }
      progress.update('正在识别文件类型和材料信息…');
      const infos = await materialInfosForPaths(paths, progress);
      if (await openInboundBindle(infos, paths, progress)) {
        cleanupDeferred = true;
        reportQrOutcome(qr);
        return;
      }
      const activeBatch = window.ActiveBindleBatch;
      if (activeBatch && $('#modalRoot')?.lastChild === activeBatch.mask) {
        await cleanupDroppedPaths(paths);
        toast('批量导入窗口仅支持添加 .tidoc 绑定包', 'err');
        return;
      }
      await processClassifiedDropPaths(
        infos,
        paths,
        (count) => `${count} 个拖入文件`,
        '请拖入发票 PDF、XML 或方案要求的材料',
        qr,
        progress,
      );
    } catch (e) {
      if (!cleanupDeferred) await cleanupDroppedPaths(paths);
      toast(asErrorMessage(e, '处理拖入文件失败'), 'err');
    } finally {
      progress.close();
    }
  });
  document.addEventListener('dragend', () => {
    clearTimeout(hideTimer);
    hideDragOverlay();
  });
  window.addEventListener('blur', () => {
    clearTimeout(hideTimer);
    hideDragOverlay();
  });
}

export function filesFromClipboard(ev: ClipboardEventLike): DroppedFileLike[] {
  const dt = ev.clipboardData;
  if (!dt) return [];
  const out: DroppedFileLike[] = Array.from(dt.files || []);
  const keyOf = (file: DroppedFileLike) => JSON.stringify([file.name, file.size, file.type]);
  const listed = new Map<string, number>();
  for (const file of out) listed.set(keyOf(file), (listed.get(keyOf(file)) || 0) + 1);
  for (const item of Array.from(dt.items || [])) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (!file) continue;
    const key = keyOf(file);
    const remaining = listed.get(key) || 0;
    if (remaining > 0) listed.set(key, remaining - 1);
    else out.push(file);
  }
  return out;
}

export function setupClipboardUpload(): void {
  document.addEventListener('paste', async (ev: ClipboardEvent) => {
    const files = filesFromClipboard(ev);
    if (!files.length) return;
    ev.preventDefault();
    const activeEntryId = entryState.activeDetailEntryId as string | null;
    const progress = taskProgress('正在读取剪切板材料…');
    let paths: string[] = [];
    let cleanupDeferred = false;
    let qr: ExpandQrResult | null = null;
    try {
      paths = await droppedFilesToPaths(files);
      // 在条目详情里粘贴的图片是该条目的材料，不判断二维码；其他情况下先看是不是取票二维码。
      if (!activeEntryId) {
        qr = await expandQrTicketImages(paths, progress);
        paths = qr.paths;
        if (!paths.length) { reportQrOutcome(qr); return; }
      }
      progress.update('正在识别文件类型和材料信息…');
      const infos = await materialInfosForPaths(paths, progress);
      if (await openInboundBindle(infos, paths, progress)) {
        cleanupDeferred = true;
        reportQrOutcome(qr);
        return;
      }
      const activeBatch = window.ActiveBindleBatch;
      if (activeBatch && $('#modalRoot')?.lastChild === activeBatch.mask) {
        await cleanupDroppedPaths(paths);
        toast('批量导入窗口仅支持添加 .tidoc 绑定包', 'err');
        return;
      }
      if (activeEntryId) {
        const activeEntry = (entryState.entries || []).find((item) => item.id === activeEntryId);
        if (activeEntry && isEntryReimbursed(activeEntry as WorkspaceEntry)) {
          await cleanupDroppedPaths(paths);
          toast('该条目所属批次已报销锁定，如需补充材料请先撤回已报销', 'err');
          return;
        }
        progress.update(preferenceState.paymentAiEnabled ? '正在添加材料并识别付款金额…' : '正在添加材料…');
        const result = await addTargetedMaterials(activeEntryId, infos, progress, paths);
        if ('previewOpened' in result) {
          if (!result.previewOpened) await cleanupDroppedPaths(paths);
          return;
        }
        await cleanupDroppedPaths(paths);
        const detailModal = entryState.activeDetailModal as ModalApi | null;
        if (detailModal?.mask?.isConnected && $('#modalRoot')?.lastChild === detailModal.mask) {
          progress.update('正在刷新材料状态和校验结果…');
          await reopenEntryDetail(detailModal, activeEntryId, { affectsStatus: true });
        } else {
          await refreshEntries();
        }
        toast(result.message || `已添加 ${result.added_paths?.length ?? infos.length} 份材料到当前条目`, 'ok');
        return;
      }
      await processClassifiedDropPaths(
        infos,
        paths,
        (count) => `剪切板 ${count} 个文件`,
        '剪切板里没有可导入的发票或材料',
        qr,
        progress,
      );
    } catch (e) {
      if (!cleanupDeferred) await cleanupDroppedPaths(paths);
      toast(asErrorMessage(e, '读取剪切板失败'), 'err');
    } finally {
      progress.close();
    }
  });
}

// 拖入文件时只留一条提示：空白区（虚线框）导入，悬停的条目卡片（高亮）绑定材料。
export const DRAG_HINT_IMPORT = '松开导入：发票 PDF / XML 或 .tidoc 绑定包';

export function showDragOverlay(): void {
  // 弹窗里没有「空白区导入」，页面级提示会误导；弹窗内的材料拖放区自带高亮。
  if ($('#modalRoot')?.lastChild) return;
  document.body.classList.add('dragging-files');
  if ($('.drag-overlay')) return;
  document.body.appendChild(el('div', 'drag-overlay', '<div class="drag-hint"></div>'));
  updateDragHint(false);
}

// 拖动过程中浏览器只告诉我们每一项的类型，不告诉文件名；类型拿不到时按默认提示。
export function dragItemsAreImages(dt?: DataTransfer | null): boolean {
  const files = Array.from(dt?.items || []).filter((item) => item.kind === 'file');
  return files.length > 0 && files.every((item) => String(item.type || '').startsWith('image/'));
}

// 拖入图片时浏览器只给类型，不给文件名；落点决定是导入还是加入当前条目。
export function dragHintText(onCard: boolean, images = false): string {
  if (onCard) return '松开添加材料到此条目';
  if (!images) return DRAG_HINT_IMPORT;
  return '松开导入：取票二维码图片，或添加为材料';
}

export function updateDragHint(onCard: boolean, images = false): void {
  document.body.classList.toggle('drag-over-card', onCard);
  const hint = $('.drag-hint') as HTMLElement | null;
  const text = dragHintText(onCard, images);
  if (hint && hint.textContent !== text) hint.textContent = text;
}

export function hideDragOverlay(): void {
  document.body.classList.remove('dragging-files', 'drag-over-card');
  $$('.entry-card.card-dragging').forEach((card: Element) => card.classList.remove('card-dragging'));
  const ov = $('.drag-overlay') as HTMLElement | null;
  if (ov) ov.remove();
}

export async function openAttachDroppedFiles(
  paths: string[],
  options: OpenAttachDroppedFilesOptions = {},
): Promise<void> {
  const infos: MaterialFileInfo[] = options.infos || paths.map((path) => ({
    path,
    name: baseName(path),
    type: classifyAttachmentByName(path),
    type_label: attachTypeLabel(classifyAttachmentByName(path)),
  }));
  const cleanupPaths = options.cleanupPaths || paths;
  if (!profileState.currentProfileId) {
    await cleanupDroppedPaths(cleanupPaths);
    toast('请先创建报账人', 'err');
    return;
  }
  let entries: Entry[] = [];
  try {
    entries = (await Api.listEntries({})).filter((entry) => !isEntryReimbursed(entry as WorkspaceEntry));
  } catch (e) {
    await cleanupDroppedPaths(cleanupPaths);
    toast(asErrorMessage(e), 'err');
    return;
  }
  if (!entries.length) {
    await cleanupDroppedPaths(cleanupPaths);
    toast('还没有可绑定的在办条目', 'err');
    return;
  }

  let submitting = false;
  let m!: ModalApi;
  m = modal({
    title: '绑定材料',
    guard: () => !submitting,
    bodyComponent: AttachDroppedFilesDialog,
    bodyProps: {
      infos,
      entries,
      entryLabel: dropEntryLabel,
    },
    wide: true,
    onClose: () => {
      void cleanupDroppedPaths(cleanupPaths);
    },
    footer: [
      mkBtn('取消', 'ghost', async () => {
        if (submitting) return;
        await cleanupDroppedPaths(cleanupPaths);
        m.close();
      }),
      mkBtn('确认绑定', 'primary', async () => {
        if (submitting) return;
        submitting = true;
        const submit = m.foot.querySelector('.btn.primary') as HTMLButtonElement | null;
        if (submit) submit.disabled = true;
        m.body.inert = true;
        try {
          let progress: ReturnType<typeof taskProgress> | null = null;
          try {
            const selectedInfos = m.getBodyComponent<{
              getSelectedInfos: () => SelectedAttachMaterial[];
            }>()?.getSelectedInfos();
            if (!selectedInfos) return;
            if (selectedInfos.some((info) => !info.entryId)) {
              toast('请为每份材料选择条目', 'err');
              return;
            }
            progress = taskProgress(`正在绑定 ${selectedInfos.length} 份材料…`);
            const grouped = new Map<string, SelectedAttachMaterial[]>();
            selectedInfos.forEach((info) => {
              const group = grouped.get(info.entryId);
              if (group) group.push(info);
              else grouped.set(info.entryId, [info]);
            });
            const messages: string[] = [];
            let addedCount = 0;
            for (const [entryId, group] of grouped) {
              const result = await addMaterialInfosToEntry(entryId, group);
              if (result.message) messages.push(result.message);
              addedCount += result.added_paths?.length ?? group.length;
            }
            await cleanupDroppedPaths(cleanupPaths);
            m.close();
            await refreshEntries();
            toast(messages.join('；') || `已绑定 ${addedCount} 份材料`, 'ok');
          } catch (e) { toast(asErrorMessage(e), 'err'); }
          finally { progress?.close(); }
        } finally {
          submitting = false;
          if (submit) submit.disabled = false;
          m.body.inert = false;
        }
      }),
    ],
  });
}

export function dropEntryLabel(e: Entry | WorkspaceEntry): string {
  const item = (e.fields?.actual_item_name?.current) || (e.items?.[0]?.actual_name) || e.seller || '未命名条目';
  return `${item} · ${e.invoice_no || '无发票号'} · ${fmtMoney(e.total)}`;
}

export function attachTypeLabel(t: string): string {
  return ATTACHMENT_TYPE_OPTS.find(([value]) => value === t)?.[1] || t;
}

async function processClassifiedDropPaths(
  infos: MaterialFileInfo[],
  paths: string[],
  sourceLabel: (count: number) => string,
  emptyMessage: string,
  qr: ExpandQrResult | null,
  progress: DropProgressHandle,
): Promise<void> {
  const invoiceInfos = infos.filter(isInvoiceImportInfo);
  const materialInfos = infos.filter(isLooseMaterialInfo);
  if (invoiceInfos.length) {
    progress.update('正在扫描发票并整理导入分组…');
    const scan = await Api.scanFiles(invoiceInfos.map((info) => info.path));
    openBatchImportPreview(scan, qrSourceLabel(sourceLabel(invoiceInfos.length), qr, invoiceInfos.length), {
      pendingMaterialInfos: materialInfos,
      cleanupPaths: paths,
      qrReport: qr?.report,
    });
    return;
  }
  if (materialInfos.length) {
    progress.update(preferenceState.paymentAiEnabled ? '正在识别金额并匹配对应条目…' : '正在准备手动绑定付款截图…');
    await handleLooseMaterialInfos(materialInfos, paths);
    reportQrOutcome(qr);
    return;
  }
  await cleanupDroppedPaths(paths);
  if (qr?.report?.failed?.length) reportQrOutcome(qr);
  else toast(emptyMessage, 'err');
}

export async function pickAndAddAttachmentsToEntry(
  entryId: string,
  type: string,
  onAdded: () => Promise<void> | void,
  closePicker?: () => void,
): Promise<void> {
  let progress: ReturnType<typeof taskProgress> | null = null;
  try {
    const res = await Api.pickFiles(type === 'payment_screenshot' || type === 'physical_image');
    const paths = res.paths || [];
    if (!paths.length) return;
    progress = taskProgress(type === 'payment_screenshot'
      ? (preferenceState.paymentAiEnabled ? '正在识别付款截图金额…' : '正在添加付款截图…')
      : '正在校验并添加材料…');
    let message = '';
    if (type === 'invoice_pdf' || type === 'invoice_xml') {
      const result = await addTargetedMaterials(entryId, paths.map(path => ({ path, type })), progress, [], closePicker);
      if ('previewOpened' in result) return;
    } else if (type === 'payment_screenshot') {
      const infos = (await materialInfosForPaths(paths, progress)).map((info) => ({ ...info, type }));
      progress.update('正在添加截图并处理实付金额…');
      const result = await addMaterialInfosToEntry(entryId, infos);
      message = result.message;
    } else {
      let added = 0;
      for (const p of paths) if (await addAttachmentWithInspectionConfirmation(entryId, p, type)) added++;
      if (!added) return;
    }
    await onAdded();
    toast(message || '材料已添加', 'ok');
  } catch (err) {
    toast(asErrorMessage(err), 'err');
  } finally {
    progress?.close();
  }
}

export async function addAttachmentFlow(
  entryId: string,
  parentModal: ModalApi,
  presetType?: AttachmentType | string,
): Promise<void> {
  let m!: ModalApi;
  let submitting = false;
  m = modal({
    title: '添加材料',
    bodyComponent: AddAttachmentDialog,
    bodyProps: { presetType },
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      mkBtn('选择文件并添加', 'primary', async () => {
        if (submitting) return;
        const type = m.getBodyComponent<{ getType: () => string }>()?.getType();
        if (!type) return;
        submitting = true;
        try {
          await pickAndAddAttachmentsToEntry(entryId, type, async () => {
            m.close();
            await reopenEntryDetail(parentModal, entryId, { affectsStatus: true });
          }, () => m.close());
        } finally {
          submitting = false;
        }
      }),
    ],
  });
}
