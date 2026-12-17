import { AdapterUI } from '../adapter-ui';
import { Api } from '../api';
import type { ModalApi } from '../adapter/types';
import { qrReportHtml, bindQrReport, mountQrTip, type QrReport } from '../qr-ticket';
import { State } from './state';
import { $, el, esc, toast, taskProgress } from './common';
import { enhanceNativeSelects, selectedClaimantId, claimantConfirmHtml, setupInlineProfileCreation } from './startup';
import { actualBatchId, refreshEntries } from './filters';
import { isBatchReimbursed } from './entries';
import { batchSharedInfo } from './batches';
import { modal, mkBtn } from './modal';
import { openProfileManager } from './profiles';
import { openEntryDetail } from './detail';
import {
  autoBindMaterialInfos,
  cleanupDroppedPaths,
  attachTypeLabel,
  type AutoBindResult,
  type MaterialFileInfo,
} from './drop';

export interface BatchScanFile {
  path: string;
  name: string;
  type: string;
  type_label?: string;
  invoice_no?: string;
  warning?: string;
}

export interface BatchScanGroup {
  key: string;
  label: string;
  invoice_no?: string;
  selected?: boolean;
  warnings?: string[];
  files: BatchScanFile[];
}

export interface BatchScanResult {
  groups: BatchScanGroup[];
  ungrouped?: BatchScanFile[];
  ignored?: BatchScanFile[];
  total_files: number;
  invoice_pdf_count?: number;
  invoice_xml_only_count?: number;
  matched_xml_count?: number;
}

export interface BatchImportPreviewOptions {
  pendingMaterialInfos?: MaterialFileInfo[];
  qrReport?: QrReport | null;
  cleanupPaths?: string[];
}

interface BatchPreviewGroup {
  key: string;
  label: string;
  selected: boolean;
  created: boolean;
  error: string;
  existingEntryId: string;
  existingBatchReimbursed: boolean;
  existingBatchReimbDate: string;
  warnings: string[];
  files: BatchScanFile[];
}

interface CreatedBatchEntry {
  group?: string;
  label?: string;
  entry_id?: string;
  id?: string;
  invoice_no?: string;
}

interface BatchCreateFailure {
  key?: string;
  group?: string;
  code?: string;
  error?: string;
  existing_entry_id?: string;
  existing_batch_id?: string;
  existing_batch_name?: string;
  existing_batch_archived?: boolean;
  existing_batch_reimbursed?: boolean;
  existing_batch_reimbursement_date?: string;
  invoice_no?: string;
}

interface BatchCreateResponse {
  created?: number;
  entry_ids?: string[];
  created_entries?: CreatedBatchEntry[];
  failed?: BatchCreateFailure[];
}

function asErrorMessage(err: unknown): string {
  return (err as { message?: string } | null | undefined)?.message || '';
}

// ------------------------------------------------------------------ 批量导入
export async function openBatchImport(): Promise<void> {
  if (!State.currentProfileId) { toast('请先创建报账人', 'err'); openProfileManager(true); return; }
  const body = el('div') as HTMLDivElement;
  body.innerHTML = `
    <div class="import-choice-grid">
      <button class="import-choice" id="biFolder">
        <b>选择文件夹</b>
        <span>扫描其中的发票 PDF 和 XML</span>
      </button>
      <button class="import-choice" id="biFiles">
        <b>多选发票文件</b>
        <span>选择几张 PDF，可同时选 XML</span>
      </button>
    </div>
    <div id="biQrTip"></div>`;
  mountQrTip(body.querySelector('#biQrTip'));
  const m = modal({
    title: '批量导入',
    body,
    footer: [mkBtn('取消', 'ghost', () => m.close())],
  });
  (body.querySelector('#biFolder') as HTMLButtonElement).onclick = () => { m.close(); openBatchImportFromFolder(); };
  (body.querySelector('#biFiles') as HTMLButtonElement).onclick = () => { m.close(); openBatchImportFromFiles(); };
}

