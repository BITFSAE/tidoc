import { createApp, nextTick, type App, type Component, type ComponentPublicInstance } from 'vue';
import { enhanceNativeSelects } from './workspace/startup';

export interface MountedVue<TExposed = Record<string, unknown>> {
  app: App<Element>;
  instance: ComponentPublicInstance & TExposed;
  unmount: () => void;
}

const pendingSelectRoots = new Set<HTMLElement>();
let selectFlushScheduled = false;

export function mountVue<TExposed = Record<string, unknown>>(
  host: HTMLElement,
  component: Component,
  props: Record<string, unknown> = {},
): MountedVue<TExposed> {
  const app = createApp(component, props);
  const instance = app.mount(host) as ComponentPublicInstance & TExposed;
  let unmounted = false;
  const unmount = () => {
    if (unmounted) return;
    unmounted = true;
    app.unmount();
  };
  return { app, instance, unmount };
}

export function syncNativeSelects(root: HTMLElement | null | undefined): void {
  if (!root) return;
  pendingSelectRoots.add(root);
  if (selectFlushScheduled) return;
  selectFlushScheduled = true;
  nextTick(() => {
    selectFlushScheduled = false;
    const roots = [...pendingSelectRoots];
    pendingSelectRoots.clear();
    for (const target of roots) {
      if (!target.isConnected) continue;
      // 若外层容器也在本轮刷新队列里，跳过其子容器避免重复扫描。
      const coveredByAncestor = roots.some((other) => other !== target && other.isConnected && other.contains(target));
      if (!coveredByAncestor) {
        enhanceNativeSelects(target);
      }
    }
  });
}
