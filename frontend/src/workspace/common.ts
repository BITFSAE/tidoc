import type { EntrySelectionGroup } from '../entries/types';
import { notify, beginTask } from '../feedback/notifications';
import { Api } from '../api';
import { profileState, entryState, batchState, preferenceState } from './state';

// 只索引当前列表的节点；重绘时清空，单卡刷新时替换。
export const entryCardNodes = new Map<string, HTMLElement>();
export const entryCardOrder: HTMLElement[] = [];
export const entryCardPositions = new Map<string, number>();
export const entrySelectionGroups = new Map<string, EntrySelectionGroup>();
export const collapsedEntryGroups = new Set<string>();

export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => {
  if (root === document && /^#[a-zA-Z_][\w-]*$/.test(sel)) {
    return document.getElementById(sel.slice(1)) as T | null;
  }
  return root.querySelector<T>(sel);
};
export const $$ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll<T>(sel)];
export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string | null, html?: string): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
};
const ESC_MAP: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const esc = (s: unknown): string => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ESC_MAP[c] || c);
export const uiIcon = (name: string, size = 14, cls = '') => (typeof window !== 'undefined' && window.TidocIcons?.icon(name, size, cls)) || '';
export const CLOSE_ICON = uiIcon('close', 14) || '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>';

export function toast(msg: string, kind = '', duration = 2600) {
  notify(msg, kind, duration);
}

export function taskProgress(message: string) {
  const task = beginTask(message);
  return {
    ...task,
    cancelable(callback?: (() => void) | null) {
      task.cancelable(callback ?? undefined);
    },
  };
}

export const TITLE_CLASS: Record<string, string> = {};
export const TITLE_SHORT: Record<string, string> = {};

export function configuredTitleNames() {
  // 设置里维护的报账抬头（多学校可用）；为空时列表只显示条目里出现过的抬头。
  return profileState.titleProfiles.map((p) => p.name).filter(Boolean);
}
export const BILIBILI_GUIDE_URL = 'https://www.bilibili.com/video/BV1XN3q69EPi/';
export const DOC_GUIDE_URL = 'https://www.bitfsae.com/news/tidoc-guide';
export const DOCS_SITE_URL = 'https://tidoc.bitfsae.com';
// 快捷键提示里的修饰键按平台显示：macOS 用 ⌘，其余用 Ctrl。
export const MOD_KEY = /Mac/i.test(globalThis.navigator?.platform || globalThis.navigator?.userAgent || '') ? '⌘' : 'Ctrl+';
export const CHECK_LABEL: Record<string, string> = { pass: '校验通过', warning: '识别提醒', blocked: '严重问题' };
// 识别提醒的类别，顺序与 tidoc/engine/check_lines.py 的 CATEGORIES 一致。
export const CHECK_CATEGORIES = [
  ['amount', '发票金额'], ['invoice', '发票信息'], ['title', '抬头税号'],
  ['payment', '付款截图'], ['inspection', '查验单'], ['other', '其他'],
];
export const CHECK_CATEGORY_LABEL = Object.fromEntries(CHECK_CATEGORIES);
export const USAGE_GUIDE_SEEN_KEY = 'tidoc.usageGuide.seen.v2';
export const MULTI_CLAIMANT_KEY = 'tidoc.multiClaimantMode';
export const DEFAULT_ENTRY_TITLE_KEY = 'tidoc.defaultEntryTitle';
export const PALETTE_KEY = 'tidoc.palette';
export const PALETTES = [
  { id: 'paper', name: '原纸' },
  { id: 'grove', name: '松林' },
  { id: 'ocean', name: '海盐' },
  { id: 'amber', name: '琥珀' },
  { id: 'iris', name: '鸢尾' },
  { id: 'graphite', name: '石墨' },
] as const;

export function paletteValue({ light, dark } = preferenceState.palettes) {
  return light === dark ? light : light + ':' + dark;
}

