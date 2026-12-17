import { importBindleFlow, openBindleBatch } from '../bindle-ui';
import { AdapterUI } from '../adapter-ui';
import { Api, type ApiError } from '../api';
import { State } from './state';
import {
  $$,
  el,
  esc,
  toast,
  taskProgress,
  TITLE_SHORT,
  fmtMoney,
  baseName,
  dirName,
  exportDefaultName,
} from './common';
import { modal, openOnce, mkBtn } from './modal';

export interface SummaryEntry {
  invoice_no?: string;
  seller?: string;
  total?: string | number | null;
  status?: string;
}

export interface SummaryResponse {
  count?: number;
  total?: string | number;
  by_title?: Record<string, number>;
  entries?: SummaryEntry[];
}

export interface BindleTransferField {
  key?: string;
  field_key?: string;
  label?: string;
  record_count?: number;
  count?: number;
}

export interface BindleTransferPreview {
  ask_fields?: BindleTransferField[];
}

export interface ExportOutputItem {
  path: string;
}

export interface ExportPendingHandle {
  mask: HTMLElement;
  close?: () => void;
}

type ExportFormatId = 'bindle' | 'excel' | 'archive';

interface ExportFormatSpec {
  id: ExportFormatId;
  label: string;
  suffix: string;
  tail: string;
  help: string;
}

function asErrMessage(error: unknown): string {
  return (error as ApiError)?.message || String(error);
}

// ------------------------------------------------------------------ 汇总 / 绑定包 / 批量
export async function exportSummary(ids?: string[] | null): Promise<void> {
  const list = ids || (State.selected.size ? [...State.selected] : State.entries.map((e) => e.id));
  if (!list.length) { toast('没有可汇总的条目', 'err'); return; }
  try {
    const s = (await Api.buildSummary(list)) as SummaryResponse;
    const shortMap = TITLE_SHORT as Record<string, string>;
    const byTitle = Object.entries(s.by_title || {})
      .map(([t, n]) => `${shortMap[t] || t}：${n} 条`)
      .join('　·　');
    const rows = (s.entries || []).slice(0, 12).map((e, i) => `
      <tr>
        <td>${i + 1}</td><td>${esc(e.invoice_no || '未识别')}</td><td>${esc(e.seller || '未识别')}</td>
        <td class="num">${fmtMoney(e.total)}</td><td>${esc(e.status || '')}</td>
      </tr>`).join('');
    const m = modal({
      title: '汇总信息',
      wide: true,
      body: `<div class="summary-strip">
          <div><span>条目</span><b>${s.count ?? 0}</b></div>
          <div><span>合计</span><b>${fmtMoney(s.total)}</b></div>
          <div><span>抬头</span><b>${esc(byTitle || '未分组')}</b></div>
        </div>
        <table class="items-table summary-table" style="margin-top:14px">
          <thead><tr><th>#</th><th>发票号</th><th>销售方</th><th style="text-align:right">金额</th><th>状态</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="5" style="color:var(--ink-soft)">没有可显示的条目</td></tr>'}</tbody>
        </table>
        ${(s.entries || []).length > 12 ? '<div class="hint" style="margin-top:10px">这里只预览前 12 条；需要完整表格请使用导出里的“总览 Excel”。</div>' : ''}`,
      footer: [mkBtn('关闭', 'ghost', () => m.close())],
    });
  } catch (e) { toast(asErrMessage(e), 'err'); }
}

export async function doExport(ids?: string[] | null): Promise<unknown> {
  if (!ids || !ids.length) { toast('请先选择要导出的条目', 'err'); return; }
  try {
    return await openOnce(
      'export',
      (pending: ExportPendingHandle) => buildExportDialog([...ids], pending),
      '导出',
      { wide: true },
    );
  } catch (e) {
    toast(asErrMessage(e), 'err');
    return undefined;
  }
}

