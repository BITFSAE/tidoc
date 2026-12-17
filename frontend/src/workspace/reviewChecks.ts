import type { SortedCheckLine, WorkspaceEntry } from '../entries/types';
import { CHECK_CATEGORIES } from './common';

export function sortedCheckLines(e: WorkspaceEntry): SortedCheckLine[] {
  const order: Record<string, number> = Object.fromEntries(CHECK_CATEGORIES.map(([id], index) => [id, index]));
  return (e.check_lines || [])
    .map((line, index) => ({ ...line, index }))
    .sort((a, b) => (Number(a.reviewed) - Number(b.reviewed)) || ((order[a.category] ?? 99) - (order[b.category] ?? 99)) || (a.index - b.index));
}