export function applyPalette(value: string | null, persist = false) {
  // 旧版的单个主题同时适用于两种模式。
  const [light, dark = light] = (value || '').split(':');
  const normalize = (id: string) => PALETTES.find(item => item.id === id)?.id ?? 'paper';
  preferenceState.palettes = { light: normalize(light), dark: normalize(dark) };
  const root = document.documentElement;
  root.dataset.palette = preferenceState.palettes[root.dataset.theme === 'dark' ? 'dark' : 'light'];
  if (persist) {
    try { localStorage.setItem(PALETTE_KEY, paletteValue()); } catch { /* 本地缓存不可用 */ }
  }
}

export const THEME_KEY = 'tidoc.themeMode';
export const VERIFICATION_WATCH_DIR_KEY = 'tidoc.invoiceVerification.watchDirectory';
export const AUTO_UPDATE_KEY = 'tidoc.update.autoCheck';
// 带 -beta.1 之类后缀的是测试版（预发布）。
export const isPrerelease = (version: string) => String(version || '').replace(/^v/, '').split('+')[0].includes('-');
export const SHOW_CREATED_AT_KEY = 'tidoc.cards.showCreatedAt';
// 视图状态（上次查看的批次、分组与排序）保存到 SQLite 通用偏好，localStorage 只作兜底。
export const VIEW_BATCH_FILTER_KEY = 'tidoc.view.batchFilter';
export const VIEW_GROUP_BY_KEY = 'tidoc.view.groupBy';
export const VIEW_GROUP_BY_EXPLICIT_KEY = 'tidoc.view.groupByExplicit';
export const VIEW_SORT_KEY = 'tidoc.view.sort';
export const VIEW_SORT_DIR_KEY = 'tidoc.view.sortDir';
export const VIEW_GROUP_BY_MODES = ['none', 'profile', 'title', 'tag', 'passenger', 'corridor'];
export const VIEW_SORT_FIELDS = ['updated', 'created', 'date', 'amount', 'seller', 'travel_date'];
export const PendingLaunchFiles: string[] = [];



export const systemThemeMedia = window.matchMedia('(prefers-color-scheme: dark)');

export function normalizeThemeMode(value: unknown) {
  return value === 'light' || value === 'dark' || value === 'system' ? value : 'system';
}

export function applyTheme(mode: string | null | undefined, { persist = false } = {}) {
  const nextMode = normalizeThemeMode(mode);
  const resolved = nextMode === 'dark' || (nextMode === 'system' && systemThemeMedia.matches)
    ? 'dark'
    : 'light';
  preferenceState.themeMode = nextMode;
  document.documentElement.dataset.themeMode = nextMode;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.palette = preferenceState.palettes[resolved];
  document.documentElement.style.colorScheme = resolved;
  syncThemeToggle();
  if (persist) {
    try { localStorage.setItem(THEME_KEY, nextMode); } catch (e) {}
  }
}

export async function animateThemeChange(mode: string, trigger: Element | null, options: { persist?: boolean } = {}) {
  return animateAppearance(() => applyTheme(mode, options), trigger);
}

export async function animateAppearance(apply: () => void, trigger: Element | null) {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduceMotion || !document.body) {
    apply();
    return;
  }

  const root = document.documentElement;
  if (typeof document.startViewTransition === 'function') {
    const rect = trigger?.getBoundingClientRect();
    const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const y = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
    const radius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );
    root.style.setProperty('--theme-origin-x', `${x}px`);
    root.style.setProperty('--theme-origin-y', `${y}px`);
    root.style.setProperty('--theme-reveal-radius', `${Math.ceil(radius)}px`);
    try {
      const transition = document.startViewTransition(apply);
      await transition.updateCallbackDone;
      return;
    } catch (e) {}
  }

  root.classList.add('theme-transition');
  document.body.offsetWidth;
  apply();
  window.setTimeout(() => root.classList.remove('theme-transition'), 280);
}

export function syncThemeToggle() {
  const button = $('#themeToggle');
  if (!button) return;
  const dark = document.documentElement.dataset.theme === 'dark';
  const label = dark ? '切换到浅色模式' : '切换到深色模式';
  button.title = label;
  button.setAttribute('aria-label', label);
}

