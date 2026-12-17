import type { SelectOption, SelectRecord } from '../primitives';

export type MenuPhase = '' | 'entering' | 'open';

export interface SelectOptionItem extends SelectOption {
  disabled?: boolean;
}

export interface TriggerRenderProps {
  label: string;
  disabled: boolean;
  expanded: boolean;
  ariaLabel?: string;
  controlsId?: string;
  activeDescendantId?: string;
  justifyContent?: string;
  isBlock: boolean;
  maxWidth?: string;
  triggerId?: string;
  onClick: (event: MouseEvent) => void;
  onKeydown: (event: KeyboardEvent) => void;
  onNodes?: (nodes: { trigger: HTMLButtonElement; labelNode: HTMLElement } | null) => void;
}

export type TriggerPatch = Partial<Omit<TriggerRenderProps, 'onClick' | 'onKeydown' | 'onNodes'>>;

export interface MenuRenderProps {
  open: boolean;
  phase: MenuPhase;
  ariaLabel: string;
  options: readonly SelectOptionItem[];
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

export interface SelectMenuState {
  expanded: boolean;
  controlsId?: string;
  activeDescendantId?: string;
}

export interface SelectMenuSession {
  readonly anchorEl: HTMLElement;
  readonly triggerEl: HTMLElement;
  isActive: () => boolean;
  getOptions: () => readonly SelectOptionItem[];
  getSelectedValue: () => string;
  getAriaLabel: () => string;
  applyValue: (value: string, option: SelectOptionItem, index: number) => void;
  emitChange?: (value: string) => void;
  onMenuStateChange: (state: SelectMenuState) => void;
}

export interface SelectRuntime {
  triggerHandle: TriggerMountHandle;
  session: SelectMenuSession;
  onSelectClick: (event: MouseEvent) => void;
  onSelectFocus: () => void;
}

export type { SelectOption, SelectRecord };