export async function buildExportDialog(ids: string[], pending: ExportPendingHandle): Promise<void> {
  const transferPreview = (await Api.previewBindleTransfer(ids)) as BindleTransferPreview;
  if (!pending.mask.isConnected) return;
  const body = el('div') as HTMLElement;
  const defaultName = exportDefaultName(ids);
  const formats: ExportFormatSpec[] = [
    { id: 'bindle', label: '绑定包', suffix: '.tidoc', tail: '-绑定包', help: '包含条目、材料和报账人；备注与标签按设置导出。' },
    { id: 'excel', label: '总览 Excel', suffix: '.xlsx', tail: '-总览', help: '核对条数、金额、材料状态和备注。' },
    { id: 'archive', label: '规范命名附件包', suffix: '.zip', tail: '-附件', help: '按条目分文件夹整理材料并压缩。' },
  ];
  body.innerHTML = `
    <div class="export-options">
      ${formats.map((format) => `<div class="export-choice">
        <label class="export-option">
          <input type="checkbox" data-export="${format.id}" ${format.id === 'bindle' ? 'checked' : ''}/>
          <span><b>${format.label}</b><small>${format.help}</small></span>
        </label>
        <label class="export-filename-row" ${format.id === 'bindle' ? '' : 'hidden'}><span>文件名</span><input data-export-name="${format.id}" aria-label="${format.label}文件名" value="${esc(defaultName + format.tail)}" ${format.id === 'bindle' ? '' : 'disabled'}/><span>${format.suffix}</span></label>
      </div>`).join('')}
    </div>
    ${(transferPreview.ask_fields || []).map((field) => `<label class="chk"><input type="checkbox" data-transfer-field="${esc(field.key || field.field_key)}"/>包含 ${esc(field.label)}（${field.record_count || field.count || 0} 条）</label>`).join('')}
    <p class="export-note">共 <b>${ids.length}</b> 条，导出到设置中的「导出目录」；新版绑定包需接收方使用新版软件。</p>`;

  const getFormatCheckbox = (id: string) =>
    body.querySelector(`[data-export="${id}"]`) as HTMLInputElement | null;
  const getFormatNameInput = (id: string) =>
    body.querySelector(`[data-export-name="${id}"]`) as HTMLInputElement | null;

  // 文件名只在勾选后出现，未勾选的格式保持一行高。
  const syncNameRow = (id: string) => {
    const input = getFormatNameInput(id);
    const checkbox = getFormatCheckbox(id);
    if (!input || !checkbox) return;
    input.disabled = !checkbox.checked;
    const row = input.closest('.export-filename-row') as HTMLElement | null;
    if (row) row.hidden = input.disabled;
  };
  let submitting = false;
  const m = modal({
    title: '导出',
    key: 'export',
    replace: pending.mask,
    guard: () => !submitting,
    wide: true,
    body,
    footer: [
      mkBtn('取消', 'ghost', () => { if (!submitting) m.close(); }),
      mkBtn('开始导出', 'primary', async () => {
        if (submitting) return;
        submitting = true;
        const submit = m.foot.querySelector('.btn.primary') as HTMLButtonElement | null;
        if (submit) submit.disabled = true;
        try {
          const checkedBoxes = [...body.querySelectorAll('[data-export]:checked')] as HTMLInputElement[];
          const chosen = checkedBoxes.map((x) => x.dataset.export || '').filter(Boolean);
          if (!chosen.length) { toast('请选择至少一种导出内容', 'err'); return; }
          for (const id of chosen) {
            const input = getFormatNameInput(id);
            if (!input?.value.trim()) { toast('请填写文件名', 'err'); input?.focus(); return; }
          }
          body.inert = true;
          const progress = taskProgress(`正在准备 ${ids.length} 个条目的报账数据…`);
          const outputs: ExportOutputItem[] = [];
          try {
            if (chosen.includes('bindle')) {
              progress.update('正在生成绑定包…');
              const askFieldInputs = $$('[data-transfer-field]:checked', body) as HTMLInputElement[];
              outputs.push((await Api.exportBindle(
                ids,
                getFormatNameInput('bindle')?.value.trim() || '',
                {
                  include_ask_fields: askFieldInputs
                    .map((input) => input.dataset.transferField || '')
                    .filter(Boolean),
                },
              )) as ExportOutputItem);
            }
            if (chosen.includes('excel')) {
              progress.update('正在生成总览 Excel…');
              outputs.push((await Api.exportOverviewExcel(
                ids,
                getFormatNameInput('excel')?.value.trim() || '',
              )) as ExportOutputItem);
            }
            if (chosen.includes('archive')) {
              progress.update('正在整理并压缩材料…');
              outputs.push((await Api.exportAttachmentArchive(
                ids,
                getFormatNameInput('archive')?.value.trim() || '',
              )) as ExportOutputItem);
            }
            m.close();
            showExportResult(outputs);
            toast(`已导出 ${outputs.length} 个文件`, 'ok');
          } catch (e) {
            // A later output can fail (including a name conflict); keep completed files accessible.
            for (const id of chosen.slice(0, outputs.length)) {
              const box = getFormatCheckbox(id);
              if (box) box.checked = false;
              syncNameRow(id);
            }
            if (outputs.length) showExportResult(outputs);
            toast(asErrMessage(e), 'err');
          } finally {
            progress.close();
          }
        } finally {
          submitting = false;
          if (submit) submit.disabled = false;
          body.inert = false;
        }
      }),
    ],
  });
  (body.querySelectorAll('[data-export]') as NodeListOf<HTMLInputElement>).forEach((checkbox) => {
    checkbox.onchange = () => {
      const id = checkbox.dataset.export || '';
      syncNameRow(id);
      if (checkbox.checked) getFormatNameInput(id)?.focus({ preventScroll: true });
    };
  });
  const nameInput = getFormatNameInput('bindle');
  if (nameInput) {
    nameInput.focus();
    nameInput.select();
  }
}