export async function openBatchImportFromFolder(): Promise<void> {
  let picked: { path?: string } | null | undefined;
  try { picked = await Api.pickFolder(); } catch (e) { toast(asErrorMessage(e), 'err'); return; }
  const folder = picked && picked.path;
  if (!folder) return;
  const progress = taskProgress('正在扫描文件夹中的发票和 XML…');
  try {
    const scan = (await Api.scanFolder(folder)) as BatchScanResult;
    openBatchImportPreview(scan, folder);
  } catch (e) { toast('扫描失败：' + asErrorMessage(e), 'err'); }
  finally { progress.close(); }
}

export async function openBatchImportFromFiles(): Promise<void> {
  let picked: { paths?: string[] } | null | undefined;
  try { picked = await Api.pickFiles(true); } catch (e) { toast(asErrorMessage(e), 'err'); return; }
  const paths = (picked && picked.paths) || [];
  if (!paths.length) return;
  const progress = taskProgress(`正在扫描 ${paths.length} 个发票文件…`);
  try {
    const scan = (await Api.scanFiles(paths)) as BatchScanResult;
    openBatchImportPreview(scan, `${paths.length} 个文件`);
  } catch (e) { toast('扫描失败：' + asErrorMessage(e), 'err'); }
  finally { progress.close(); }
}

