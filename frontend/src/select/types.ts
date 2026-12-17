import type { SelectOption, SelectRecord } from '../primitives';

export type MenuPhase = '' | 'entering' | 'open';

export interface TriggerRenderProps {
  field: HTMLSpanElement;
  label: string;
  disabled: boolean;
  expanded: boolean;
  ariaLabel?: string;
  controlsId?: string;
  activeDescendantId?: string;
  justifyContent?: string;
  isBlock: boolean;
  maxWidth?: string;
  onClick: (event: MouseEvent) => void;
  onKeydown: (event: KeyboardEvent) => void;
  onNodes?: (nodes: { trigger: HTMLButtonElement; labelNode: HTMLElement } | null) => void;
}

export type TriggerPatch = Partial<Omit<TriggerRenderProps, 'field' | 'onClick' | 'onKeydown' | 'onNodes'>>;

export interface MenuRenderProps {
  open: boolean;
  phase: MenuPhase;
  ariaLabel: string;
  options: readonly SelectOption[];
  selectedValue: string;
  activeIndex: number;
  dropUp: boolean;
  onSelectIndex: (index: number) => void;
  onHoverIndex: (index: number) => void;
  onMenuNode?: (node: HTMLDivElement | null) => void;
}

export type MenuPatch = Partial<Omit<MenuRenderProps, 'onSelectIndex' | 'onHoverIndex' | 'onMenuNode'>>;

export interface TriggerMountHandle {
  readonly trigger: HTMLButtonElement;
  readonly labelNode: HTMLElement;
  update: (patch: TriggerPatch) => void;
  destroy: () => void;
}

export interface MenuMountHandle {
  ensureNode: () => HTMLDivElement;
  update: (patch: MenuPatch) => HTMLDivElement;
  dispose: () => void;
}

export interface SelectRuntime {
  triggerHandle: TriggerMountHandle;
  onSelectClick: (event: MouseEvent) => void;
  onSelectFocus: () => void;
}

export type { SelectOption, SelectRecord };
