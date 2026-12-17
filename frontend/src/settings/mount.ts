import { nextTick, type Component } from 'vue';
import { mountVue } from '../mount';
import { $ } from '../workspace/common';
import { MODAL_EASE, prefersReducedMotion } from '../workspace/modal';
import type { ModalApi } from './types';

export function mountSettingsModal<TExposed = Record<string, unknown>>(
  component: Component,
  props: Record<string, unknown> = {},
) {
  const body = document.createElement('div');
  return { body, ...mountVue<TExposed>(body, component, props) };
}

export async function morphModalHeightVue(dialog: ModalApi, applyChange: () => void): Promise<void> {
  const box = dialog?.mask ? ($('.modal', dialog.mask) as HTMLElement | null) : null;
  const before = box?.offsetHeight ?? 0;
  applyChange();
  await nextTick();
  if (!box || !box.animate || prefersReducedMotion() || !box.isConnected) return;
  const after = box.offsetHeight;
  if (Math.abs(after - before) < 4) return;
  box.animate([{ height: `${before}px` }, { height: `${after}px` }], { duration: 200, easing: MODAL_EASE });
  dialog.body.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });
}
