import { JSDOM } from 'jsdom';

const BASE_HTML =
  '<!doctype html><html lang="zh-CN"><body>' +
  '<div id="app" class="app"></div>' +
  '<div id="modalRoot"></div>' +
  '<div id="toastRoot" class="toast-root" aria-live="polite"></div>' +
  '</body></html>';

const FORCE_WINDOW_GLOBALS = [
  'window',
  'document',
  'localStorage',
  'sessionStorage',
  'matchMedia',
  'getComputedStyle',
  'Event',
  'CustomEvent',
  'MouseEvent',
  'KeyboardEvent',
  'InputEvent',
  'FocusEvent',
  'DragEvent',
  'HTMLElement',
  'SVGElement',
  'Element',
  'Node',
];

export function setupDomEnvironment() {
  const dom = new JSDOM(BASE_HTML, {
    url: 'http://127.0.0.1/',
    pretendToBeVisual: true,
  });

  const { window } = dom;
  window.HTMLCanvasElement.prototype.getContext = () => null;

  window.matchMedia = () => ({
    matches: false,
    media: '',
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false;
    },
  });

  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.HTMLElement.prototype.focus = window.HTMLElement.prototype.focus || function () {};
  if (!window.Element.prototype.animate) {
    window.Element.prototype.animate = () => ({
      finished: Promise.resolve(),
      cancel() {},
    });
  }

  for (const key of FORCE_WINDOW_GLOBALS) {
    if (key in window) {
      Object.defineProperty(globalThis, key, { value: window[key], configurable: true, writable: true });
    }
  }

  for (const key of Object.getOwnPropertyNames(window)) {
    if (key in globalThis) continue;
    try {
      const desc = Object.getOwnPropertyDescriptor(window, key);
      if (desc) Object.defineProperty(globalThis, key, { ...desc, configurable: true });
    } catch {
      // Skip non-configurable window properties.
    }
  }

  if (!globalThis.navigator) {
    Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true });
  }
  globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
  globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
  globalThis.__VUE_OPTIONS_API__ = true;
  globalThis.__VUE_PROD_DEVTOOLS__ = false;
  globalThis.__VUE_PROD_HYDRATION_MISMATCH_DETAILS__ = false;

  return dom;
}