export async function toggleTheme() {
  const button = $<HTMLButtonElement>('#themeToggle');
  if (!button) return;
  const previousMode = preferenceState.themeMode;
  const nextMode = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  button.disabled = true;
  await animateThemeChange(nextMode, button, { persist: true });
  try {
    await Api.setAppPreference(THEME_KEY, nextMode);
  } catch (e) {
    applyTheme(previousMode, { persist: true });
    toast((e as Error)?.message || String(e), 'err');
  } finally {
    button.disabled = false;
  }
}

export function handleSystemThemeChange() {
  if (preferenceState.themeMode === 'system') applyTheme('system');
}

if (systemThemeMedia.addEventListener) systemThemeMedia.addEventListener('change', handleSystemThemeChange);
else if (systemThemeMedia.addListener) systemThemeMedia.addListener(handleSystemThemeChange);
export const FIELD_LABEL: Record<string, string> = {
  paid_amount: '实付金额', actual_item_name: '实际物资名称', notes: '备注',
  invoice_no: '发票号码', total: '价税合计', buyer_name: '购买方抬头',
  buyer_tax_id: '购买方税号', title: '抬头', seller_tax_id: '销售方税号',
};
// 修改记录里自动写入的字段带来源前缀，例如「[阿里云OCR]total」，显示成「价税合计 · 采用阿里云 OCR」。
export const HISTORY_SOURCE_LABEL: Record<string, string> = {
  '阿里云OCR': '采用阿里云 OCR', '本地重新识别': '本机重新识别', '人工修正': '人工修正', '付款截图识别': '付款截图识别填写', '识别结果': '采用识别结果',
};
export function historyFieldLabel(field: string) {
  const match = /^\[(.+?)\](.+)$/.exec(String(field || ''));
  const name = match ? match[2] : field;
  const label = FIELD_LABEL[name] || OCR_FIELD_LABEL[name] || name;
  return match ? `${label} · ${HISTORY_SOURCE_LABEL[match[1]] || match[1]}` : label;
}
export function historyValue(field: string, value: string) {
  if (String(field).endsWith('items')) {
    try {
      const items = JSON.parse(value);
      if (Array.isArray(items)) {
        const labels = {name: '名称', actual_name: '实际物资名称', unit: '单位', quantity: '数量', unit_price: '单价', total: '金额', spec: '规格'};
        return items.map((item, index) => `第 ${index + 1} 行：` + Object.entries(labels)
          .filter(([key]) => item[key] != null && item[key] !== '')
          .map(([key, label]) => `${label} ${item[key]}`).join('，')).join('；') || '无明细';
      }
    } catch (e) { /* 旧记录里的明细可能是普通说明文字。 */ }
  }
  return value || '空';
}
export const OCR_FIELD_LABEL: Record<string, string> = {
  invoice_no: '发票号码', invoice_date: '发票日期', seller: '销售方',
  total: '价税合计', buyer_name: '购买方抬头', buyer_tax_id: '购买方税号',
  items: '物品明细',
};
export const OCR_CONSOLE_URL = 'https://ocr.console.aliyun.com/overview';

export function fmtMoney(v: unknown): string {
  if (v == null || v === '') return '—';
  const n = Number(v);
  return isNaN(n) ? String(v) : '¥' + n.toFixed(2);
}