export function openBatchImportPreview(
  scan: BatchScanResult,
  sourceLabel?: string,
  options: BatchImportPreviewOptions = {},
): void {
  const groups: BatchPreviewGroup[] = scan.groups.map((g) => ({
    key: g.key,
    label: g.label,
    selected: g.selected !== false,
    created: false,
    error: '',
    existingEntryId: '',
    existingBatchReimbursed: false,
    existingBatchReimbDate: '',
    warnings: g.warnings || [],
    files: g.files.map((f) => ({ ...f })),
  }));
  const ungrouped = scan.ungrouped || [];
  const ignored = scan.ignored || [];
  const pendingMaterialInfos = options.pendingMaterialInfos || [];
  const activeBatches = State.batches.filter((batch) => !batch.archived && !isBatchReimbursed(batch));
  const currentBatchId = actualBatchId();
  const currentBatchObj = currentBatchId ? State.batches.find((batch) => batch.id === currentBatchId) : null;
  const focusedReimbursed = !!(currentBatchObj && isBatchReimbursed(currentBatchObj));
  let selectedImportProfileId = State.currentProfileId || State.profiles[0]?.id || '';
  let selectedImportBatchId = activeBatches.some((batch) => batch.id === currentBatchId) ? currentBatchId : '';
  if (focusedReimbursed) {
    toast('当前批次已报销锁定，新导入条目已放入「未进批次」');
  }
  let newImportBatchName = '';
  const NEW_IMPORT_BATCH = '__new_batch__';

  const body = el('div') as HTMLDivElement;
  // 二维码取票的结果（取回几张、哪些没成功）放在窗口里；「在浏览器中打开」只需绑定一次，重绘不影响。
  if (options.qrReport) bindQrReport(body, options.qrReport);
  const render = () => {
    const groupRows = groups.map((g, gi) => `
      <div class="bi-group${g.selected ? '' : ' off'}${g.error ? ' failed' : ''}${g.created ? ' created' : ''}">
        <div class="bi-group-head">
          <label class="bi-ignore"><input type="checkbox" data-bi-group="${gi}" ${g.selected ? 'checked' : ''} ${g.created ? 'disabled' : ''}/> ${g.created ? '已创建' : '导入'}</label>
          <b>组 ${esc(g.label)}</b>
          <span class="bi-count">${batchGroupSummary(g)}</span>
        </div>
        ${g.files.map((f) => `
          <div class="bi-file">
            <span class="attach-type">${esc(f.type_label || attachTypeLabel(f.type))}</span>
            <span class="bi-name" data-tooltip-overflow="${esc(f.name)}">${esc(f.name)}</span>
            ${f.warning ? `<span class="bi-warning">${esc(f.warning)}</span>` : ''}
          </div>`).join('')}
        ${(g.warnings || []).length ? `<div class="bi-warning">${g.warnings.map(esc).join('；')}</div>` : ''}
        ${g.error ? `<div class="bi-error"><b>未创建：</b>${esc(g.error)}${g.existingBatchReimbursed && g.existingBatchReimbDate && !String(g.error).includes(g.existingBatchReimbDate) ? `（报销日期：${esc(g.existingBatchReimbDate)}）` : ''}${g.existingEntryId ? ` <button type="button" class="link-btn" data-bi-existing="${esc(g.existingEntryId)}">查看已有条目</button>` : ''}</div>` : ''}
      </div>`).join('') || '<div class="hint">没有找到可导入的发票 PDF 或有效 XML。可以先导入 XML，打印票面前补充 PDF。</div>';

    const ungroupedRows = ungrouped.length ? `
      <div class="detail-section" style="margin-top:16px">
        <h3>未匹配 XML<span class="h3-line"></span></h3>
        <div class="hint" style="margin-bottom:10px">这些 XML 暂未识别到发票号，请检查文件后重试。有发票号的 XML 可先导入，打印票面前再补 PDF。</div>
        <div class="bi-muted-list">${ungrouped.map((f) => `
          <div class="bi-file">
            <span class="attach-type">${esc(f.type_label || 'XML')}</span>
            <span class="bi-name" data-tooltip-overflow="${esc(f.name)}">${esc(f.name)}</span>
            <span class="bi-warning">${esc(f.warning || '')}</span>
          </div>`).join('')}</div>
      </div>` : '';

    const pendingRows = pendingMaterialInfos.length ? `
      <div class="detail-section" style="margin-top:16px">
        <h3>可自动绑定材料<span class="h3-line"></span></h3>
        <div class="bi-muted-list">${pendingMaterialInfos.map((f) => `
          <div class="bi-file">
            <span class="attach-type">${esc(f.type_label || attachTypeLabel(f.type))}</span>
            <span class="bi-name" data-tooltip-overflow="${esc(f.name)}">${esc(f.name)}</span>
            ${f.invoice_no ? `<span class="bi-warning">发票号 ${esc(f.invoice_no)}</span>` : ''}
            ${f.warning ? `<span class="bi-warning">${esc(f.warning)}</span>` : ''}
          </div>`).join('')}</div>
      </div>` : '';

    const ignoredRows = ignored.length ? `
      <div class="detail-section" style="margin-top:16px">
        <h3>未参与批量<span class="h3-line"></span></h3>
        <div class="bindle-inline-note" style="margin-bottom:8px">拖到主界面或条目详情中绑定到具体条目</div>
        <div class="bi-muted-list">${ignored.map((f) => `
          <div class="bi-file">
            <span class="attach-type">${esc(f.type_label || '跳过')}</span>
            <span class="bi-name" data-tooltip-overflow="${esc(f.name)}">${esc(f.name)}</span>
            <span class="bi-warning">${esc(f.warning || '')}</span>
          </div>`).join('')}</div>
      </div>` : '';

    const countText = `共 ${scan.total_files} 个文件`;
    const sourceText = sourceLabel && sourceLabel !== `${scan.total_files} 个文件` ? `${esc(sourceLabel)} · ${countText}` : countText;
    body.innerHTML = `
      ${AdapterUI.chooser()}
      <div class="batch-import-summary">
        <div><span>条目</span><b>${scan.invoice_pdf_count || groups.length}</b></div>
        <div><span>XML</span><b>${scan.matched_xml_count || 0}</b></div>
        <div><span>跳过</span><b>${ignored.length + ungrouped.length}</b></div>
      </div>
      <div class="bindle-inline-note" style="margin-top:10px">${sourceText}（按发票 PDF 建条并带入同组 XML）</div>
      ${qrReportHtml(options.qrReport)}
      <div class="import-assignment-grid">
        ${claimantConfirmHtml(selectedImportProfileId)}
        <div class="form-row claimant-row">
          <label for="biBatchSelect">报账批次</label>
          <select id="biBatchSelect">
            <option value=""${selectedImportBatchId ? '' : ' selected'}>未进批次</option>
            ${activeBatches.map((batch) => `<option value="${esc(batch.id)}"${batch.id === selectedImportBatchId ? ' selected' : ''}>${esc(batch.name)}${batchSharedInfo(batch) ? '（共享）' : ''} · ${batch.stats?.count || 0} 条</option>`).join('')}
            <option value="${NEW_IMPORT_BATCH}"${selectedImportBatchId === NEW_IMPORT_BATCH ? ' selected' : ''}>＋ 新建批次…</option>
          </select>
          <input id="biNewBatchName" class="${selectedImportBatchId === NEW_IMPORT_BATCH ? '' : 'hidden'}" value="${esc(newImportBatchName)}" placeholder="输入新批次名称" aria-label="新批次名称"/>
        </div>
      </div>
      <div class="bi-groups" style="margin-top:14px">${groupRows}</div>
      ${pendingRows}
      ${ungroupedRows}
      ${ignoredRows}`;

    const claimantSelect = body.querySelector('[data-claimant-select]') as HTMLSelectElement | null;
    if (claimantSelect) claimantSelect.onchange = () => { selectedImportProfileId = claimantSelect.value; };
    const batchSelect = body.querySelector('#biBatchSelect') as HTMLSelectElement;
    const newBatchInput = body.querySelector('#biNewBatchName') as HTMLInputElement;
    batchSelect.onchange = () => {
      selectedImportBatchId = batchSelect.value;
      newBatchInput.classList.toggle('hidden', selectedImportBatchId !== NEW_IMPORT_BATCH);
      if (selectedImportBatchId === NEW_IMPORT_BATCH) newBatchInput.focus();
    };
    newBatchInput.oninput = () => { newImportBatchName = newBatchInput.value; };
    body.querySelectorAll<HTMLButtonElement>('[data-bi-existing]').forEach((button) => {
      button.onclick = () => openEntryDetail(button.dataset.biExisting || '').catch((e) => toast(asErrorMessage(e), 'err'));
    });

    body.querySelectorAll<HTMLInputElement>('[data-bi-group]').forEach((cb) => {
      cb.onchange = () => {
        const group = groups[Number(cb.dataset.biGroup)];
        group.selected = cb.checked;
        group.error = '';
        render();
      };
    });
    enhanceNativeSelects(body);
    setupInlineProfileCreation(body);
  };
  render();

  const allPreviewPaths = (): string[] => options.cleanupPaths || [
    ...groups.flatMap((g) => g.files.map((f) => f.path)),
    ...ungrouped.map((f) => f.path),
    ...ignored.map((f) => f.path),
    ...pendingMaterialInfos.map((f) => f.path),
  ];
  let cleanupOnClose = allPreviewPaths;
  const createdEntries: CreatedBatchEntry[] = [];
  let resolvedBatchId = '';
  let resolvedBatchName = '';
  let m!: ModalApi;
  const assignCreatedEntriesToBatch = async (progress: ReturnType<typeof taskProgress>): Promise<void> => {
    const ids = createdEntries.map((entry) => entry.entry_id || entry.id || '').filter(Boolean);
    if (!ids.length || !selectedImportBatchId) return;
    if (selectedImportBatchId === NEW_IMPORT_BATCH && !newImportBatchName.trim()) {
      throw new Error('请填写新批次名称');
    }
    progress.update('正在设置报账批次…');
    if (selectedImportBatchId === NEW_IMPORT_BATCH) {
      if (!resolvedBatchId) {
        const batch = await Api.createBatch(newImportBatchName.trim(), '', ids);
        resolvedBatchId = batch.id;
        resolvedBatchName = batch.name;
      } else {
        await Api.setEntriesBatch(ids, resolvedBatchId);
      }
      return;
    }
    await Api.setEntriesBatch(ids, selectedImportBatchId);
    resolvedBatchId = selectedImportBatchId;
    resolvedBatchName = activeBatches.find((batch) => batch.id === selectedImportBatchId)?.name || '';
  };
  const finishCreatedEntries = async (progress: ReturnType<typeof taskProgress>): Promise<void> => {
    await assignCreatedEntriesToBatch(progress);
    if (pendingMaterialInfos.length) progress.update('正在识别并匹配随附材料…');
    const bind: Pick<AutoBindResult, 'auto' | 'manual'> = pendingMaterialInfos.length && createdEntries.length
      ? await autoBindMaterialInfos(pendingMaterialInfos, createdEntries)
      : { auto: [], manual: [] };
    const manualPaths = new Set((bind.manual || []).map((f) => f.path));
    const cleanupNow = allPreviewPaths().filter((p) => !manualPaths.has(p));
    cleanupOnClose = () => [];
    await cleanupDroppedPaths(cleanupNow);
    await refreshEntries();
    m.close();
    if (bind.auto && bind.auto.length) {
      toast(`已创建 ${createdEntries.length} 条${resolvedBatchName ? `到「${resolvedBatchName}」` : ''}，并绑定 ${bind.auto.length} 份材料`, 'ok');
    } else {
      toast(`已创建 ${createdEntries.length} 条${resolvedBatchName ? `到「${resolvedBatchName}」` : ''}`, 'ok');
    }
  };
  let submitting = false;
  m = modal({
    title: '确认导入',
    guard: () => !submitting,
    wide: true, body,
    onClose: () => cleanupDroppedPaths(cleanupOnClose()),
    footer: [
      mkBtn('取消', 'ghost', async () => {
        if (submitting) return;
        await cleanupDroppedPaths(allPreviewPaths());
        m.close();
      }),
      mkBtn('创建选中条目', 'primary', async () => {
        if (submitting) return;
        submitting = true;
        const submit = m.foot.querySelector('.btn.primary') as HTMLButtonElement;
        submit.disabled = true;
        try {
          if (selectedImportBatchId === NEW_IMPORT_BATCH && !newImportBatchName.trim()) {
            toast('请填写新批次名称', 'err');
            (body.querySelector('#biNewBatchName') as HTMLInputElement | null)?.focus();
            return;
          }
          const payload = groups
            .filter((g) => g.selected && !g.created)
            .map((g) => ({ key: g.key, label: g.label, files: g.files.map((f) => ({ path: f.path, type: f.type })) }));
          body.inert = true;
          if (!payload.length) {
            if (!createdEntries.length) { toast('没有可创建的分组', 'err'); return; }
            const progress = taskProgress('正在完成已创建条目的材料处理…');
            try { await finishCreatedEntries(progress); }
            catch (e) { toast(asErrorMessage(e), 'err'); }
            finally { progress.close(); }
            return;
          }
          const progress = taskProgress(`正在创建 ${payload.length} 个报账条目…`);
          try {
            const schemeSelect = $('[data-import-scheme]', body) as HTMLSelectElement | null;
            const r = (await Api.batchCreateEntries(
              selectedClaimantId(body),
              payload,
              '',
              schemeSelect?.value || null,
              selectedImportBatchId === NEW_IMPORT_BATCH ? null : selectedImportBatchId || null,
            )) as BatchCreateResponse;
            createdEntries.push(...(r.created_entries || []));
            const failedByKey = new Map<string, BatchCreateFailure>(
              (r.failed || []).map((item) => [item.key || item.group || '', item]),
            );
            const createdKeys = new Set((r.created_entries || []).map((item) => item.group || '').filter(Boolean));
            groups.forEach((group) => {
              const failure = failedByKey.get(group.key) || failedByKey.get(group.label);
              if (failure) {
                group.error = failure.error || '导入失败';
                group.existingEntryId = failure.existing_entry_id || '';
                group.existingBatchReimbursed = !!failure.existing_batch_reimbursed;
                group.existingBatchReimbDate = failure.existing_batch_reimbursement_date || '';
                group.selected = false;
              } else if (createdKeys.has(group.key) || payload.some((item) => item.key === group.key)) {
                group.created = true;
                group.selected = false;
                group.error = '';
              }
            });
            await refreshEntries();
            if (r.failed && r.failed.length) {
              render();
              if (createdEntries.length) {
                const primary = m.foot.querySelector('.btn.primary') as HTMLButtonElement | null;
                if (primary) primary.textContent = '完成已创建条目';
              }
              const detail = r.failed.length === 1
                ? `${r.created ? `已创建 ${r.created} 条；` : ''}未创建：${r.failed[0].error}`
                : `有 ${r.failed.length} 组未创建，请查看标红原因`;
              toast(detail, 'err');
              return;
            }
            await finishCreatedEntries(progress);
          } catch (e) { toast(asErrorMessage(e), 'err'); }
          finally { progress.close(); }
        } finally {
          submitting = false;
          submit.disabled = false;
          body.inert = false;
        }
      }),
    ],
  });
}

export function batchGroupSummary(g: Pick<BatchScanGroup, 'files'>): string {
  const count = (type: string) => g.files.filter((f) => f.type === type).length;
  return count('invoice_xml') ? `${g.files.length} 个文件 · 含 XML` : `${g.files.length} 个文件`;
}
