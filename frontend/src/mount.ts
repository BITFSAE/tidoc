import { createApp, type App, type Component, type ComponentPublicInstance } from 'vue';

export interface MountedVue<TExposed = Record<string, unknown>> {
  app: App<Element>;
  instance: ComponentPublicInstance & TExposed;
  unmount: () => void;
}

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
