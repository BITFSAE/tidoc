import type { Component, ComponentPublicInstance } from 'vue';
import { mountVue } from '../mount';
import { el } from '../workspace/common';
import { modal, type ModalApi, type ModalMaskElement } from '../workspace/modal';
import type { BatchScanGroup, ExportFormatSpec } from './types';

export const NEW_IMPORT_BATCH = '__new_batch__';

export const EXPORT_FORMATS: ExportFormatSpec[] = [
  { id: 'bindle', label: '绑定包', suffix: '.tidoc', tail: '-绑定包', help: '包含条目、材料和报账人；备注与标签按设置导出。' },
  { id: 'excel', label: '总览 Excel', suffix: '.xlsx', tail: '-总览', help: '核对条数、金额、材料状态和备注。' },
  { id: 'archive', label: '规范命名附件包', suffix: '.zip', tail: '-附件', help: '按条目分文件夹整理材料并压缩。' },
];

export function asTransferErrorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) {
    const message = (err as { message?: unknown }).message;
    if (message != null && String(message)) return String(message);
  }
  return err == null ? '' : String(err);
}

export function batchGroupSummary(g: Pick<BatchScanGroup, 'files'>): string {
  const hasXml = g.files.some((f) => f.type === 'invoice_xml');
  return hasXml ? `${g.files.length} 个文件 · 含 XML` : `${g.files.length} 个文件`;
}

export interface TransferModalOptions {
  title: string;
  component: Component;
  props?: Record<string, unknown>;
  wide?: boolean;
  compact?: boolean;
  key?: string;
  replace?: ModalMaskElement;
  guard?: () => boolean | Promise<boolean>;
  onClose?: () => void;
  footer: (getModal: () => ModalApi) => HTMLElement[];
}

export function mountTransferModal<TExposed = Record<string, unknown>>(
  options: TransferModalOptions,
): { modal: ModalApi; instance: ComponentPublicInstance & TExposed; body: HTMLDivElement } {
  const body = el('div') as HTMLDivElement;
  const mounted = mountVue<TExposed>(body, options.component, options.props || {});
  let dialog!: ModalApi;
  dialog = modal({
    title: options.title,
    wide: options.wide,
    compact: options.compact,
    key: options.key,
    replace: options.replace,
    guard: options.guard,
    body,
    onClose: () => {
      mounted.unmount();
      options.onClose?.();
    },
    footer: options.footer(() => dialog),
  });
  if (dialog.body && !dialog.body.contains(body)) {
    mounted.unmount();
  }
  return { modal: dialog, instance: mounted.instance, body };
}

export async function withModalSubmitting(
  state: { submitting: boolean },
  submitBtn: HTMLButtonElement | null,
  body: HTMLElement,
  action: () => Promise<void>,
): Promise<void> {
  if (state.submitting) return;
  state.submitting = true;
  if (submitBtn) submitBtn.disabled = true;
  try {
    await action();
  } finally {
    state.submitting = false;
    if (submitBtn) submitBtn.disabled = false;
    body.inert = false;
  }
}
