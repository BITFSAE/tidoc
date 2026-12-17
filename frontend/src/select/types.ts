export type MenuPhase = '' | 'entering' | 'open';

export interface SelectOptionItem {
  value: string;
  label: string;
  disabled?: boolean;
  title?: string;
}

export type SelectOption = SelectOptionItem;

export interface CloseMenuOptions {
  restoreFocus?: boolean;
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
