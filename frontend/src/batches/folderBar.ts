import { syncHorizontalScrollers } from '../workspace/startup';
import type { Batch } from './types';

export function syncFolderTrackScroll(
  wrap: HTMLElement,
  keepScroll: number,
  revealActive: boolean,
): void {
  const trackNode = wrap.querySelector('.batch-folder-track') as HTMLElement | null;
  if (trackNode) {
    trackNode.scrollLeft = keepScroll;
    const active = revealActive
      ? (trackNode.querySelector('.batch-folder.active') as HTMLElement | null)
      : null;
    if (active) {
      const trackRect = trackNode.getBoundingClientRect();
      const chipRect = active.getBoundingClientRect();
      if (chipRect.left < trackRect.left) trackNode.scrollLeft -= trackRect.left - chipRect.left + 8;
      else if (chipRect.right > trackRect.right) trackNode.scrollLeft += chipRect.right - trackRect.right + 8;
    }
  }
  syncHorizontalScrollers();
}

export function mergeVisibleBatchOrder(
  batches: Batch[],
  visibleIds: string[],
): { order: string[]; reordered: Batch[] } {
  const visible = new Set(visibleIds);
  const byId = new Map(batches.map((batch) => [batch.id, batch]));
  const order = [
    ...visibleIds,
    ...batches.filter((batch) => !visible.has(batch.id)).map((batch) => batch.id),
  ];
  const reordered = order.map((id) => byId.get(id)).filter((batch): batch is Batch => Boolean(batch));
  return { order, reordered };
}

// 按住批次左右拖动调整顺序（只在当前的「在办」或「已归档」范围内）；移动不到 5 像素仍算单击。
// 用指针事件而非 HTML 拖放，免得和拖入文件的处理互相干扰。
export function startBatchDragController(
  downEvent: PointerEvent,
  track: HTMLElement,
  chip: HTMLElement,
  onReorder: (visibleIds: string[]) => void,
): void {
  if (downEvent.button !== 0 || downEvent.pointerType === 'touch') return;
  if (downEvent.target instanceof Element && downEvent.target.closest('[data-folder-menu]')) return;
  const chips = (): HTMLElement[] => (
    [...track.querySelectorAll('.batch-folder[data-folder]:not(.unbatched)')] as HTMLElement[]
  );
  const before = chips().map((node) => node.dataset.folder || '');
  const grabOffset = downEvent.clientX - chip.getBoundingClientRect().left;
  let dragging = false;
  let lastX = downEvent.clientX;
  let frame = 0;

  const place = () => {
    chip.style.transform = '';
    const width = chip.getBoundingClientRect().width;
    const center = lastX - grabOffset + width / 2;
    const others = chips().filter((node) => node !== chip);
    const next = others.find((node) => {
      const rect = node.getBoundingClientRect();
      return center < rect.left + rect.width / 2;
    });
    if (next) {
      if (chip.nextElementSibling !== next) track.insertBefore(chip, next);
    } else if (others.length && others[others.length - 1].nextElementSibling !== chip) {
      others[others.length - 1].after(chip);
    }
    chip.style.transform = `translateX(${lastX - grabOffset - chip.getBoundingClientRect().left}px)`;
  };

  // 指针停在批次栏两端附近时持续滚动，拖到看不见的位置也不必松手。
  const autoScroll = () => {
    const rect = track.getBoundingClientRect();
    const step = lastX < rect.left + 36 ? -10 : lastX > rect.right - 36 ? 10 : 0;
    if (step) {
      const from = track.scrollLeft;
      track.scrollLeft += step;
      if (track.scrollLeft !== from) place();
    }
    frame = requestAnimationFrame(autoScroll);
  };

  const onMove = (ev: PointerEvent) => {
    if (ev.pointerId !== downEvent.pointerId) return;
    lastX = ev.clientX;
    if (!dragging) {
      if (Math.abs(lastX - downEvent.clientX) < 5) return;
      dragging = true;
      try { chip.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
      chip.classList.add('dragging');
      document.documentElement.classList.add('batch-dragging');
      frame = requestAnimationFrame(autoScroll);
    }
    place();
  };

  const finish = (ev: PointerEvent) => {
    if (ev.pointerId !== downEvent.pointerId) return;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
    if (!dragging) return;
    cancelAnimationFrame(frame);
    chip.style.transform = '';
    chip.classList.remove('dragging');
    document.documentElement.classList.remove('batch-dragging');
    // 松手后浏览器还会补发一次单击，吞掉它，免得拖完顺手打开了这个批次。
    const swallow = (click: MouseEvent) => { click.stopPropagation(); click.preventDefault(); };
    track.addEventListener('click', swallow, true);
    setTimeout(() => track.removeEventListener('click', swallow, true), 0);
    const after = chips().map((node) => node.dataset.folder || '');
    if (after.join('\n') !== before.join('\n')) {
      onReorder(after);
    }
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
}
