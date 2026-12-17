import { PaymentAiUI } from '../payment-ai-ui';
import { esc, fmtMoney } from '../workspace/common';
import type {
  ActionEntryLike,
  InspectionInfo,
  VerificationBatchJob,
  VerificationFinishResult,
} from './types';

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
  const suffixes = ['th', 'st', 'nd', 'rd'];
  const ordinal = (n: number): string => `${n}${suffixes[(n % 100 - 20) % 10] || suffixes[n % 100] || 'th'}`;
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

export function asErrorMessage(err: unknown, fallback = ''): string {
  if (err instanceof Error) return err.message || fallback;
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message?: unknown }).message ?? '') || fallback;
  }
  return String(err ?? '') || fallback;
}

const VERIFICATION_AUTO_TITLES: Record<string, string> = {
  starting: '正在打开查验平台',
  waiting: '正在读取验证码',
  recognizing: 'AI 正在识别验证码',
  submitting: '正在提交验证码',
  retry: '正在换一张验证码重试',
};

export function verificationAutoTitle(autoState: string): string {
  return VERIFICATION_AUTO_TITLES[autoState] || 'AI 正在自动查验';
}

export function formatVerificationAttachmentDetail(result: VerificationFinishResult): string {
  const warning = result.cleanup_warning || '';
  if (warning) return warning;
  const captchaCost = Number(result.auto_cost) > 0
    ? `验证码识别费用：${PaymentAiUI.money(Number(result.auto_cost))}。` : '';
  const countLine = result.inspection
    ? (Number(result.inspection.count) > 1
      ? `这是${inspectionCountText(result.inspection, false)}，条目的「识别提醒」里会写明次数。`
      : result.inspection.count
        ? `这是${inspectionCountText(result.inspection, false)}。`
        : '查验单正文没有读出查验次数，「识别提醒」里会请你核对。')
    : '';
  const sourceLine = result.source_trashed
    ? '已归入当前条目，原 PDF 已移到废纸篓或回收站。'
    : result.replaced ? '已替换原有的查验单。' : '已归入当前条目的查验材料。';
  return sourceLine + countLine + captchaCost;
}

export function entryInspectionCount(entry: ActionEntryLike): number {
  return Number(entry.attachment_types?.inspection_pdf || 0);
}

export function isEntryInspectionFlagged(entry: ActionEntryLike): boolean {
  return (entry.check_open || []).includes('inspection');
}

export function isEntryCompleteForVerification(entry: ActionEntryLike): boolean {
  return !!(entry.invoice_no && entry.invoice_date && entry.total);
}

export function verificationPlanNote(entry: ActionEntryLike, replaceExisting: boolean): string {
  if (!isEntryCompleteForVerification(entry)) return '缺少发票号码、开票日期或价税合计';
  if (entryInspectionCount(entry) > 0 && !replaceExisting) {
    return `已有查验单${isEntryInspectionFlagged(entry) ? '（有查验单提醒）' : ''}，跳过`;
  }
  return '';
}

export function verificationWaitingText(entry: ActionEntryLike): string {
  const count = entryInspectionCount(entry);
  if (count <= 0) return '等待开始';
  return count > 1 ? '等待开始 · 成功后替换最近的一份，其余保留' : '等待开始 · 成功后替换原查验单';
}

const BATCH_STATE_LABELS: Record<string, string> = {
  queued: '排队中',
  opening: '正在打开',
  verifying: '自动查验中',
  done: '已保存',
  failed: '未完成',
  skipped: '已跳过',
  cancelled: '已取消',
};

const BATCH_AUTO_LABELS: Record<string, string> = {
  waiting: '读取验证码',
  recognizing: '识别验证码',
  submitting: '提交验证码',
  retry: '重试中',
  backoff: '等待官网限流',
  success: '保存查验单',
  starting: '正在打开平台',
  failed: '未完成',
};

export function verificationBatchStateLabel(state: string): string {
  return BATCH_STATE_LABELS[state] || state;
}

export function verificationBatchAutoLabel(autoState: string): string {
  return BATCH_AUTO_LABELS[autoState] || '自动查验中';
}

export function formatVerificationBatchSummary(job: VerificationBatchJob, skippedHere: number): string {
  const cancelled = (job.items || []).filter((item) => item.state === 'cancelled').length;
  const parts = [job.done ? '已结束' : `进度 ${job.completed}/${job.total}`, `已保存 ${job.succeeded} 条`];
  if (job.failed) parts.push(`未完成 ${job.failed} 条`);
  if (cancelled) parts.push(`已取消 ${cancelled} 条`);
  if (skippedHere + job.skipped) parts.push(`跳过 ${skippedHere + job.skipped} 条`);
  if (job.cost > 0) parts.push(`识别费用 ${PaymentAiUI.money(job.cost)}`);
  return parts.join(' · ');
}