export function fmtQuantity(v: unknown) {
  if (v == null || v === '') return '—';
  const text = String(v).trim();
  if (!/^-?\d+(\.\d+)?$/.test(text)) return text;
  // 只对带小数点的数值去尾零，整数（10、100…）原样展示
  if (!text.includes('.')) return text;
  return text.replace(/0+$/, '').replace(/\.$/, '') || '0';
}
export function baseName(p: string): string { return String(p).split(/[/\\]/).pop() || ''; }
export function dirName(p: string) {
  const s = String(p || '');
  const idx = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return idx > 0 ? s.slice(0, idx) : s;
}
export function fmtBytes(value: number) {
  const size = Number(value || 0);
  if (!size) return '';
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / 1024 / 1024).toFixed(size >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
}
export function fmtCheckTime(value: number | string) {
  if (!value) return '';
  const date = new Date(Number(value) * 1000);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
export function dateShort(s: string) {
  if (!s) return '无日期';
  return s.length > 10 ? s.slice(0, 10) : s;
}
export function fmtCreatedMinute(value: string | number) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 16).replace('T', ' ');
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function filenameTimestamp(date = new Date()) {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}-${pad(date.getMinutes())}`;
}

export function exportDefaultName(ids: string[]) {
  const selected = new Set(ids);
  const entries = entryState.entries.filter(entry => selected.has(entry.id));
  const batchIds = new Set<string | null | undefined>(entries.map(entry => entry.batch_id || entry.batches?.[0]?.id));
  if (entries.length === selected.size && batchIds.size === 1 && !batchIds.has(undefined) && !batchIds.has(null)) {
    const batchId = [...batchIds][0];
    const batch = batchId ? batchState.batches.find(batch => batch.id === batchId) : null;
    if (batch?.name) return batch.name;
  }
  return '报账导出-' + filenameTimestamp();
}

// inline SVG icons (优先复用 TidocIcons 统一图标集，独立单测沙箱下保留兜底)
export const I = {
  pencil: uiIcon('pencil', 16) || '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m4 20 4-1 11-11-3-3L5 16l-1 4z"/><path d="m14 5 3 3"/></svg>',
  note: uiIcon('note', 16) || '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h14v16H5z"/><path d="M8 9h8M8 13h6M8 17h4"/></svg>',
  pdf: uiIcon('pdf', 18) || '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/></svg>',
  xml: uiIcon('xml', 18) || '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="m10 13-2 2 2 2M14 13l2 2-2 2"/></svg>',
  image: uiIcon('image', 18) || '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>',
  inspect: uiIcon('inspect', 18) || '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/><path d="m8.5 11 1.7 1.7 3.3-3.4"/></svg>',
  check: uiIcon('check', 16) || '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  search: uiIcon('search', 16) || '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>',
  lock: uiIcon('lock', 12) || '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="10" x="5" y="11" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  github: uiIcon('github', 15) || '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2C6.48 2 2 6.58 2 12.23c0 4.52 2.87 8.35 6.84 9.71.5.1.68-.22.68-.49 0-.24-.01-1.05-.01-1.9-2.78.62-3.37-1.21-3.37-1.21-.45-1.18-1.11-1.49-1.11-1.49-.91-.64.07-.63.07-.63 1 .08 1.53 1.06 1.53 1.06.9 1.57 2.35 1.12 2.92.85.09-.66.35-1.12.64-1.37-2.22-.26-4.56-1.14-4.56-5.06 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.3.1-2.71 0 0 .84-.28 2.75 1.05A9.3 9.3 0 0 1 12 6.95a9.3 9.3 0 0 1 2.5.35c1.91-1.33 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.63 1.03 2.75 0 3.93-2.34 4.8-4.57 5.05.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.59.69.49A10.24 10.24 0 0 0 22 12.23C22 6.58 17.52 2 12 2Z"/></svg>',
  bilibili: uiIcon('bilibili', 15) || '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 3 3 3M16 3l-3 3"/><rect x="3" y="6" width="18" height="14" rx="3"/><path d="M8 12v2M16 12v2M9 17h6"/></svg>',
  globe: uiIcon('globe', 15) || '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14.5 14.5 0 0 0 0 18 14.5 14.5 0 0 0 0-18"/></svg>',
  doc: uiIcon('doc', 15) || '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 13h4M10 17h4"/></svg>',
};
export function iconPencil(s: number) { return wrapSvg(I.pencil, s); }
export function iconNote(s: number) { return wrapSvg(I.note, s); }
export function iconPdf() { return I.pdf; }
export function iconXml() { return I.xml; }
export function iconImage() { return I.image; }
export function iconInspect() { return I.inspect; }
export function iconCheck(s: number) { return wrapSvg(I.check, s); }
export function wrapSvg(svg: string, s: number) {
  if (/width="[^"]*"/.test(svg)) {
    return svg.replace(/width="[^"]*"/, `width="${s}"`).replace(/height="[^"]*"/, `height="${s}"`);
  }
  return svg.replace('<svg ', `<svg width="${s}" height="${s}" `);
}