export function showExportResult(outputs: ExportOutputItem[]): void {
  const body = el('div') as HTMLElement;
  const rows = outputs.map((o) => `
    <div class="attach-item">
      <span class="attach-name" title="${esc(o.path)}">${esc(baseName(o.path))}</span>
      <button class="btn small ghost" data-open-export="${esc(o.path)}">打开</button>
      <button class="btn small ghost" data-open-export-dir="${esc(dirName(o.path))}">文件夹</button>
    </div>`).join('');
  body.innerHTML = `<div class="attach-list">${rows}</div>`;
  (body.querySelectorAll('[data-open-export]') as NodeListOf<HTMLButtonElement>).forEach((btn) => {
    btn.onclick = async () => {
      try { await Api.openPath(btn.dataset.openExport || ''); }
      catch (e) { toast(asErrMessage(e), 'err'); }
    };
  });
  (body.querySelectorAll('[data-open-export-dir]') as NodeListOf<HTMLButtonElement>).forEach((btn) => {
    btn.onclick = async () => {
      try { await Api.openPath(btn.dataset.openExportDir || ''); }
      catch (e) { toast(asErrMessage(e), 'err'); }
    };
  });
  const m = modal({
    title: '导出完成',
    body,
    footer: [mkBtn('关闭', 'ghost', () => m.close())],
  });
}

export async function doImport(): Promise<void> {
  if (!State.currentProfileId) { toast('请先创建报账人', 'err'); return; }
  try {
    const res = await Api.pickFiles(true, ['绑定包 (*.tidoc)']);
    const paths = res.paths || [];
    if (!paths.length) return;
    if (paths.length === 1) await importBindleFlow(paths[0]);
    else openBindleBatch(paths);
  } catch (e) { toast(asErrMessage(e), 'err'); }
}

// ------------------------------------------------------------------ 打印导出组件
export async function openPrintDialog(ids: string[]): Promise<unknown> {
  return AdapterUI.print(ids);
}
