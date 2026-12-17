import { Api } from '../api';
import type { CheckLine, SortedCheckLine, WorkspaceEntry } from '../entries/types';
import { State } from './state';
import { esc, toast, CHECK_LABEL, CHECK_CATEGORIES, CHECK_CATEGORY_LABEL } from './common';
import { isEntryReimbursed } from './entryRules';
import { syncEntryAfterChange } from './entries';

export function sortedCheckLines(e: WorkspaceEntry): SortedCheckLine[] {
  const order: Record<string, number> = Object.fromEntries(CHECK_CATEGORIES.map(([id], index) => [id, index]));
  return (e.check_lines || [])
    .map((line, index) => ({ ...line, index }))
    .sort((a, b) => (Number(a.reviewed) - Number(b.reviewed)) || ((order[a.category] ?? 99) - (order[b.category] ?? 99)) || (a.index - b.index));
}

// 详情里的逐条提醒：待核对的在前，已核对的灰显在后，可撤销。严重问题的条目不能逐条核对。
export function checkLinesHtml(e: WorkspaceEntry): string {
  const lines = sortedCheckLines(e);
  if (!lines.length) return '';
  const checkCategoryLabel = CHECK_CATEGORY_LABEL as Record<string, string | undefined>;
  const reviewable = e.check_status === 'warning' && !isEntryReimbursed(e);
  const pending = lines.filter((line) => !line.reviewed);
  const rows = lines.map((line) => `
    <li class="check-line${line.reviewed ? ' reviewed' : ''}">
      <span class="check-line-cat">${esc(checkCategoryLabel[line.category] || '其他')}</span>
      <span class="check-line-text">${esc(line.text)}</span>
      ${reviewable ? (line.reviewed
        ? `<span class="check-line-state">已核对</span><button type="button" class="link-btn" data-check-review="${line.index}" data-reviewed="0">撤销</button>`
        : `<button type="button" class="link-btn" data-check-review="${line.index}" data-reviewed="1" title="核对过、没有问题时点这里，这条提醒不再列入「识别提醒」">标为已核对</button>`) : ''}
    </li>`).join('');
  const all = reviewable && pending.length > 1
    ? '<button type="button" class="link-btn check-review-all" data-check-review-all>全部标为已核对</button>' : '';
  return `<div class="hint warn compact-hint check-lines-block"><ul class="check-lines">${rows}</ul>${all}</div>`;
}

// 详情里核对或撤销提醒：就地刷新提醒块和标题标记，不重开详情，便于连续核对几条。
export function bindCheckLineActions(body: HTMLElement, entryId: string, lines: CheckLine[]): void {
  const run = async (texts: string[], reviewed: boolean) => {
    try {
      const detail = await Api.reviewCheckLines(entryId, texts, reviewed, State.currentProfileId || undefined);
      const block = body.querySelector('[data-check-block]') as HTMLElement | null;
      if (block) block.innerHTML = checkLinesHtml(detail);
      const badge = body.querySelector('[data-detail-check-badge]') as HTMLElement | null;
      if (badge) badge.innerHTML = detailCheckBadge(detail);
      bindCheckLineActions(body, entryId, detail.check_lines || []);
      await syncEntryAfterChange(entryId, { affectsStatus: true }, detail);
    } catch (err) {
      toast((err as Error).message, 'err');
    }
  };
  const block = body.querySelector('[data-check-block]');
  if (!block) return;
  block.querySelectorAll<HTMLButtonElement>('[data-check-review]').forEach((button) => {
    button.onclick = () => {
      const line = lines[Number(button.dataset.checkReview)];
      if (line) void run([line.text], button.dataset.reviewed === '1');
    };
  });
  const all = block.querySelector('[data-check-review-all]') as HTMLButtonElement | null;
  if (all) all.onclick = () => void run(lines.filter((line) => !line.reviewed).map((line) => line.text), true);
}

export function detailCheckBadge(e: WorkspaceEntry): string {
  if (!e.check_status || e.check_status === 'pass') return '';
  if (e.check_status === 'warning' && !(e.check_open || []).length) return '';
  const checkLabelMap = CHECK_LABEL as Record<string, string | undefined>;
  return `<span class="badge ${esc(e.check_status)}">${checkLabelMap[e.check_status] || ''}</span>`;
}
