import type { SortedCheckLine, WorkspaceEntry } from '../entries/types';
import { CHECK_CATEGORIES } from './common';

const CHECK_CATEGORY_ORDER: Record<string, number> = Object.fromEntries(
  CHECK_CATEGORIES.map(([id], index) => [id, index]),
);

export function sortedCheckLines(e: WorkspaceEntry): SortedCheckLine[] {
  return (e.check_lines || [])
    .map((line, index) => ({ ...line, index }))
    .sort(
      (a, b) =>
        (Number(a.reviewed) - Number(b.reviewed))
        || ((CHECK_CATEGORY_ORDER[a.category] ?? 99) - (CHECK_CATEGORY_ORDER[b.category] ?? 99))
        || (a.index - b.index),
    );
}
