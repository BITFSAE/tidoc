export type TidocIconName =
  | 'close'
  | 'check'
  | 'chevronDown'
  | 'chevronLeft'
  | 'chevronRight'
  | 'moreHorizontal'
  | 'plus'
  | 'pencil'
  | 'note'
  | 'pdf'
  | 'xml'
  | 'image'
  | 'inspect'
  | 'search'
  | 'lock'
  | 'folder'
  | 'folderOutput'
  | 'tag'
  | 'wallet'
  | 'upload'
  | 'cloud'
  | 'cloudUpload'
  | 'trash'
  | 'archive'
  | 'rotateCcw'
  | 'eye'
  | 'checkCircle'
  | 'list'
  | 'stop'
  | 'filter'
  | 'doc'
  | 'globe'
  | 'bilibili'
  | 'github';

export interface TidocIconsApi {
  icon(name: TidocIconName | (string & {}), size?: number, cls?: string): string;
  paths: Readonly<Record<TidocIconName, string>>;
}

export type FloatingSide = 'top' | 'bottom' | 'left' | 'right';
export type FloatingAlign = 'start' | 'center' | 'end';
export type FloatingPlacement = FloatingSide | `${FloatingSide}-${FloatingAlign}` | (string & {});

export interface FloatingRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface FloatingAnchorRect {
  x?: number;
  y?: number;
  left?: number;
  top?: number;
  width?: number;
  height?: number;
  getBoundingClientRect?: () => FloatingRect | DOMRect;
}

export type FloatingAnchor = Element | FloatingAnchorRect | null | undefined;

export interface FloatingPositionOptions {
  placement?: FloatingPlacement;
  offset?: number;
  padding?: number;
  zIndexBase?: number;
}

export interface FloatingPositionResult {
  x: number;
  y: number;
  side: FloatingSide;
  flipped: boolean;
}

export type TidocBusyTarget = HTMLButtonElement | (HTMLElement & { disabled?: boolean }) | Element;

export interface TidocUIApi {
  positionFloating(
    floatingEl: HTMLElement | Element | null | undefined,
    anchor: FloatingAnchor,
    options?: FloatingPositionOptions,
  ): FloatingPositionResult;
  topModalZ(baseZ?: number): number;
  setBusy(button: TidocBusyTarget | null | undefined, busy: boolean, busyLabel?: string): void;
}

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectRecord {
  select: HTMLSelectElement;
  field: HTMLSpanElement;
  trigger: HTMLButtonElement;
  labelNode: HTMLElement;
  options: SelectOption[];
  observer: MutationObserver;
  display: string;
  destroyed: boolean;
  activeIndex?: number;
}

export interface CloseMenuOptions {
  restoreFocus?: boolean;
}

export interface TidocSelectApi {
  enhanceSelects(root?: ParentNode | Node | null): SelectRecord[];
  prune(): void;
  close(options?: CloseMenuOptions): void;
}

declare global {
  interface Window {
    TidocIcons: TidocIconsApi;
    TidocUI: TidocUIApi;
    TidocSelect: TidocSelectApi;
  }
}
