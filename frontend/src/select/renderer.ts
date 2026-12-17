import { Teleport, h, render } from 'vue';
import SelectMenu from './SelectMenu.vue';
import SelectTrigger from './SelectTrigger.vue';
import type {
  MenuMountHandle,
  MenuPatch,
  MenuRenderProps,
  TriggerMountHandle,
  TriggerPatch,
  TriggerRenderProps,
} from './types';

type TriggerInitProps = Omit<TriggerRenderProps, 'onNodes'>;
type MenuCallbacks = Pick<MenuRenderProps, 'onSelectIndex' | 'onHoverIndex'>;

function hasChanged<T extends object>(prev: T, patch: Partial<T>): boolean {
  for (const key of Object.keys(patch) as (keyof T)[]) {
    if (patch[key] !== prev[key]) return true;
  }
  return false;
}

/**
 * 将触发器 Vue 组件通过 Teleport 挂载到 `.select-field` 内，并在 patch 无变化时跳过重绘。
 */
export function mountTrigger(field: HTMLSpanElement, initial: TriggerInitProps): TriggerMountHandle {
  const host = document.createElement('div');
  let mountedNodes: { trigger: HTMLButtonElement; labelNode: HTMLElement } | null = null;
  let props: TriggerRenderProps = {
    ...initial,
    onNodes: (nodes) => {
      mountedNodes = nodes;
    },
  };
  let destroyed = false;

  const renderIntoField = () => {
    render(h(Teleport, { to: field }, [h(SelectTrigger, props)]), host);
  };

  renderIntoField();
  if (!mountedNodes) {
    render(null, host);
    throw new Error('SelectTrigger failed to mount');
  }
  const { trigger, labelNode } = mountedNodes;

  return {
    trigger,
    labelNode,
    update(patch: TriggerPatch): void {
      if (destroyed || !hasChanged(props, patch)) return;
      props = { ...props, ...patch };
      renderIntoField();
    },
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      render(null, host);
      mountedNodes = null;
    },
  };
}

/**
 * 创建全局共享的浮层列表渲染器，使用 `render` 保证同步 DOM 更新与完整卸载释放。
 */
export function createMenuRenderer(callbacks: MenuCallbacks): MenuMountHandle {
  let host: HTMLDivElement | null = null;
  let menuNode: HTMLDivElement | null = null;
  let props: MenuRenderProps = {
    open: false,
    phase: '',
    ariaLabel: '选项',
    options: [],
    selectedValue: '',
    activeIndex: -1,
    dropUp: false,
    onSelectIndex: callbacks.onSelectIndex,
    onHoverIndex: callbacks.onHoverIndex,
    onMenuNode: (node) => {
      menuNode = node;
    },
  };

  function ensureMounted(): HTMLDivElement {
    if (menuNode && menuNode.isConnected) return menuNode;
    if (host) {
      render(null, host);
      host = null;
      menuNode = null;
    }
    const nextHost = document.createElement('div');
    host = nextHost;
    render(h(SelectMenu, props), nextHost);
    if (!menuNode) {
      render(null, nextHost);
      host = null;
      throw new Error('SelectMenu failed to mount');
    }
    return menuNode;
  }

  return {
    ensureNode(): HTMLDivElement {
      return ensureMounted();
    },
    update(patch: MenuPatch): HTMLDivElement {
      const changed = hasChanged(props, patch);
      if (changed) props = { ...props, ...patch };
      if (menuNode && menuNode.isConnected && host) {
        if (changed) render(h(SelectMenu, props), host);
        return menuNode;
      }
      return ensureMounted();
    },
    dispose(): void {
      if (host) {
        render(null, host);
        host = null;
      }
      menuNode = null;
    },
  };
}
