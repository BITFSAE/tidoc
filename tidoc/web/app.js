/* tidoc 前端主逻辑 — 整理 / 筛选 / 便捷操作。 */

const State = {
  profiles: [],
  profilesLoaded: false,
  profileById: {},
  currentProfileId: null,
  activeTitle: '',
  titleOptions: [],
  titleProfiles: [],
  quickView: 'all',
  checkCategory: '',         // 「识别提醒」视图里选中的提醒类别，'' 为全部，'reviewed' 为已核对
  checkCategoryCounts: null, // 「识别提醒」视图各类别的条目数，其他视图为 null
  entries: [],
  selected: new Set(),
  lastSelectedId: null,
  focusedEntryId: null,
  density: 'comfortable',
  themeMode: document.documentElement.dataset.themeMode || 'system',
  hasRailway: false,
  hasGeneral: true,
  viewTypesKnown: false,
  viewHasRailway: false,
  viewHasGeneral: false,
  scopeOptions: null,
  railwayOptions: null,
  groupBy: 'none',       // 'none' | 'profile' | 'title' | 'tag' | 'passenger' | 'corridor' —— 列表分组浏览
  groupByExplicit: false, // 用户是否自己选过分组；未选过时多个报账人默认按报账人分组
  sortDir: 'desc',       // 'asc' | 'desc' —— 换排序字段时回到该字段的常用方向
  tagFilter: '',         // 工具栏筛选：按标签
  notesFilter: '',       // 高级筛选：'' | 'yes' | 'no'（有 / 无记账备注）
  paymentCountFilter: '', // 高级筛选：'' | 'none' | 'multiple'（没有 / 多张付款截图）
  batchFilter: '',       // 当前聚焦的批次 id；'unbatched' 未进批次；'archived' 已归档
  batches: [],           // 批次列表缓存
  unbatchedCount: 0,     // 未进任何批次的条目数
  currentBatch: null,    // 当前批次详情（含批次级催办备注）
  hubScopeBatchId: '',   // 当前已计算共享审核计数的批次 id
  hubScopeEntries: null, // 当前批次回落到共享审核筛选前的范围条目（用于跟随筛选范围统计数量）
  allTags: [],           // 全库用过的标签
  multiClaimantMode: false,
  paymentAiEnabled: false,   // 添加付款截图时自动识别
  paymentAiAvailable: false, // Key 已保存，可在「云识别」里手动识别
  defaultPaidToInvoice: true,
  defaultEntryTitle: '',
  materialRequirements: {},
  verificationWatchDirectory: '',
  verificationTrashSource: false,
  verificationAutoCaptcha: true,     // 设置里的「用 AI 自动填写验证码」总开关
  verificationAutoSupported: false,  // 当前系统支持自动保存查验单
  activeDetailEntryId: null,
  activeDetailModal: null,
  updateStatus: null,
  coreUpdateRuntime: null,
  showCreatedAt: false,
  qrTipDismissed: false, // 「可以拖入取票二维码」的说明是否已被关掉
  invoiceRecognitionNotice: null,
  ocrStatus: null,      // 阿里云 OCR：组件安装 + 密钥配置状态（本地检查，不联网）
  archivedSearchMatches: null, // 搜索非归档范围时，已归档中的匹配统计
};

// 只索引当前列表的节点；重绘时清空，单卡刷新时替换。
const entryCardNodes = new Map();
const entryCardOrder = [];
const entryCardPositions = new Map();
const entrySelectionGroups = new Map();
const collapsedEntryGroups = new Set();
let focusedEntryCard = null;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
};
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const uiIcon = (name, size = 14, cls = '') => (typeof window !== 'undefined' && window.TidocIcons?.icon(name, size, cls)) || '';
const CLOSE_ICON = uiIcon('close', 14) || '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>';

function toast(msg, kind, duration = 2600) {
  const t = el('div', 'toast' + (kind ? ' ' + kind : ''), esc(msg));
  t.setAttribute('role', kind === 'err' ? 'alert' : 'status');
  t.setAttribute('aria-atomic', 'true');
  $('#toastRoot').appendChild(t);
  requestAnimationFrame(() => { if (t.isConnected) t.dataset.state = 'open'; });
  let remaining = duration;
  let startedAt = Date.now();
  let timer = 0;
  const dismiss = () => {
    if (!t.isConnected || t.classList.contains('is-leaving')) return;
    t.classList.add('is-leaving');
    setTimeout(() => t.remove(), 200);
  };
  const schedule = (ms) => {
    clearTimeout(timer);
    startedAt = Date.now();
    timer = setTimeout(dismiss, Math.max(200, ms));
  };
  t.addEventListener('pointerenter', () => {
    clearTimeout(timer);
    remaining = Math.max(400, remaining - (Date.now() - startedAt));
  });
  t.addEventListener('pointerleave', () => schedule(remaining));
  schedule(remaining);
}

function taskProgress(message) {
  const node = el('div', 'toast working', `
    <span class="task-spinner" aria-hidden="true"></span>
    <span data-task-progress>${esc(message)}</span>`);
  node.setAttribute('role', 'status');
  node.setAttribute('aria-atomic', 'true');
  $('#toastRoot').appendChild(node);
  requestAnimationFrame(() => { if (node.isConnected) node.dataset.state = 'open'; });
  let closed = false;
  return {
    update(next) {
      if (closed) return;
      const text = node.querySelector('[data-task-progress]');
      if (text) text.textContent = next;
    },
    fraction(done, total) {
      let meter = node.querySelector('progress');
      if (!meter) { node.classList.add('has-meter'); meter = el('progress', 'task-meter'); meter.setAttribute('aria-label', '识别进度'); node.appendChild(meter); }
      meter.max = Math.max(1, total); meter.value = done;
    },
    // 可取消的任务：在提示条右侧放一个「取消」；传 null 撤掉。取消只表示不再等待结果。
    cancelable(onCancel) {
      if (closed) return;
      node.querySelector('[data-task-cancel]')?.remove();
      if (typeof onCancel !== 'function') return;
      const button = el('button', 'toast-action', '取消');
      button.type = 'button';
      button.dataset.taskCancel = '';
      button.title = '取消后软件不再等待结果；已发出的请求会在后台结束，取回的文件会被丢弃。';
      button.onclick = () => {
        button.disabled = true;
        button.textContent = '正在取消…';
        onCancel();
      };
      node.appendChild(button);
    },
    close() {
      if (closed) return;
      closed = true;
      node.remove();
    },
  };
}

const TITLE_CLASS = {};
const TITLE_SHORT = {};

function configuredTitleNames() {
  // 设置里维护的报账抬头（多学校可用）；为空时列表只显示条目里出现过的抬头。
  return State.titleProfiles.map((p) => p.name).filter(Boolean);
}
const BILIBILI_GUIDE_URL = 'https://www.bilibili.com/video/BV1XN3q69EPi/';
const DOC_GUIDE_URL = 'https://www.bitfsae.com/news/tidoc-guide';
const DOCS_SITE_URL = 'https://tidoc.bitfsae.com';
// 快捷键提示里的修饰键按平台显示：macOS 用 ⌘，其余用 Ctrl。
const MOD_KEY = /Mac/i.test(globalThis.navigator?.platform || globalThis.navigator?.userAgent || '') ? '⌘' : 'Ctrl+';
const CHECK_LABEL = { pass: '校验通过', warning: '识别提醒', blocked: '严重问题' };
// 识别提醒的类别，顺序与 tidoc/engine/check_lines.py 的 CATEGORIES 一致。
const CHECK_CATEGORIES = [
  ['amount', '发票金额'], ['invoice', '发票信息'], ['title', '抬头税号'],
  ['payment', '付款截图'], ['inspection', '查验单'], ['other', '其他'],
];
const CHECK_CATEGORY_LABEL = Object.fromEntries(CHECK_CATEGORIES);
const USAGE_GUIDE_SEEN_KEY = 'tidoc.usageGuide.seen.v2';
const MULTI_CLAIMANT_KEY = 'tidoc.multiClaimantMode';
const DEFAULT_ENTRY_TITLE_KEY = 'tidoc.defaultEntryTitle';
const THEME_KEY = 'tidoc.themeMode';
const VERIFICATION_WATCH_DIR_KEY = 'tidoc.invoiceVerification.watchDirectory';
const AUTO_UPDATE_KEY = 'tidoc.update.autoCheck';
// 带 -beta.1 之类后缀的是测试版（预发布）。
const isPrerelease = (version) => String(version || '').replace(/^v/, '').split('+')[0].includes('-');
const SHOW_CREATED_AT_KEY = 'tidoc.cards.showCreatedAt';
// 视图状态（上次查看的批次、分组与排序）保存到 SQLite 通用偏好，localStorage 只作兜底。
const VIEW_BATCH_FILTER_KEY = 'tidoc.view.batchFilter';
const VIEW_GROUP_BY_KEY = 'tidoc.view.groupBy';
const VIEW_GROUP_BY_EXPLICIT_KEY = 'tidoc.view.groupByExplicit';
const VIEW_SORT_KEY = 'tidoc.view.sort';
const VIEW_SORT_DIR_KEY = 'tidoc.view.sortDir';
const VIEW_GROUP_BY_MODES = ['none', 'profile', 'title', 'tag', 'passenger', 'corridor'];
const VIEW_SORT_FIELDS = ['updated', 'created', 'date', 'amount', 'seller', 'travel_date'];
const PendingLaunchFiles = [];
let launchFileCheckRunning = false;
let launchFileCheckAgain = false;


const systemThemeMedia = window.matchMedia('(prefers-color-scheme: dark)');

function normalizeThemeMode(value) {
  return value === 'light' || value === 'dark' || value === 'system' ? value : 'system';
}

function applyTheme(mode, { persist = false } = {}) {
  const nextMode = normalizeThemeMode(mode);
  const resolved = nextMode === 'dark' || (nextMode === 'system' && systemThemeMedia.matches)
    ? 'dark'
    : 'light';
  State.themeMode = nextMode;
  document.documentElement.dataset.themeMode = nextMode;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
  syncThemeToggle();
  if (persist) {
    try { localStorage.setItem(THEME_KEY, nextMode); } catch (e) {}
  }
}

async function animateThemeChange(mode, trigger, options = {}) {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduceMotion || !document.body) {
    applyTheme(mode, options);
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
      const transition = document.startViewTransition(() => applyTheme(mode, options));
      await transition.updateCallbackDone;
      return;
    } catch (e) {}
  }

  root.classList.add('theme-transition');
  document.body.offsetWidth;
  applyTheme(mode, options);
  window.setTimeout(() => root.classList.remove('theme-transition'), 280);
}

function syncThemeToggle() {
  const button = $('#themeToggle');
  if (!button) return;
  const dark = document.documentElement.dataset.theme === 'dark';
  const label = dark ? '切换到浅色模式' : '切换到深色模式';
  button.title = label;
  button.setAttribute('aria-label', label);
}

async function toggleTheme() {
  const button = $('#themeToggle');
  const previousMode = State.themeMode;
  const nextMode = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  button.disabled = true;
  await animateThemeChange(nextMode, button, { persist: true });
  try {
    await Api.setAppPreference(THEME_KEY, nextMode);
  } catch (e) {
    applyTheme(previousMode, { persist: true });
    toast(e.message, 'err');
  } finally {
    button.disabled = false;
  }
}

function handleSystemThemeChange() {
  if (State.themeMode === 'system') applyTheme('system');
}

if (systemThemeMedia.addEventListener) systemThemeMedia.addEventListener('change', handleSystemThemeChange);
else if (systemThemeMedia.addListener) systemThemeMedia.addListener(handleSystemThemeChange);
const FIELD_LABEL = {
  paid_amount: '实付金额', actual_item_name: '实际物资名称', notes: '备注',
  invoice_no: '发票号码', total: '价税合计', buyer_name: '购买方抬头',
  buyer_tax_id: '购买方税号', title: '抬头', seller_tax_id: '销售方税号',
};
// 修改记录里自动写入的字段带来源前缀，例如「[阿里云OCR]total」，显示成「价税合计 · 采用阿里云 OCR」。
const HISTORY_SOURCE_LABEL = {
  '阿里云OCR': '采用阿里云 OCR', '本地重新识别': '本机重新识别', '人工修正': '人工修正', '付款截图识别': '付款截图识别填写', '识别结果': '采用识别结果',
};
function historyFieldLabel(field) {
  const match = /^\[(.+?)\](.+)$/.exec(String(field || ''));
  const name = match ? match[2] : field;
  const label = FIELD_LABEL[name] || OCR_FIELD_LABEL[name] || name;
  return match ? `${label} · ${HISTORY_SOURCE_LABEL[match[1]] || match[1]}` : label;
}
function historyValue(field, value) {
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
const OCR_FIELD_LABEL = {
  invoice_no: '发票号码', invoice_date: '发票日期', seller: '销售方',
  total: '价税合计', buyer_name: '购买方抬头', buyer_tax_id: '购买方税号',
  items: '物品明细',
};
const OCR_CONSOLE_URL = 'https://ocr.console.aliyun.com/overview';

function fmtMoney(v) {
  if (v == null || v === '') return '—';
  const n = Number(v);
  return isNaN(n) ? v : '¥' + n.toFixed(2);
}

function fmtQuantity(v) {
  if (v == null || v === '') return '—';
  const text = String(v).trim();
  if (!/^-?\d+(\.\d+)?$/.test(text)) return text;
  // 只对带小数点的数值去尾零，整数（10、100…）原样展示
  if (!text.includes('.')) return text;
  return text.replace(/0+$/, '').replace(/\.$/, '') || '0';
}
function baseName(p) { return String(p).split(/[/\\]/).pop(); }
function dirName(p) {
  const s = String(p || '');
  const idx = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return idx > 0 ? s.slice(0, idx) : s;
}
function fmtBytes(value) {
  const size = Number(value || 0);
  if (!size) return '';
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / 1024 / 1024).toFixed(size >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
}
function fmtCheckTime(value) {
  if (!value) return '';
  const date = new Date(Number(value) * 1000);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function dateShort(s) {
  if (!s) return '无日期';
  return s.length > 10 ? s.slice(0, 10) : s;
}
function fmtCreatedMinute(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 16).replace('T', ' ');
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function filenameTimestamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}-${pad(date.getMinutes())}`;
}

function exportDefaultName(ids) {
  const selected = new Set(ids);
  const entries = State.entries.filter(entry => selected.has(entry.id));
  const batchIds = new Set(entries.map(entry => entry.batch_id || entry.batches?.[0]?.id));
  if (entries.length === selected.size && batchIds.size === 1 && !batchIds.has(undefined) && !batchIds.has(null)) {
    const batch = State.batches.find(batch => batch.id === [...batchIds][0]);
    if (batch?.name) return batch.name;
  }
  return '报账导出-' + filenameTimestamp();
}

// inline SVG icons (优先复用 TidocIcons 统一图标集，独立单测沙箱下保留兜底)
const I = {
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
function iconPencil(s) { return wrapSvg(I.pencil, s); }
function iconNote(s) { return wrapSvg(I.note, s); }
function iconPdf() { return I.pdf; }
function iconXml() { return I.xml; }
function iconImage() { return I.image; }
function iconInspect() { return I.inspect; }
function iconCheck(s) { return wrapSvg(I.check, s); }
function wrapSvg(svg, s) {
  if (/width="[^"]*"/.test(svg)) {
    return svg.replace(/width="[^"]*"/, `width="${s}"`).replace(/height="[^"]*"/, `height="${s}"`);
  }
  return svg.replace('<svg ', `<svg width="${s}" height="${s}" `);
}

// ------------------------------------------------------------------ 初始化
// 浮动滚动条（macOS 默认的「根据鼠标或触控板」）不占布局位置；接了鼠标或设为「始终」时、以及 Windows 上是占位的经典滚动条。
// 启动时探测一次。报账人统计条和批次栏放不下、需要横向滚动时标上 .is-scrollable：浮动滚动条下在下方给滚动条留位置；
// 经典滚动条下把统计条滚动条的实际高度写进 --hscroll-h，用负外边距抵掉，免得滚动条把文字顶高、和「选择条目」对不齐。
function detectOverlayScrollbars() {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;top:-200px;width:100px;height:100px;overflow:scroll;scrollbar-width:thin;visibility:hidden';
  document.body.appendChild(probe);
  document.documentElement.dataset.scrollbars = probe.offsetHeight === probe.clientHeight ? 'overlay' : 'classic';
  probe.remove();
  if (typeof ResizeObserver !== 'function') return;
  // 下一帧再改样式：在回调里直接改尺寸会触发 ResizeObserver 循环提示，被全局错误处理当成 JS 错误。
  // 观察 border-box：经典滚动条出现时只增高边框盒，内容盒尺寸不变。
  const observer = new ResizeObserver(() => requestAnimationFrame(syncHorizontalScrollers));
  observer.observe($('#stats'), { box: 'border-box' });
  observer.observe($('#batchFolders'));
}

function syncHorizontalScrollers() {
  [$('#stats'), $('#batchFolders .batch-folder-track')].forEach((node) => {
    if (!node) return;
    const scrollable = node.scrollWidth > node.clientWidth;
    if (node.classList.contains('is-scrollable') !== scrollable) node.classList.toggle('is-scrollable', scrollable);
  });
  const stats = $('#stats');
  if (stats && document.documentElement.dataset.scrollbars === 'classic') {
    const bar = stats.classList.contains('is-scrollable') ? stats.offsetHeight - stats.clientHeight : 0;
    stats.style.setProperty('--hscroll-h', `${bar}px`);
  }
}

async function init() {
  detectOverlayScrollbars();
  setupFastTooltips();
  applyPreferences();
  bindEvents();
  enhanceNativeSelects();
  let startupUpdate = null;
  try { startupUpdate = await Api.startupUpdateState(); } catch (e) {}
  refreshOcrStatus();
  HubUI.refreshState();
  await AdapterUI.setup();
  await AdapterUI.initializeViewPreference();
  await loadWorkflowPreferences();
  await loadViewPreferences();
  await loadProfiles();
  // 先取批次列表，校验上次查看的批次是否还在，再按恢复后的筛选拉条目。
  preloadedBatchListing = await loadBatches();
  if (preloadedBatchListing) validateRestoredBatchFilter();
  await refreshEntries();
  await refreshTagOptions();
  showSearchHintIfEmpty();
  await handleSecondaryLaunch();
  try { await Api.markFrontendReady(); } catch (e) {}
  if (startupUpdate?.upgraded) {
    showCompletedUpdateWhenFree(startupUpdate);
  } else {
    await maybeShowFirstUseGuide();
  }
  setTimeout(() => { maybeAutoCheckUpdates(); }, 250);
}

async function handleSecondaryLaunch() {
  if (launchFileCheckRunning) {
    launchFileCheckAgain = true;
    return;
  }
  launchFileCheckRunning = true;
  try {
    let launch = await Api.takeLaunchFile();
    while (launch?.path) {
      if (!PendingLaunchFiles.includes(launch.path)) PendingLaunchFiles.push(launch.path);
      launch = await Api.takeLaunchFile();
    }
    if (!PendingLaunchFiles.length) return;
    const activeBatch = window.ActiveBindleBatch;
    if (activeBatch && $('#modalRoot').lastChild === activeBatch.mask) {
      if (activeBatch.isBusy()) {
        toast(`已收到 ${PendingLaunchFiles.length} 个绑定包，请等待当前导入结束后再处理`, 'ok');
        return;
      }
      activeBatch.addPaths(PendingLaunchFiles.splice(0));
      return;
    }
    if ($('#modalRoot').lastChild) {
      toast(PendingLaunchFiles.length > 1
        ? `已收到 ${PendingLaunchFiles.length} 个绑定包，关闭当前弹窗后将打开批量导入`
        : '已收到绑定包，关闭当前弹窗后将打开导入预览', 'ok');
      return;
    }
    if (PendingLaunchFiles.length > 1) {
      if (!State.currentProfileId) {
        PendingLaunchFiles.splice(0);
        toast('请先创建报账人，再导入绑定包', 'err');
        return;
      }
      openBindleBatch(PendingLaunchFiles.splice(0));
      return;
    }
    const path = PendingLaunchFiles.shift();
    await importBindleFlow(path);
  } catch (e) {
    toast(e.message, 'err');
  } finally {
    launchFileCheckRunning = false;
    if (launchFileCheckAgain) {
      launchFileCheckAgain = false;
      setTimeout(() => handleSecondaryLaunch(), 0);
    }
  }
}

// 单实例监听线程在第二次启动时调用；路径先入后端队列，界面空闲后再打开预览。
window.handleSecondaryLaunch = handleSecondaryLaunch;

function refreshOcrStatus() {
  return Api.ocrComponentStatus()
    .then((status) => { State.ocrStatus = status; applyOcrUiVisibility(); updateOcrSuggestBar(); })
    .catch(() => { State.ocrStatus = null; applyOcrUiVisibility(); updateOcrSuggestBar(); });
}

function invoiceCloudOcrVisible() {
  return !!State.ocrStatus?.available && AdapterUI.settings()['assist.cloud_ocr_visible'] !== false;
}

// 「云识别」同时承载发票 OCR 和付款截图 AI；两者都不可用时不显示入口。
function cloudRecognitionVisible() {
  return invoiceCloudOcrVisible() || State.paymentAiAvailable;
}

// 批量查验依赖 AI 识别验证码：总开关打开、当前系统支持自动保存、已保存 Key 才显示入口。
function verificationAutoVisible() {
  return State.verificationAutoCaptcha && State.verificationAutoSupported && State.paymentAiAvailable;
}

function applyOcrUiVisibility() {
  const invoiceEnabled = invoiceCloudOcrVisible();
  const cloudEnabled = cloudRecognitionVisible();
  document.querySelectorAll('[data-ocr-ui]').forEach((el) => {
    el.classList.toggle('hidden', !(el.dataset.view ? invoiceEnabled : cloudEnabled));
  });
  const autoVisible = verificationAutoVisible();
  document.querySelectorAll('[data-verification-auto-ui]').forEach((el) => {
    el.classList.toggle('hidden', !autoVisible);
  });
}

function ocrReady() {
  return !!(State.ocrStatus?.available && State.ocrStatus?.credentials_configured);
}

// 原生 select 的弹出列表由系统绘制、样式不可控，这里换成应用自绘的下拉
// （组件见 select.js）。行内 chip、表单行、弹窗和网格单元格里的下拉都会接管，
// display:none 藏起来的保持原生。
function enhanceNativeSelects(root) {
  return window.TidocSelect?.enhanceSelects(root) || [];
}

function setupFastTooltips() {
  const tooltip = el('div', 'fast-tooltip');
  tooltip.setAttribute('role', 'tooltip');
  document.body.appendChild(tooltip);

  const prepare = (root) => {
    const nodes = [];
    if (root.nodeType === Node.ELEMENT_NODE && root.hasAttribute('title')) nodes.push(root);
    if (root.querySelectorAll) nodes.push(...root.querySelectorAll('[title]'));
    nodes.forEach((node) => {
      const value = node.getAttribute('title');
      if (!value) return;
      node.dataset.tooltip = value;
      node.removeAttribute('title');
      if (!node.getAttribute('aria-label') && !node.textContent.trim()) node.setAttribute('aria-label', value);
    });
  };
  // 下拉列表或右键菜单展开时，只显示菜单内的提示；触发器和周围控件的提示会叠在菜单上。
  const coveredByMenu = (target) => !!document.querySelector('.select-menu:not([hidden]), .entry-context-menu')
    && !target.closest('.select-menu, .entry-context-menu');
  prepare(document.body);
  new MutationObserver((records) => {
    records.forEach((record) => {
      if (record.type === 'attributes') prepare(record.target);
      else record.addedNodes.forEach(prepare);
    });
    if (active && (!active.isConnected || coveredByMenu(active))) hide();
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['title'] });

  let active = null;
  let pendingTarget = null;
  let showTimer = null;
  let hoverBlockedUntil = 0;
  const cancelPending = () => {
    if (showTimer !== null) clearTimeout(showTimer);
    showTimer = null;
    pendingTarget = null;
  };
  const hide = () => {
    cancelPending();
    if (!active) return;
    active = null;
    tooltip.removeAttribute('data-instant');
    tooltip.classList.remove('visible');
  };
  const show = (target, { instant = false } = {}) => {
    cancelPending();
    if (target && target === active) return;
    if (target && coveredByMenu(target)) {
      hide();
      return;
    }
    const overflowText = target?.dataset.tooltipOverflow;
    if (overflowText && target.scrollWidth <= target.clientWidth && target.scrollHeight <= target.clientHeight) {
      hide();
      return;
    }
    const text = target?.dataset.tooltip || overflowText;
    if (!text) {
      hide();
      return;
    }
    active = target;
    tooltip.textContent = text;
    if (instant) tooltip.setAttribute('data-instant', '');
    else tooltip.removeAttribute('data-instant');
    tooltip.classList.add('visible');
    const menu = target.closest('.select-menu');
    if (menu) {
      const rect = target.getBoundingClientRect();
      const tip = tooltip.getBoundingClientRect();
      // 下拉列表里的提示放在列表右侧（放不下就放左侧），垂直对齐到选项，不盖住相邻选项。
      const box = menu.getBoundingClientRect();
      let left = Math.max(8, Math.min(rect.left + rect.width / 2 - tip.width / 2, window.innerWidth - tip.width - 8));
      const right = box.right + 8;
      let side = 'right';
      if (right + tip.width <= window.innerWidth - 8) left = right;
      else if (box.left - tip.width - 8 >= 8) { left = box.left - tip.width - 8; side = 'left'; }
      const top = Math.max(8, Math.min(rect.top + rect.height / 2 - tip.height / 2, window.innerHeight - tip.height - 8));
      tooltip.style.left = `${Math.round(left)}px`;
      tooltip.style.top = `${Math.round(top)}px`;
      tooltip.style.setProperty('--transform-origin', side === 'right' ? '0% 50%' : '100% 50%');
    } else if (window.TidocUI?.positionFloating) {
      window.TidocUI.positionFloating(tooltip, target, { placement: 'bottom', offset: 7, padding: 8 });
    } else {
      const rect = target.getBoundingClientRect();
      const tip = tooltip.getBoundingClientRect();
      const left = Math.max(8, Math.min(rect.left + rect.width / 2 - tip.width / 2, window.innerWidth - tip.width - 8));
      const below = rect.bottom + 7;
      const top = below + tip.height <= window.innerHeight - 8 ? below : Math.max(8, rect.top - tip.height - 7);
      tooltip.style.left = `${Math.round(left)}px`;
      tooltip.style.top = `${Math.round(top)}px`;
    }
  };
  const tooltipTarget = (node) => node?.closest?.('[data-tooltip], [data-tooltip-overflow]');
  const hover = (target) => {
    if (!target || performance.now() < hoverBlockedUntil) { hide(); return; }
    if (target === active || target === pendingTarget) return;
    // 整张卡片的抬头提示只在明确停留后出现，扫读列表时不跟着鼠标逐张弹出；
    // 按钮、徽标等小目标之间切换即时响应，跳过延迟与入场动画。
    const isCard = target.classList.contains('entry-card');
    if (active && !isCard) { show(target, { instant: true }); return; }
    if (active) hide();
    cancelPending();
    pendingTarget = target;
    // 停留后再读取尺寸；快速扫过卡片或滚动时不测量提示。
    showTimer = setTimeout(() => {
      showTimer = null;
      pendingTarget = null;
      if (target.isConnected && performance.now() >= hoverBlockedUntil) show(target);
    }, isCard ? 600 : 160);
  };
  document.addEventListener('pointerover', (ev) => {
    if (ev.pointerType === 'touch') return;
    hover(tooltipTarget(ev.target));
  });
  document.addEventListener('pointerout', (ev) => {
    const next = tooltipTarget(ev.relatedTarget);
    if (next !== active || pendingTarget) hover(next);
  });
  document.addEventListener('focusin', (ev) => {
    const target = tooltipTarget(ev.target);
    // 鼠标点击卡片后不重新弹出刚收起的提示；键盘聚焦仍显示抬头。
    if (target?.classList.contains('entry-card') && !ev.target.matches(':focus-visible')) hide();
    else show(target);
  });
  document.addEventListener('focusout', hide);
  // 按下鼠标或按键即收起提示（点开下拉、点按钮后提示不该继续挂在原地）。
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('keydown', hide, true);
  document.addEventListener('scroll', () => {
    hoverBlockedUntil = performance.now() + 160;
    hide();
  }, { capture: true, passive: true });
  window.addEventListener('blur', hide);
}

let autoUpdateCheckTimer = null;

function scheduleAutoUpdateCheck(status) {
  if (autoUpdateCheckTimer) clearTimeout(autoUpdateCheckTimer);
  autoUpdateCheckTimer = null;
  if (status?.reason === 'disabled') return;
  const now = Math.floor(Date.now() / 1000);
  const next = Number(status?.next_check_at || 0);
  const delay = next
    ? Math.max(60 * 1000, (next - now) * 1000)
    : 60 * 60 * 1000;
  autoUpdateCheckTimer = setTimeout(() => { maybeAutoCheckUpdates(); }, delay);
}

async function maybeAutoCheckUpdates(showCurrent = false) {
  try {
    const status = await Api.autoCheckUpdates();
    if (status.reason === 'disabled') {
      setUpdateNotice(null);
      scheduleAutoUpdateCheck(status);
      return;
    }
    setUpdateNotice(status);
    scheduleAutoUpdateCheck(status);
    if (status.reason === 'error') {
      if (showCurrent) toast(status.error || '暂时无法检查更新', 'err');
      return;
    }
    const available = (status.updates || []).filter((item) => item.available);
    if ((status.checked || showCurrent) && available.length && showCurrent) {
      toast(available.some((item) => item.component === 'core') ? '发现新版本' : '发现可用组件更新', 'ok');
    } else if (status.checked && showCurrent) {
      toast('已是最新版本', 'ok');
    }
  } catch (e) {
    if (showCurrent) toast(e.message, 'err');
    if (autoUpdateCheckTimer) clearTimeout(autoUpdateCheckTimer);
    autoUpdateCheckTimer = setTimeout(() => { maybeAutoCheckUpdates(); }, 10 * 60 * 1000);
  }
}

function showCompletedUpdateWhenFree(data) {
  const show = () => {
    if ($('#modalRoot').lastChild) {
      setTimeout(show, 600);
      return;
    }
    openReleaseHighlights('completed', data, () => {
      if (data?.scheme_recovery?.should_prompt) {
        setTimeout(() => AdapterUI.maybePromptBitfsaeRecovery(data.scheme_recovery), 0);
      }
    });
  };
  show();
}

// 更新弹窗只列前几条，其余在文档站的更新日志里；正式版直接定位到该版本，测试版没有对应条目，打开日志首页。
const RELEASE_NOTES_SHOWN = 6;
function changelogUrl(version) {
  const clean = String(version || '').replace(/^v/, '');
  return `${DOCS_SITE_URL}/update/changelog.html${clean && !isPrerelease(clean) ? `#v${clean}` : ''}`;
}

function openReleaseHighlights(mode, data, onClosed = null) {
  const available = mode === 'available';
  const version = available ? data.latest_version : data.current_version;
  const rawNotes = data.notes || [];
  const notes = Array.isArray(rawNotes) ? rawNotes : [rawNotes];
  const hiddenNotes = Math.max(0, notes.length - RELEASE_NOTES_SHOWN);
  let closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    if (data.seen_key) Api.setAppPreference(data.seen_key, '1').catch(() => {});
    if (typeof onClosed === 'function') onClosed();
  };
  const body = el('div', 'release-highlights');
  const previousVersion = available ? data.current_version : data.previous_version;
  const versionLine = previousVersion
    ? `<span>v${esc(previousVersion)}</span><i aria-hidden="true">→</i><strong>v${esc(version || '')}</strong>`
    : `<strong>v${esc(version || '')}</strong>`;
  body.innerHTML = `
    <div class="release-version-line">
      <span class="release-version-label">${available ? '可更新版本' : '已更新版本'}</span>
      <div>${versionLine}</div>
    </div>
    <div class="release-change-list">
      <b>本次更新</b>
      ${notes.length
        ? `<ul>${notes.slice(0, RELEASE_NOTES_SHOWN).map((note) => `<li>${esc(note)}</li>`).join('')}</ul>`
        : '<p>此版本没有附加更新说明。</p>'}
      <button type="button" class="link-btn release-changelog-link" title="在浏览器打开文档站的更新日志">${hiddenNotes ? `还有 ${hiddenNotes} 项更改，查看完整更新日志` : '查看完整更新日志'}</button>
    </div>
    <details class="release-guide">
      <summary><span><b>使用指南</b><small>从导入发票到整理、打印的完整流程</small></span><em>6 步</em></summary>
      <div class="guide-steps">${usageGuideStepsMarkup()}</div>
    </details>`;
  body.querySelector('.release-changelog-link').onclick = () => Api.openExternalUrl(changelogUrl(version)).catch((e) => toast(e.message, 'err'));
  let m;
  const close = () => { m.close(); };
  const footer = available
    ? [
        mkBtn('稍后', 'ghost', close),
        mkBtn('前往更新', 'primary', () => { m.close(); openUpdateDialog(); }),
      ]
    : [mkBtn('继续使用', 'primary', close)];
  m = modal({
    title: available ? '发现新版本' : '更新完成',
    body, wide: true,
    footer,
    onClose: finish,
  });
}

function setUpdateNotice(status) {
  State.updateStatus = status;
  const available = (status?.updates || []).filter((item) => item.available);
  const core = available.find((item) => item.component === 'core');
  const componentUpdates = available.filter((item) => item.component !== 'core');
  const btn = $('#settingsBtn');
  if (btn) {
    btn.classList.toggle('has-update', componentUpdates.length > 0);
    btn.title = componentUpdates.length ? `设置 · ${componentUpdates.length} 项组件更新` : '设置';
  }
  renderCoreUpdateAction(core);
  refreshCoreUpdateRuntime(core).catch(() => {});
}

let coreUpdatePollTimer = null;

function coreUpdateStage(runtime = {}) {
  if (runtime.stage === 'verify') return { short: '校验', label: '正在校验更新包完整性' };
  if (runtime.stage === 'extract') return { short: '准备', label: '正在准备更新文件' };
  if (runtime.stage === 'install') return { short: '更新', label: '正在退出并更新' };
  if (!(Number(runtime.downloaded_bytes) > 0)) return { short: '连接', label: '正在连接下载服务器' };
  if (!(Number(runtime.total_bytes) > 0)) return { short: '下载', label: '正在下载更新' };
  return { short: `${Math.round((Number(runtime.progress) || 0) * 100)}%`, label: '正在下载更新' };
}

function coreUpdateDownloadDetail(runtime = {}) {
  const bits = [];
  const done = Number(runtime.downloaded_bytes) || 0;
  const total = Number(runtime.total_bytes) || 0;
  const speed = Number(runtime.speed_bps) || 0;
  if (total) bits.push(`${done ? fmtBytes(done) : '0 KB'} / ${fmtBytes(total)}`);
  else if (done) bits.push(`已下载 ${fmtBytes(done)}`);
  if (speed) bits.push(`${fmtBytes(speed)}/秒`);
  if (runtime.download_mode === 'segmented') bits.push('加速下载');
  return bits.join(' · ');
}

function coreUpdateProgressMarkup(runtime = {}) {
  const stage = coreUpdateStage(runtime);
  const downloading = (runtime.stage || 'download') === 'download' || runtime.stage === 'starting';
  const detail = downloading ? coreUpdateDownloadDetail(runtime) : '';
  if (downloading && Number(runtime.downloaded_bytes) > 0 && Number(runtime.total_bytes) > 0) {
    const pct = Math.round((Number(runtime.progress) || 0) * 100);
    return `<div class="update-operation-status" aria-busy="true">
      <div class="update-progress determinate" role="progressbar" aria-label="下载更新" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></div>
      <div class="hint">${esc(stage.label)} · ${pct}%${detail ? ` · ${esc(detail)}` : ''}</div>
    </div>`;
  }
  return `<div class="update-operation-status" aria-busy="true">
    <div class="update-progress" role="progressbar" aria-label="${esc(stage.label)}"><span></span></div>
    <div class="hint">${esc(stage.label)}…${detail ? ` · ${esc(detail)}` : ''}</div>
  </div>`;
}

function renderCoreUpdateDialogRuntime() {
  const row = $('#modalRoot [data-core-update]');
  if (!row) return;
  const runtime = State.coreUpdateRuntime || {};
  const state = runtime.state;
  const core = (State.updateStatus?.updates || []).find((item) => item.component === 'core' && item.available);
  if (!core) return;
  const active = ['downloading', 'ready', 'failed', 'installing'].includes(state);
  if (!active && !(core.asset?.auto_update && runtime.install_supported)) return;
  const stage = coreUpdateStage(runtime);
  const busy = state === 'downloading' || state === 'installing';
  const label = state === 'ready' ? '已下载' : state === 'failed' ? '下载失败' : busy ? stage.short : '可更新';
  row.querySelector('[data-core-update-state]').innerHTML = `<span class="update-badge ${state === 'ready' ? 'pending' : 'available'}">${esc(label)}</span>`;
  const action = row.querySelector('.update-component-action');
  const text = state === 'ready' ? '重启更新' : state === 'failed' ? '重试下载' : busy ? stage.label.replace(/^正在/, '') : '下载更新';
  action.innerHTML = `<button class="btn small" ${busy ? 'disabled' : state === 'ready' ? 'data-restart-core' : 'data-download-core'}>${esc(text)}</button>`;
  if (!busy) action.querySelector('button').onclick = handleTopbarUpdateAction;
  row.querySelector('[data-core-update-progress]').innerHTML = busy
    ? coreUpdateProgressMarkup(runtime)
    : state === 'failed' ? `<div class="hint warn">${esc(runtime.error || '更新下载失败')}</div>` : '';
}

function renderCoreUpdateAction(core = null) {
  renderCoreUpdateDialogRuntime();
  const btn = $('#updateActionBtn');
  if (!btn) return;
  const runtime = State.coreUpdateRuntime || {};
  const state = runtime.state || '';
  const candidate = core || (State.updateStatus?.updates || []).find(
    (item) => item.component === 'core' && item.available
  );
  const visible = !!candidate || ['downloading', 'ready', 'failed', 'installing'].includes(state);
  btn.classList.toggle('hidden', !visible);
  btn.classList.toggle('downloading', state === 'downloading');
  btn.classList.toggle('ready', state === 'ready');
  btn.classList.toggle('failed', state === 'failed');
  btn.classList.toggle('installing', state === 'installing');
  const pct = btn.querySelector('[data-update-percent]');
  const stage = coreUpdateStage(runtime);
  if (pct) pct.textContent = stage.short;
  const version = runtime.version || candidate?.latest_version || '';
  const downloadDetail = ['download', 'starting'].includes(runtime.stage || 'download')
    ? coreUpdateDownloadDetail(runtime) : '';
  const labels = {
    downloading: `${stage.label} v${version}${downloadDetail ? ` · ${downloadDetail}` : ''}`,
    ready: `重启并更新到 v${version}`,
    failed: '下载失败，点击重试',
    installing: '正在退出并更新',
  };
  const label = labels[state] || `下载 v${version} 更新`;
  btn.title = label;
  btn.setAttribute('aria-label', label);
}

async function refreshCoreUpdateRuntime(core = null) {
  try { State.coreUpdateRuntime = await Api.coreUpdateStatus(); } catch (e) {}
  renderCoreUpdateAction(core);
  const state = State.coreUpdateRuntime?.state;
  if (state === 'downloading') startCoreUpdatePolling();
}

function startCoreUpdatePolling() {
  if (coreUpdatePollTimer) return;
  const poll = async () => {
    try {
      State.coreUpdateRuntime = await Api.coreUpdateStatus();
      renderCoreUpdateAction();
      if (State.coreUpdateRuntime?.state !== 'downloading') {
        coreUpdatePollTimer = null;
        if (State.coreUpdateRuntime?.state === 'ready') toast('更新已下载，可以重启更新', 'ok');
        if (State.coreUpdateRuntime?.state === 'failed') toast(State.coreUpdateRuntime.error || '更新下载失败', 'err');
        return;
      }
    } catch (e) {}
    coreUpdatePollTimer = setTimeout(poll, 500);
  };
  coreUpdatePollTimer = setTimeout(poll, 500);
}

async function handleTopbarUpdateAction() {
  const runtime = State.coreUpdateRuntime || {};
  if (runtime.state === 'downloading' || runtime.state === 'installing') return;
  if (runtime.state === 'ready') {
    try {
      State.coreUpdateRuntime = { ...runtime, state: 'installing', stage: 'install' };
      renderCoreUpdateAction();
      State.coreUpdateRuntime = await Api.installCoreUpdate();
      renderCoreUpdateAction();
    } catch (e) {
      State.coreUpdateRuntime = runtime;
      renderCoreUpdateAction();
      toast(e.message, 'err');
    }
    return;
  }
  const core = (State.updateStatus?.updates || []).find(
    (item) => item.component === 'core' && item.available
  );
  if (!core?.asset?.auto_update || runtime.install_supported === false) {
    openUpdateDialog();
    return;
  }
  try {
    State.coreUpdateRuntime = {
      ...runtime,
      state: 'downloading',
      version: core.latest_version || '',
      progress: 0,
      downloaded_bytes: 0,
      total_bytes: Number(core.asset.auto_update.size) || 0,
      speed_bps: 0,
      download_mode: 'starting',
      stage: 'starting',
      error: '',
    };
    renderCoreUpdateAction(core);
    State.coreUpdateRuntime = await Api.startCoreUpdateDownload();
    renderCoreUpdateAction(core);
    startCoreUpdatePolling();
  } catch (e) {
    State.coreUpdateRuntime = { ...State.coreUpdateRuntime, state: 'failed', error: e.message };
    renderCoreUpdateAction(core);
    toast(e.message, 'err');
  }
}

async function loadWorkflowPreferences() {
  const local = localStorage.getItem(MULTI_CLAIMANT_KEY);
  const localTheme = normalizeThemeMode(localStorage.getItem(THEME_KEY));
  const legacyVerificationWatch = localStorage.getItem(VERIFICATION_WATCH_DIR_KEY) || '';
  State.multiClaimantMode = local === '1';
  try {
    const [multiMode, themeMode, verification, showCreatedAt] = await Promise.all([
      Api.appPreference(MULTI_CLAIMANT_KEY, local || ''),
      Api.appPreference(THEME_KEY, localTheme),
      Api.invoiceVerificationPreferences(),
      Api.appPreference(SHOW_CREATED_AT_KEY, '0'),
    ]);
    State.multiClaimantMode = multiMode === '1';
    State.showCreatedAt = showCreatedAt === '1';
    applyTheme(themeMode, { persist: true });
    await AdapterUI.refresh();
    State.verificationWatchDirectory = verification.watch_directory || '';
    State.verificationTrashSource = !!verification.trash_source_after_archive;
    State.verificationAutoCaptcha = verification.auto_captcha !== false;
    State.verificationAutoSupported = !!verification.auto_captcha_supported;
    applyOcrUiVisibility();
    if (!State.verificationWatchDirectory && legacyVerificationWatch) {
      const migrated = await Api.setInvoiceVerificationPreferences({
        watch_directory: legacyVerificationWatch,
      });
      State.verificationWatchDirectory = migrated.watch_directory || '';
    }
    if (legacyVerificationWatch) localStorage.removeItem(VERIFICATION_WATCH_DIR_KEY);
    if (multiMode) localStorage.setItem(MULTI_CLAIMANT_KEY, multiMode);
    if (State.defaultEntryTitle) localStorage.setItem(DEFAULT_ENTRY_TITLE_KEY, State.defaultEntryTitle);
  } catch (e) {}
  await loadQrTipPreference();
}

// 视图状态写入后不阻塞界面；测试可等待 flushViewPreferences() 确认落盘。
const pendingViewWrites = [];
function persistViewPreference(key, value) {
  const text = String(value == null ? '' : value);
  try { localStorage.setItem(key, text); } catch (e) {}
  const write = (async () => {
    try { await Api.setAppPreference(key, text); } catch (e) {}
  })();
  pendingViewWrites.push(write);
  if (pendingViewWrites.length > 24) pendingViewWrites.splice(0, pendingViewWrites.length - 24);
  return write;
}

function flushViewPreferences() {
  return Promise.all(pendingViewWrites.slice());
}

// 以 SQLite 偏好为准，读不到时退回 localStorage；两者都没有时返回默认值。
async function readViewPreference(key, fallback = '') {
  let local = '';
  try { local = localStorage.getItem(key) || ''; } catch (e) {}
  try {
    const stored = await Api.appPreference(key, local || fallback);
    return stored || local || fallback;
  } catch (e) {
    return local || fallback;
  }
}

function applySortPreference(field) {
  const select = $('#sortSelect');
  if (!select || !VIEW_SORT_FIELDS.includes(field)) return false;
  if (typeof select.querySelector === 'function' && !select.querySelector(`option[value="${field}"]`)) return false;
  select.value = field;
  return true;
}

// 恢复上次查看的批次、分组与排序；先于批次和条目请求执行，避免先显示全量再跳转。
async function loadViewPreferences() {
  const [batchFilter, groupBy, groupByExplicit, sort, sortDir] = await Promise.all([
    readViewPreference(VIEW_BATCH_FILTER_KEY),
    readViewPreference(VIEW_GROUP_BY_KEY),
    readViewPreference(VIEW_GROUP_BY_EXPLICIT_KEY),
    readViewPreference(VIEW_SORT_KEY),
    readViewPreference(VIEW_SORT_DIR_KEY),
  ]);
  State.batchFilter = String(batchFilter || '');
  State.groupByExplicit = groupByExplicit === '1';
  State.groupBy = State.groupByExplicit && VIEW_GROUP_BY_MODES.includes(groupBy) ? groupBy : 'none';
  // 没有铁路模块时「乘车人」「往返」分组不可用，直接退回不分组。
  if ((State.groupBy === 'passenger' || State.groupBy === 'corridor') && typeof RailwayUI === 'undefined') {
    State.groupBy = 'none';
  }
  const restoredSort = applySortPreference(sort) ? sort : '';
  const savedDir = sortDir === 'asc' || sortDir === 'desc' ? sortDir : '';
  // 排序字段没有恢复时按默认字段的方向，避免带着别的字段的方向。
  State.sortDir = restoredSort ? (savedDir || SORT_DEFAULT_DIR[restoredSort] || 'desc') : 'desc';
  syncSortDirButton();
  syncGroupingControls();
  // 铁路分组与「乘车时间」是否可用要等列表范围确定后再由 RailwayUI 校准，启动时不提前重置。
}

// 启动时套用用户在设置里选的默认抬头 / 密度
function applyPreferences() {
  applyTheme(localStorage.getItem(THEME_KEY));
  const dt = localStorage.getItem('tidoc.defaultTitle') || '';
  if (dt) {
    State.activeTitle = dt;
    const titleSel = $('#filterTitle');
    if (titleSel) titleSel.value = dt;
  }
  const dd = localStorage.getItem('tidoc.defaultDensity');
  if (dd) State.density = dd;
}

function currentScopeFilters() {
  const scope = {};
  if (inUnbatchedView()) scope.unbatched = true;
  else if (inArchivedView()) scope.archived_only = true;
  else if (State.batchFilter) scope.batch_id = State.batchFilter;
  else scope.active_only = true;
  return scope;
}

function applyTagOptions(scopeOpts = State.scopeOptions, viewEntries = null) {
  const sel = $('#filterTag');
  if (!sel) return;
  const cur = State.tagFilter || '';
  const scopeTags = Array.isArray(scopeOpts?.tags) ? scopeOpts.tags : State.allTags;
  let tags = scopeTags;
  if (Array.isArray(viewEntries) && viewEntries.length > 0 && !cur) {
    const viewTags = new Set(viewEntries.flatMap((e) => e.tags || []).filter(Boolean));
    tags = scopeTags.filter((t) => viewTags.has(t));
  }
  // 选项在取列表之前刷新：当前标签不在范围里就清掉，避免留下看不见的筛选条件。
  if (cur && !scopeTags.includes(cur)) State.tagFilter = '';
  const activeTag = State.tagFilter || '';
  sel.innerHTML = '<option value="">全部</option>' +
    tags.map((t) => `<option value="${esc(t)}"${t === activeTag ? ' selected' : ''}>${esc(t)}</option>`).join('');
  sel.value = activeTag;
  // 没有标签或只有一个标签时筛选没有意义，和报账人下拉一样收起。
  sel.closest?.('.chip-select')?.classList.toggle('hidden',
    !activeTag && tags.length <= 1 && State.groupBy !== 'tag');
}

async function refreshTagOptions() {
  try { State.allTags = await Api.listTags(); } catch (e) { State.allTags = []; }
  applyTagOptions(State.scopeOptions, State.viewTypesKnown ? State.entries : null);
}

function applyTitleOptions(batch = null, scopeOpts = State.scopeOptions, viewEntries = null) {
  const sel = $('#filterTitle');
  if (!sel) return;
  const configured = configuredTitleNames();
  const current = State.activeTitle || sel.value || '';
  let titles;
  if (Array.isArray(scopeOpts?.titles)) {
    const scopeSet = new Set(scopeOpts.titles);
    titles = [
      ...configured.filter((title) => scopeSet.has(title)),
      ...scopeOpts.titles.filter((title) => !configured.includes(title)),
    ];
  } else if (actualBatchId()) {
    titles = State.titleOptions.filter((title) => (batch?.stats?.by_title?.[title] || 0) > 0);
  } else {
    titles = State.titleOptions;
  }
  if (Array.isArray(viewEntries) && viewEntries.length > 0 && !current) {
    const viewTitles = new Set(viewEntries.map((e) => (e.title || '').trim()).filter(Boolean));
    titles = titles.filter((title) => viewTitles.has(title));
  }
  sel.innerHTML = '<option value="">全部</option>' + titles.map((title) =>
    `<option value="${esc(title)}">${esc(TITLE_SHORT[title] || title)}</option>`
  ).join('');
  State.activeTitle = (current && (titles.includes(current) || (scopeOpts?.titles || []).includes(current))) ? current : '';
  sel.value = State.activeTitle;
  sel.closest?.('.title-filter-chip')?.classList.toggle('has-custom-title',
    titles.some((title) => !configured.includes(title)));
}

async function refreshTitleOptions(batchRequest = null, isCurrent = () => true) {
  try {
    if (typeof Api.scopeFilterOptions === 'function') {
      const [scopeOpts, batch, usedTitles] = await Promise.all([
        Api.scopeFilterOptions(currentScopeFilters()), batchRequest, Api.listTitles(),
      ]);
      if (!isCurrent()) return;
      State.scopeOptions = scopeOpts;
      const configured = configuredTitleNames();
      // 筛选候选按范围收窄，录入和导入使用的抬头目录仍保留全库值。
      State.titleOptions = [...configured, ...usedTitles.filter((title) => !configured.includes(title))];
      applyTitleOptions(batch, scopeOpts);
      applyProfileOptions(scopeOpts);
      applyTagOptions(scopeOpts);
      return;
    }
    const [usedTitles, batch] = await Promise.all([Api.listTitles(), batchRequest]);
    if (!isCurrent()) return;
    const configured = configuredTitleNames();
    const customTitles = usedTitles.filter((title) => !configured.includes(title));
    // 全库抬头仍供新建条目等入口使用，只有筛选下拉按当前批次与条目收窄。
    State.titleOptions = [...configured, ...customTitles];
    applyTitleOptions(batch);
  } catch (e) {
    // 抬头选项刷新失败不阻断条目列表，保留当前静态选项。
  }
}

function knownTitleValues() {
  return [...new Set([
    ...configuredTitleNames(),
    ...State.titleOptions,
    ...State.entries.map((entry) => entry.title).filter(Boolean),
    State.defaultEntryTitle,
  ].filter(Boolean))];
}

function titleChoiceOptions(selected = '', autoLabel = '自动识别') {
  const titles = [...new Set([...knownTitleValues(), selected].filter(Boolean))];
  return `<option value="">${esc(autoLabel)}</option>` + titles.map((title) =>
    `<option value="${esc(title)}"${title === selected ? ' selected' : ''}>${esc(TITLE_SHORT[title] || title)}</option>`
  ).join('');
}

async function loadProfiles() {
  const previousCount = State.profiles.length;
  const hadLoaded = State.profilesLoaded;
  State.profiles = await Api.listProfiles();
  State.profilesLoaded = true;
  State.profileById = Object.fromEntries(State.profiles.map((p) => [p.id, p]));
  if (hadLoaded && previousCount < 2 && State.profiles.length >= 2 && !State.multiClaimantMode) {
    State.multiClaimantMode = true;
    localStorage.setItem(MULTI_CLAIMANT_KEY, '1');
    try { await Api.setAppPreference(MULTI_CLAIMANT_KEY, '1'); } catch (e) {}
    toast('已自动开启代填模式', 'ok');
  }
  const groupingChanged = reconcileGroupingForProfiles();
  renderProfileSelects();
  // 卡片上的报账人徽标只在有多个报账人时显示；人数跨过 1 个与多个的界线时，已显示的卡片要跟着刷新。
  if (hadLoaded && State.entries.length
    && ((previousCount > 1) !== (State.profiles.length > 1) || groupingChanged)) renderEntries();
  if (!State.profiles.length) {
    openProfileManager(true);
    return;
  }
  const def = State.profiles.find((p) => p.is_default) || State.profiles[0];
  State.currentProfileId = def.id;
}

function setProfileChipHidden(profiles) {
  const select = $('#filterProfile');
  const hidden = profiles.length <= 1 && !(select?.value || '') && State.groupBy !== 'profile';
  select?.closest?.('.chip-select')?.classList.toggle('hidden', hidden);
}

function applyProfileOptions(scopeOpts = State.scopeOptions, viewEntries = null) {
  const sel = $('#filterProfile');
  if (!sel) return;
  const current = sel.value || '';
  const scopeSet = Array.isArray(scopeOpts?.profile_ids) ? new Set(scopeOpts.profile_ids) : null;
  let profiles = scopeSet ? State.profiles.filter((p) => scopeSet.has(p.id)) : State.profiles;
  if (Array.isArray(viewEntries) && viewEntries.length > 0 && !current) {
    const viewSet = new Set(viewEntries.map((e) => e.profile_id).filter(Boolean));
    profiles = profiles.filter((p) => viewSet.has(p.id));
  }
  const allowedIds = new Set(profiles.map((p) => p.id));
  const nextVal = allowedIds.has(current) ? current : '';
  sel.innerHTML = '<option value="">全部</option>' +
    profiles.map((p) => `<option value="${esc(p.id)}"${p.id === nextVal ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
  sel.value = nextVal;
  setProfileChipHidden(profiles);
}

function renderProfileSelects() {
  applyProfileOptions(State.scopeOptions, State.viewTypesKnown ? State.entries : null);
}

// 两个及以上报账人时默认按报账人分组；用户自己选过分组就保持原选择。
function reconcileGroupingForProfiles() {
  const previous = State.groupBy;
  if (State.profiles.length > 1) {
    if (!State.groupByExplicit && State.groupBy === 'none') State.groupBy = 'profile';
  } else if (State.groupBy === 'profile') {
    State.groupBy = 'none';
    if (State.groupByExplicit) persistViewPreference(VIEW_GROUP_BY_KEY, 'none');
  }
  if (State.groupBy === previous) return false;
  syncGroupingControls();
  if (typeof RailwayUI !== 'undefined') RailwayUI.syncControls();
  return true;
}

function syncStaticAdvancedOptions(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const update = (id, presentSet, currentVal) => {
    const select = $('#' + id);
    if (!select || typeof select.querySelectorAll !== 'function') return;
    for (const opt of select.querySelectorAll('option')) {
      if (!opt.value) { opt.hidden = false; opt.disabled = false; continue; }
      // 这一项已经在筛选时不收窄，否则列表一变小，换了条件就选不回来；空列表时保持全部可选。
      const show = !list.length || !!currentVal || presentSet.has(opt.value);
      opt.hidden = !show;
      opt.disabled = !show;
    }
  };
  const checkSet = new Set(list.map((e) => e.check_status || 'pass'));
  update('filterCheck', checkSet, $('#filterCheck')?.value || '');
  const notesSet = new Set();
  if (list.some((e) => !!(e.fields?.notes?.current || '').trim())) notesSet.add('yes');
  if (list.some((e) => !(e.fields?.notes?.current || '').trim())) notesSet.add('no');
  update('filterNotes', notesSet, State.notesFilter || $('#filterNotes')?.value || '');
  const paySet = new Set();
  if (list.some((e) => !Number(e.attachment_types?.payment_screenshot || 0))) paySet.add('none');
  if (list.some((e) => Number(e.attachment_types?.payment_screenshot || 0) > 1)) paySet.add('multiple');
  update('filterPaymentCount', paySet, State.paymentCountFilter || $('#filterPaymentCount')?.value || '');
}

function syncViewFilterControls(entries) {
  applyTitleOptions(State.currentBatch, State.scopeOptions, entries);
  applyProfileOptions(State.scopeOptions, entries);
  applyTagOptions(State.scopeOptions, entries);
  syncStaticAdvancedOptions(entries);
}

function profileOptionsHtml(selectedId) {
  const selected = selectedId || State.currentProfileId || State.profiles[0]?.id || '';
  return State.profiles.map((p) =>
    `<option value="${esc(p.id)}"${p.id === selected ? ' selected' : ''}>${esc(p.name)} · ${esc(p.reviewer)}</option>`
  ).join('');
}

function selectedClaimantId(root) {
  return root.querySelector('[data-claimant-select]')?.value || State.currentProfileId || State.profiles[0]?.id || '';
}

function claimantConfirmHtml(selectedId = '') {
  return `
    <div class="form-row claimant-row">
      <label>报账人</label>
      <div class="profile-picker-row">
        <select data-claimant-select>${profileOptionsHtml(selectedId || State.currentProfileId)}</select>
        <button type="button" class="btn small ghost profile-create-btn" data-create-profile data-profile-target="[data-claimant-select]">新建报账人</button>
      </div>
    </div>`;
}

function setupInlineProfileCreation(root) {
  root.querySelectorAll('[data-create-profile]').forEach((button) => {
    button.onclick = () => {
      const select = root.querySelector(button.dataset.profileTarget || '');
      if (!select) return;
      openQuickProfileCreate((profile) => {
        select.innerHTML = profileOptionsHtml(profile.id);
        select.value = profile.id;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        select.focus();
      });
    };
  });
}

function openQuickProfileCreate(onCreated) {
  const body = el('div');
  body.innerHTML = `
    <div class="form-grid">
      <div class="form-row"><label for="quickProfileName">姓名 *</label><input id="quickProfileName" autocomplete="off"/></div>
      ${AdapterUI.reviewerControl("quickProfileReviewer")}
    </div>`;
  let m;
  const createBtn = mkBtn('创建并选中', 'primary', async () => {
    const name = body.querySelector('#quickProfileName').value.trim();
    const reviewer = body.querySelector('#quickProfileReviewer').value.trim();
    if (!name || (AdapterUI.reviewerRequired() && !reviewer)) { toast(AdapterUI.reviewerRequired() ? '请填写姓名与审核人' : '请填写姓名', 'err'); return; }
    createBtn.disabled = true;
    try {
      const profile = await Api.createProfile(name, reviewer, State.profiles.length === 0, {});
      await loadProfiles();
      m.close();
      onCreated(profile);
      toast(`已新建报账人「${profile.name}」`, 'ok');
    } catch (e) {
      createBtn.disabled = false;
      toast(e.message, 'err');
    }
  });
  m = modal({
    title: '新建报账人',
    compact: true,
    body,
    footer: [mkBtn('取消', 'ghost', () => m.close()), createBtn],
  });
  setTimeout(() => body.querySelector('#quickProfileName')?.focus(), 20);
}

// ------------------------------------------------------------------ 筛选
const UNBATCHED_BATCH_ID = 'unbatched';
const ARCHIVED_BATCH_ID = 'archived';
const inUnbatchedView = () => State.batchFilter === UNBATCHED_BATCH_ID;
const inArchivedView = () => State.batchFilter === ARCHIVED_BATCH_ID;
const activeBatchId = () => State.batchFilter || '';
const actualBatchId = () => (
  inUnbatchedView() || inArchivedView() ? '' : activeBatchId()
);
const focusedArchivedBatch = () => State.batches.find(
  (batch) => batch.id === State.batchFilter && batch.archived
) || null;
const inArchivedShelf = () => inArchivedView() || !!focusedArchivedBatch();

// 各排序字段的常用方向：时间和金额先看新的、大的，销售方按名称正序。
const SORT_DEFAULT_DIR = { updated: 'desc', created: 'desc', date: 'desc', amount: 'desc', seller: 'asc', travel_date: 'asc' };
const SORT_DIR_LABEL = {
  amount: { desc: '从高到低', asc: '从低到高' },
  seller: { asc: '按名称正序', desc: '按名称倒序' },
};

function syncSortDirButton() {
  const btn = $('#sortDirBtn');
  if (!btn) return;
  const sort = $('#sortSelect')?.value || 'updated';
  const label = (SORT_DIR_LABEL[sort] || { desc: '从新到旧', asc: '从旧到新' })[State.sortDir];
  btn.dataset.dir = State.sortDir;
  btn.title = `${label}（点击切换）`;
  btn.setAttribute('aria-label', label);
}

// 发票日期快捷范围，按本机日历计算，返回 [起, 止]（YYYY-MM-DD）。
function dateRangeOf(range, today = new Date()) {
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const y = today.getFullYear(), m = today.getMonth();
  if (range === 'last_month') return [ymd(new Date(y, m - 1, 1)), ymd(new Date(y, m, 0))];
  if (range === 'this_year') return [ymd(new Date(y, 0, 1)), ymd(new Date(y, 11, 31))];
  return [ymd(new Date(y, m, 1)), ymd(new Date(y, m + 1, 0))];
}

function currentFilters() {
  const val = (id) => $('#' + id)?.value || '';
  State.activeTitle = val('filterTitle');
  const f = { title: State.activeTitle || undefined };
  const check = val('filterCheck');
  const profile = val('filterProfile');
  const kw = val('filterKeyword').trim();
  const amin = val('filterAmountMin');
  const amax = val('filterAmountMax');
  const dfrom = val('filterDateFrom');
  const dto = val('filterDateTo');
  const sort = val('sortSelect') || 'updated';

  // 先按状态在库里筛，待核对和已核对的分开在 applyCheckCategory 里做。
  if (State.quickView === 'warning') f.check_status = 'warning';
  else if (State.quickView === 'modified') f.modified_only = true;
  else if (State.quickView === 'ocr_pending') f.ocr_pending = true;

  const hubConnected = typeof HubUI === 'undefined' || HubUI.isConnected();
  const hubReview = hubConnected
    ? (val('filterHubReview') || (State.quickView === 'hub_needs_fix' ? 'needs_fix' : (State.quickView === 'hub_updated' ? 'updated' : '')))
    : '';
  if (hubReview) f.hub_review_state = hubReview;

  if (check) f.check_status = check;
  if (profile) f.profile_id = profile;
  if (kw) f.keyword = kw;
  if (amin) f.amount_min = amin;
  if (amax) f.amount_max = amax;
  if (dfrom) f.date_from = dfrom;
  if (dto) f.date_to = dto;
  f.sort = sort;
  f.sort_dir = State.sortDir;
  if (State.tagFilter) f.tags = [State.tagFilter];
  if (State.notesFilter) f.has_notes = State.notesFilter;
  if (State.paymentCountFilter) f.payment_count = State.paymentCountFilter;
  if (inUnbatchedView()) f.unbatched = true;
  else if (inArchivedView()) f.archived_only = true;
  else if (State.batchFilter) {
    // 聚焦具体批次时查看该批次完整成员；全局“已归档”展示所有已归档批次的条目。
    f.batch_id = State.batchFilter;
  } else f.active_only = true;
  if (typeof RailwayUI !== 'undefined') RailwayUI.appendFilters(f);
  return f;
}

// 连续筛选、输入搜索词时只采用最后一次请求的结果，较早的慢响应不覆盖新列表。
let entryRefreshSequence = 0;
let renderedListKey = '';
async function refreshEntries() {
  const sequence = ++entryRefreshSequence;
  let currentBatch = null, entries = [], recognitionNotice = null, batchListing = null, hubScopeEntries = null, archivedMatches = null, listKey = '';
  const kw = ($('#filterKeyword')?.value || '').trim();
  // 后端忙时切换批次或搜索可能要等一会儿；稍等仍未返回就把列表标成刷新中，不让旧列表看起来像结果。
  const list = $('#entryList');
  const busyTimer = setTimeout(() => {
    if (sequence === entryRefreshSequence) list.classList.add('is-refreshing');
  }, 150);
  try {
    const batchId = actualBatchId();
    const batchRequest = batchId ? Api.getBatch(batchId) : null;
    State.viewTypesKnown = false;
    await Promise.all([refreshTitleOptions(batchRequest, () => sequence === entryRefreshSequence),
      typeof RailwayUI !== 'undefined' ? RailwayUI.refreshOptions(() => sequence === entryRefreshSequence) : null]);
    if (sequence !== entryRefreshSequence) return;
    // 先按整批抬头更新选项，避免上一个批次的抬头把新批次筛空。
    const filters = currentFilters();
    listKey = JSON.stringify([filters, State.quickView, State.groupBy]);
    const needHubScopeList = !!(batchId && filters.hub_review_state && typeof HubUI !== 'undefined' && HubUI.isConnected());
    const needArchivedMatches = !inArchivedShelf() && !!kw && typeof Api.countArchivedMatches === 'function';
    const startupListing = preloadedBatchListing;
    preloadedBatchListing = null;
    [currentBatch, entries, recognitionNotice, batchListing, hubScopeEntries, archivedMatches] = await Promise.all([
      batchRequest,
      Api.listEntries(filters),
      Api.invoiceRecognitionNotice(),
      startupListing ? Promise.resolve(startupListing) : Api.listBatches(true).catch((error) => {
        if (sequence === entryRefreshSequence) toast(`批次统计刷新失败：${error.message}`, 'err');
        return null;
      }),
      needHubScopeList ? Api.listEntries({ ...filters, hub_review_state: undefined }) : null,
      needArchivedMatches ? Api.countArchivedMatches(filters).catch(() => null) : null,
    ]);
    if (State.quickView === 'incomplete') {
      entries = entries.filter((e) => (e.completeness?.status || e.status) !== 'complete');
      if (hubScopeEntries) {
        hubScopeEntries = hubScopeEntries.filter((e) => (e.completeness?.status || e.status) !== 'complete');
      }
    }
    entries = applyCheckCategory(entries);
    if (hubScopeEntries) hubScopeEntries = applyCheckCategoryFilter(hubScopeEntries);
  } catch (e) {
    if (sequence !== entryRefreshSequence) return;
    toast(e.message, 'err');
    currentBatch = null;
    entries = [];
    hubScopeEntries = null;
    archivedMatches = null;
  }
  finally {
    clearTimeout(busyTimer);
    if (sequence === entryRefreshSequence) list.classList.remove('is-refreshing');
  }
  if (sequence !== entryRefreshSequence) return;
  const loadedBatchId = actualBatchId();
  State.currentBatch = currentBatch;
  State.hubScopeBatchId = loadedBatchId;
  State.hubScopeEntries = loadedBatchId ? (hubScopeEntries || entries) : null;
  State.archivedSearchMatches = (!inArchivedShelf() && kw && archivedMatches)
    ? { keyword: kw, matched_with_filters: Number(archivedMatches.matched_with_filters || 0), matched_keyword_only: Number(archivedMatches.matched_keyword_only || 0) }
    : null;
  // 批次汇总取完整成员的统计，不随搜索或「待补充」筛选缩小，也不沿用补材料前的数字。
  if (batchListing) applyBatchListing(batchListing);
  State.entries = entries;
  if (typeof RailwayUI !== 'undefined' && typeof RailwayUI.syncView === 'function') {
    RailwayUI.syncView(entries);
  }
  syncViewFilterControls(entries);
  State.invoiceRecognitionNotice = recognitionNotice;
  renderInvoiceRecognitionNotice();
  renderEntries();
  // 换了批次、搜索词或筛选就回到列表顶部，免得停在旧位置像没切换。
  if (listKey !== renderedListKey) list.scrollTop = 0;
  renderedListKey = listKey;
  repaintEntryList(list);
  syncFilterControlStates();
}

// 「识别提醒」视图默认只列还有待核对提醒的条目，按类别统计条目数，一张发票有几类提醒就计入几类；
// 「已核对」列出核对过至少一条提醒的条目，方便回看和撤销。
function applyCheckCategoryFilter(entries) {
  if (State.quickView !== 'warning') return entries;
  if (State.checkCategory === 'reviewed') {
    return entries.filter((e) => (e.check_lines || []).some((line) => line.reviewed));
  }
  const open = entries.filter((e) => (e.check_open || []).length);
  return State.checkCategory ? open.filter((e) => e.check_open.includes(State.checkCategory)) : open;
}

function applyCheckCategory(entries) {
  if (State.quickView !== 'warning') {
    State.checkCategoryCounts = null;
    return entries;
  }
  const open = entries.filter((e) => (e.check_open || []).length);
  const reviewed = entries.filter((e) => (e.check_lines || []).some((line) => line.reviewed));
  const counts = { '': open.length, reviewed: reviewed.length };
  open.forEach((e) => e.check_open.forEach((id) => { counts[id] = (counts[id] || 0) + 1; }));
  State.checkCategoryCounts = counts;
  if (State.checkCategory === 'reviewed') return reviewed;
  return State.checkCategory ? open.filter((e) => e.check_open.includes(State.checkCategory)) : open;
}

function renderCheckCategoryBar() {
  const bar = $('#checkCategoryBar');
  const counts = State.checkCategoryCounts;
  bar.classList.toggle('hidden', !counts);
  if (!counts) { bar.replaceChildren(); return; }
  const chip = (id, label, extra = '') => {
    const active = State.checkCategory === id;
    return `<button type="button" class="check-category-btn${extra}${active ? ' active' : ''}" data-check-category="${id}" aria-pressed="${active}">` +
      `${esc(label)}<span>${counts[id] || 0}</span></button>`;
  };
  // 只列有条目的类别；选中的类别核对完变成 0 时仍留着，免得列表突然换成全部。
  const showReviewed = (counts.reviewed || 0) > 0 || State.checkCategory === 'reviewed';
  bar.innerHTML = chip('', '全部') + CHECK_CATEGORIES
    .filter(([id]) => counts[id] || State.checkCategory === id)
    .map(([id, label]) => chip(id, label)).join('') +
    (showReviewed ? '<span class="check-category-divider" aria-hidden="true"></span>' + chip('reviewed', '已核对', ' reviewed') : '') +
    '<span class="check-category-hint">点卡片上的提醒标记可逐条核对</span>';
  bar.querySelectorAll('[data-check-category]').forEach((button) => {
    button.onclick = () => setQuickView('warning', button.dataset.checkCategory);
  });
}

// macOS 的 WebKit 在滚动容器整体换内容后偶尔沿用旧画面，直到鼠标移动或滚动才重绘。
// 换完内容后让列表临时成为独立图层，下一帧再撤掉，强制它按新内容重画。
function repaintEntryList(list) {
  if (document.documentElement.dataset.engine !== 'webkit') return;
  list.style.transform = 'translateZ(0)';
  requestAnimationFrame(() => { list.style.transform = ''; });
}

function renderInvoiceRecognitionNotice() {
  const node = $('#invoiceRecognitionNotice');
  const notice = State.invoiceRecognitionNotice;
  const ids = State.entries.filter((entry) => entry.invoice_recognition_outdated && !isEntryReimbursed(entry)).map((entry) => entry.id);
  node.classList.toggle('hidden', !ids.length || !notice || notice.dismissed);
  if (!ids.length || !notice || notice.dismissed) return;
  $('#invoiceRecognitionNoticeText').textContent = `当前列表有 ${ids.length} 张发票可在本机重新识别，不联网、不计费。`;
  $('#invoiceRecognitionNoticeRun').onclick = () => batchReparse(ids, true);
  const dismiss = $('#invoiceRecognitionNoticeDismiss');
  dismiss.onclick = async () => {
    dismiss.disabled = true;
    try {
      const saved = await Api.dismissInvoiceRecognitionNotice(notice.version);
      if (State.invoiceRecognitionNotice?.version === saved.version) {
        State.invoiceRecognitionNotice = saved;
        renderInvoiceRecognitionNotice();
      }
    } catch (e) { toast(e.message, 'err'); }
    finally { dismiss.disabled = false; }
  };
}

// ------------------------------------------------------------------ 渲染列表
function renderEntries() {
  const list = $('#entryList');
  const activeCard = document.activeElement?.closest?.('.entry-card');
  const restoreFocusId = activeCard?.dataset.entryId || null;
  const restoreDetailFocus = activeCard?.classList.contains('detail-return-focus');
  list.dataset.density = State.density;
  entryCardNodes.clear();
  entryCardOrder.length = 0;
  entryCardPositions.clear();
  entrySelectionGroups.clear();
  focusedEntryCard = null;
  const fragment = document.createDocumentFragment();
  const empty = $('#emptyState');
  const emptyAll = State.entries.length === 0;

  if (State.groupBy !== 'none' && !emptyAll) {
    renderGroupedEntries(fragment);
  } else {
    State.entries.forEach((e) => fragment.appendChild(entryCard(e)));
  }
  if (!emptyAll) {
    const archivedBar = buildArchivedMatchBar(State.archivedSearchMatches);
    if (archivedBar) fragment.appendChild(archivedBar);
  }
  list.replaceChildren(fragment);

  updateListSummary();
  updateOcrSuggestBar();
  renderCheckCategoryBar();

  list.hidden = emptyAll;
  empty.hidden = !emptyAll;
  if (emptyAll) renderEmptyState();
  updateSelectionBar();
  const visibleCards = entryCards();
  if (!visibleCards.some((card) => card.dataset.entryId === State.focusedEntryId)) {
    State.focusedEntryId = visibleCards[0]?.dataset.entryId || null;
  }
  syncEntryCardFocus(entryCardNodes.get(State.focusedEntryId));
  if (restoreFocusId) {
    if (restoreDetailFocus) restoreEntryDetailFocus(restoreFocusId, false);
    else focusEntryCard(restoreFocusId, false);
  }
}

function updateSelectionBar() {
  const hasSelection = State.selected.size > 0;
  const allSelected = State.entries.length > 0 && State.selected.size >= State.entries.length
    && State.entries.every((entry) => State.selected.has(entry.id));
  const reparseBtn = $('#batchReparseBtn');
  if (reparseBtn?.classList.contains('hidden')) reparseBtn.classList.remove('hidden');
  const bar = $('#selectionBar');
  if (bar.classList.contains('empty') === hasSelection) bar.classList.toggle('empty', !hasSelection);
  const count = $('#selCount');
  const visibleIds = new Set(State.entries.map(entry => entry.id));
  const hiddenSelected = [...State.selected].filter(id => !visibleIds.has(id)).length;
  const countText = hasSelection ? `已选 ${State.selected.size}${hiddenSelected ? `（筛选外 ${hiddenSelected}）` : ''}` : '选择条目';
  if (count.textContent !== countText) count.textContent = countText;
  const countHint = hasSelection ? 'Shift + 点击卡片可连续选择，Esc 取消选择' : '点击卡片选择，Shift + 点击连续选择';
  if (count.dataset.tooltip !== countHint) count.dataset.tooltip = countHint;
  const selectAllBtn = $('#selectAllBtn');
  if (selectAllBtn) {
    const disabled = !State.entries.length;
    if (selectAllBtn.disabled !== disabled) selectAllBtn.disabled = disabled;
    const hint = allSelected ? '取消选择当前列表' : '选择当前列表';
    const tooltip = `${hint}（${allSelected ? 'Esc' : `${MOD_KEY}A`}）`;
    if (selectAllBtn.dataset.tooltip !== tooltip) selectAllBtn.dataset.tooltip = tooltip;
    if (selectAllBtn.getAttribute('aria-label') !== hint) selectAllBtn.setAttribute('aria-label', hint);
    const label = selectAllBtn.querySelector('span');
    const labelText = allSelected ? '取消全选' : '全选';
    if (label && label.textContent !== labelText) label.textContent = labelText;
  }
  const reviewBtn = $('#batchReviewBtn');
  const hideReview = State.quickView !== 'warning' || State.checkCategory === 'reviewed';
  if (reviewBtn && reviewBtn.classList.contains('hidden') !== hideReview) reviewBtn.classList.toggle('hidden', hideReview);
  const clearBtn = $('#clearSelBtn');
  const hideClear = !hasSelection || (allSelected && !hiddenSelected);
  if (clearBtn.classList.contains('hidden') !== hideClear) clearBtn.classList.toggle('hidden', hideClear);
  ['clearSelBtn', 'addToBatchBtn', 'tagBtn', 'changeProfileBtn', 'batchReviewBtn', 'batchReparseBtn', 'batchOcrBtn', 'batchVerificationBtn', 'batchSummaryBtn', 'batchExportBtn', 'batchHubReviewBtn', 'batchPrintBtn', 'batchDeleteBtn'].forEach((id) => {
    const btn = $('#' + id);
    if (btn && btn.disabled === hasSelection) btn.disabled = !hasSelection;
  });
  // 批量审核只对管理员且当前在共享批次内有效；未进批次或本地批次未共享时隐藏。
  if (typeof HubUI !== 'undefined' && typeof HubUI.syncBatchReviewVisibility === 'function') {
    HubUI.syncBatchReviewVisibility();
  }
}

const REIMB_STAGE_LABELS = {
  organizing: '整理中',
  reimbursed: '已报销',
};
const REIMB_HISTORY_STAGE_LABELS = {
  organizing: '整理中',
  submitted_finance: '已交财务',
  reimbursed: '已报销',
};
function batchReimbStage(batch) {
  return batch?.reimbursement_stage === 'reimbursed' ? 'reimbursed' : 'organizing';
}
function isBatchReimbursed(batch) {
  return batchReimbStage(batch) === 'reimbursed';
}
function entryReimbursedBatch(entry) {
  if (!entry) return null;
  const batches = Array.isArray(entry.batches)
    ? entry.batches
    : (State.entries.find((item) => item.id === entry.id)?.batches || null);
  if (Array.isArray(batches)) {
    for (const b of batches) {
      if (!b?.id) continue;
      const cached = (State.batches || []).find((item) => item.id === b.id);
      if (b.reimbursement_stage === 'reimbursed' || (cached && isBatchReimbursed(cached))) {
        return {
          ...(cached || {}),
          ...b,
          reimbursement_stage: 'reimbursed',
          reimbursement_date: b.reimbursement_date || cached?.reimbursement_date || '',
          reimbursement_note: b.reimbursement_note || cached?.reimbursement_note || '',
        };
      }
    }
    return null;
  }
  const batchId = entry.batch_id || '';
  if (batchId) {
    const cached = (State.currentBatch?.id === batchId ? State.currentBatch : null)
      || (State.batches || []).find((item) => item.id === batchId);
    if (cached && isBatchReimbursed(cached)) return cached;
  }
  return null;
}
function isEntryReimbursed(entry) {
  return !!entryReimbursedBatch(entry);
}
function selectionHasReimbursed(ids) {
  return (ids || []).some((id) => {
    const entry = (State.entries || []).find((item) => item.id === id)
      || (State.hubScopeEntries || []).find((item) => item.id === id);
    return entry ? isEntryReimbursed(entry) : false;
  });
}

function buildArchivedMatchBar(matches, { inEmpty = false } = {}) {
  if (!matches || inArchivedShelf()) return null;
  const kw = (matches.keyword || ($('#filterKeyword')?.value || '')).trim();
  if (!kw) return null;
  const withFilters = Number(matches.matched_with_filters || 0);
  const keywordOnly = Number(matches.matched_keyword_only || 0);
  if (withFilters <= 0 && keywordOnly <= 0) return null;
  const bar = el('div', `archived-match-bar${inEmpty ? ' in-empty' : ''}`);
  if (withFilters > 0) {
    bar.innerHTML = `<span>已归档中还有 <b>${withFilters}</b> 条匹配</span><button type="button" class="link-btn" data-jump-archived="keep">查看已归档</button>`;
    bar.querySelector('[data-jump-archived]').onclick = () => {
      State.selected.clear();
      State.lastSelectedId = null;
      focusBatch(ARCHIVED_BATCH_ID);
    };
  } else {
    bar.innerHTML = `<span>已归档中有 <b>${keywordOnly}</b> 条匹配「${esc(kw)}」（被当前筛选隐藏）</span><button type="button" class="link-btn" data-jump-archived="clear">清空筛选并查看已归档</button>`;
    bar.querySelector('[data-jump-archived]').onclick = () => {
      State.selected.clear();
      State.lastSelectedId = null;
      resetNonBatchFilters({ keepKeyword: true });
      focusBatch(ARCHIVED_BATCH_ID);
    };
  }
  return bar;
}

function updateListSummary() {
  let sum = 0, paidSum = 0, modifiedCount = 0;
  State.entries.forEach((entry) => {
    sum += Math.round((Number(entry.total) || 0) * 100);
    const paid = Number(entry.fields?.paid_amount?.current);
    paidSum += isNaN(paid) ? 0 : Math.round(paid * 100);
    if (entryHasManualChanges(entry)) modifiedCount++;
  });
  const batch = actualBatchId() ? (State.currentBatch || State.batches.find((item) => item.id === actualBatchId()) || null) : null;
  const parts = [];
  if (batch) {
    const stage = batchReimbStage(batch);
    const reimbursed = stage === 'reimbursed';
    const datePart = reimbursed && batch.reimbursement_date ? ` · ${batch.reimbursement_date}` : '';
    const shared = typeof HubUI !== 'undefined' && HubUI.isConnected() ? HubUI.batchInfo(batch) : null;
    const tipParts = reimbursed
      ? ['整批已报销（点击查看或撤回）']
      : ['点击标为已报销或查看记录'];
    if (reimbursed && batch.reimbursement_date) tipParts.push(`日期 ${batch.reimbursement_date}`);
    if (reimbursed && batch.reimbursement_note) tipParts.push(batch.reimbursement_note);
    if (shared?.state === 'error') tipParts.push('最近同步失败，显示上次已同步进度');
    if (shared?.reimbursement_needs_upgrade) tipParts.push('当前服务端较旧，未支持共享进度同步');
    const pillBody = reimbursed
      ? `${uiIcon('checkCircle', 12)}<span>已报销${esc(datePart)}</span>`
      : '<span>整理中</span>';
    parts.push(`<button type="button" class="batch-stage-pill is-${esc(stage)}" id="batchStageBtn" title="${esc(tipParts.join(' · '))}">${pillBody}</button>`);
  }
  if (State.entries.length) {
    parts.push(`<span><b>${State.entries.length}</b> 条</span>`);
    parts.push(`<span class="sep">·</span><span>合计 <b class="stats-sum">${fmtMoney(sum / 100)}</b></span>`);
    if (paidSum) parts.push(`<span class="sep">·</span><span>实付 <b style="color:var(--pass)">${fmtMoney(paidSum / 100)}</b></span>`);
    if (modifiedCount) parts.push(`<span class="sep">·</span><span>已改 <b>${modifiedCount}</b></span>`);
  }
  const refundFees = typeof RailwayUI !== 'undefined' ? RailwayUI.feeTotal(State.entries) : 0;
  if (refundFees) parts.push(`<span class="sep">·</span><span>含退票费 <b>${fmtMoney(refundFees)}</b></span>`);
  if (batch?.note) {
    if (parts.length) parts.push(`<span class="sep">·</span>`);
    parts.push(`<span class="batch-stats-note" data-tooltip="批次备注：${esc(batch.note)}">${iconNote(11)}${esc(batch.note)}</span>`);
  }
  if (batch?.stats?.by_person?.length) {
    batch.stats.by_person.forEach((person) => {
      if (parts.length) parts.push(`<span class="sep">·</span>`);
      const active = $('#filterProfile').value === person.profile_id;
      const duplicate = batch.stats.by_person.some((other) => other !== person && other.name === person.name);
      const label = duplicate && person.reviewer ? `${person.name} · ${person.reviewer}` : person.name;
      parts.push(`<button type="button" class="stats-person" data-stats-profile="${esc(person.profile_id)}" aria-pressed="${active}" title="${active ? '取消报账人筛选' : `只看${esc(label)}的条目`}"><b>${esc(label)}</b> ${person.count} 条 · ${fmtMoney(person.total)}${person.incomplete ? ` · <i class="stats-person-missing">缺 ${person.incomplete}</i>` : ''}</button>`);
    });
  }
  $('#stats').innerHTML = parts.join('');
  const stageBtn = $('#batchStageBtn');
  if (stageBtn && batch) stageBtn.onclick = () => openBatchReimbursementDialog(batch);
  $('#stats').querySelectorAll('[data-stats-profile]').forEach((button) => {
    button.onclick = () => toggleStatsProfile(button.dataset.statsProfile);
  });
  if (typeof HubUI !== 'undefined' && typeof HubUI.renderBatchBar === 'function') HubUI.renderBatchBar();
  syncHorizontalScrollers();
}

function toggleStatsProfile(profileId) {
  const select = $('#filterProfile');
  select.value = select.value === profileId ? '' : profileId;
  syncFilterControlStates();
  return refreshEntries();
}

// 附件归属的方案材料角色；内置类型的角色标识与附件类型一致。
function attachmentRoleId(attachment) {
  return attachment.role_id || (['invoice_pdf', 'invoice_xml'].includes(attachment.type) ? 'invoice' : attachment.type);
}

// 条目冻结的方案里的材料角色；旧数据没有方案时返回 null。
function entryMaterialRole(entry, roleId) {
  return (entry.material_roles || []).find((role) => role.id === roleId) || null;
}

// 方案可关闭发票查验入口；关闭后"查验"只负责补充查验单 PDF。
function verificationVisible(entry) {
  if (entry && typeof entry.verification_visible === 'boolean') return entry.verification_visible;
  return AdapterUI.settings()['assist.verification_visible'] !== false;
}

function listEntryFromDetail(entry) {
  const fields = entry.fields || {};
  const attachmentTypes = {};
  const roleCounts = {};
  (entry.attachments || []).forEach((attachment) => {
    attachmentTypes[attachment.type] = (attachmentTypes[attachment.type] || 0) + 1;
    if (attachment.role_definition_revision_id && attachment.role_definition_revision_id !== entry.scheme_revision_id) return;
    const role = attachmentRoleId(attachment);
    roleCounts[role] = (roleCounts[role] || 0) + 1;
  });
  return {
    ...entry,
    role_counts: roleCounts,
    fields,
    modified_fields: entry.modified_fields || [],
    attachment_count: Object.values(attachmentTypes).reduce((sum, count) => sum + count, 0),
    attachment_types: attachmentTypes,
    has_invoice: !!(attachmentTypes.invoice_pdf || attachmentTypes.invoice_xml),
    has_payment: !!attachmentTypes.payment_screenshot,
    has_physical: !!attachmentTypes.physical_image,
    has_inspection: !!attachmentTypes.inspection_pdf,
  };
}

async function refreshEntryCard(entryId, currentDetail = null) {
  const detail = currentDetail || await Api.getEntry(entryId);
  if (!detail) return;
  const entry = listEntryFromDetail(detail);
  const index = State.entries.findIndex((item) => item.id === entryId);
  if (index < 0) return;
  const removedByView = (State.quickView === 'incomplete' && (entry.completeness?.status || entry.status) === 'complete')
    || (State.quickView === 'modified' && !entryHasManualChanges(entry))
    || (State.quickView === 'ocr_pending' && !entry.ocr_pending);
  if (Array.isArray(State.hubScopeEntries) && State.hubScopeEntries !== State.entries) {
    const scopeIdx = State.hubScopeEntries.findIndex((item) => item.id === entryId);
    if (scopeIdx >= 0) {
      if (removedByView) State.hubScopeEntries.splice(scopeIdx, 1);
      else State.hubScopeEntries[scopeIdx] = entry;
    }
  }
  State.entries[index] = entry;

  if (removedByView) {
    State.entries.splice(index, 1);
    renderEntries();
    return;
  }
  if (State.groupBy !== 'none') {
    // 换了报账人或抬头才需要重新分组；否则就地替换卡片，只更新所在组的合计。
    const group = entrySelectionGroups.get(entryId);
    const position = group ? group.items.findIndex((item) => item.id === entryId) : -1;
    if (!group || position < 0 || group.key !== entryGroupKey(entry)) {
      renderEntries();
      return;
    }
    group.items[position] = entry;
    group.meta.innerHTML = entryGroupMeta(group.items);
  }

  const current = entryCardNodes.get(entryId);
  if (!current) return;
  const hadFocus = current.contains(document.activeElement);
  const hadDetailFocus = hadFocus && current.classList.contains('detail-return-focus');
  const replacement = entryCard(entry);
  replacement.tabIndex = entryId === State.focusedEntryId ? 0 : -1;
  current.replaceWith(replacement);
  if (focusedEntryCard === current) syncEntryCardFocus(replacement);
  updateListSummary();
  if (hadDetailFocus) restoreEntryDetailFocus(entryId, false);
  else if (hadFocus) focusEntryCard(entryId, false);
}

async function syncEntryAfterChange(entryId, { searchable = false, notes = false, affectsStatus = false, relist = false } = {}, detail = null) {
  const keywordActive = !!$('#filterKeyword')?.value;
  const derivedViewActive = ['incomplete', 'warning', 'hub_needs_fix', 'hub_updated'].includes(State.quickView);
  const hubReviewActive = !!$('#filterHubReview')?.value;
  if (relist || (typeof RailwayUI !== 'undefined' && RailwayUI.active()) || (searchable && keywordActive) || (notes && State.notesFilter) ||
      (affectsStatus && ($('#filterCheck')?.value || derivedViewActive || hubReviewActive || State.paymentCountFilter))) {
    await refreshEntries();
    return;
  }
  if (affectsStatus) await loadBatches();
  await refreshEntryCard(entryId, detail);
}

async function openCardAttachment(entry, action) {
  const typeGroups = {
    invoice: ['invoice_pdf', 'invoice_xml'],
    pay: ['payment_screenshot'],
    physical: ['physical_image'],
    inspect: ['inspection_pdf'],
  };
  const types = typeGroups[action] || [];
  try {
    const detail = await Api.getEntry(entry.id);
    const attachments = detail?.attachments || [];
    const matches = attachments.filter((item) => types.includes(item.type));
    const attachment = action === 'invoice'
      ? (matches.find((item) => item.type === 'invoice_pdf') || matches[matches.length - 1])
      : matches[matches.length - 1];
    if (!attachment) {
      const labels = { invoice: '发票材料', pay: '付款截图', physical: '实物图', inspect: '查验单' };
      toast(`当前条目还没有${labels[action] || '该材料'}`, 'err');
      return;
    }
    await Api.openAttachment(attachment.id);
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function reopenEntryDetail(modalRef, entryId, options = {}) {
  const sequence = detailOpenSequence;
  const detail = await Api.getEntry(entryId);
  await syncEntryAfterChange(entryId, options, detail);
  // 保存完成前，用户可能已经关窗或翻到别的条目；只刷新数据，不抢回详情。
  if (sequence !== detailOpenSequence || !modalRef.mask?.isConnected || State.activeDetailModal !== modalRef) return;
  await openEntryDetail(entryId, detail, { replaceModal: modalRef });
}

function entryCard(e) {
  const railway = typeof RailwayUI !== 'undefined' && RailwayUI.isRailway(e);
  const tcls = TITLE_CLASS[e.title] || '';
  const card = el('div', 'entry-card' + (tcls ? ' ' + tcls : '') +
    (State.selected.has(e.id) ? ' selected' : ''));
  card.dataset.entryId = e.id;
  card.tabIndex = -1;
  card.setAttribute('role', 'option');
  card.setAttribute('aria-selected', State.selected.has(e.id) ? 'true' : 'false');
  card.setAttribute('aria-label', `${itemCardLabel(e)}，${e.title ? e.title + '，' : ''}${fmtMoney(e.total)}`);
  card.setAttribute('aria-keyshortcuts', 'Enter Space ArrowUp ArrowDown Home End');

  // 抬头用淡色卡片背景区分，物资名称前再点一个抬头色的小圆点；悬浮和键盘聚焦时可读取完整名称。
  card.dataset.tooltip = entryTitleTooltip(e);
  // 按抬头分组或已筛选到某个抬头时，整页都是同一个抬头，圆点是重复信息，不再显示。
  // 其余情况没有抬头的卡片也留出圆点的位置，物资名称才能上下对齐。
  const titleDot = (State.groupBy !== 'title' && !$('#filterTitle')?.value)
    ? `<i class="entry-title-dot${e.title ? '' : ' empty'}" aria-hidden="true"></i>` : '';

  // 校验状态：仅在 warning/blocked 时突出显示（pass 不占视觉）
  const checkBadge = entryCheckBadge(e);

  const fields = e.fields || {};
  const notesCur = fields.notes ? fields.notes.current : '';
  const actualCur = fields.actual_item_name ? fields.actual_item_name.current : '';
  const paidCur = fields.paid_amount ? fields.paid_amount.current : '';
  const paidDiff = entryHasPaidDifference(e);
  const modified = entryHasManualChanges(e)
    ? `<span class="badge modified" data-tooltip="${esc(entryModifiedTooltip(e))}">${iconPencil(11)}已修改</span>` : '';
  const ocrBadge = e.ocr_pending
    ? `<button class="badge ocr badge-action" data-card-ocr="1" data-tooltip="阿里云 OCR 结果与当前值有差异待确认，点击查看">OCR</button>` : '';
  // 已按报账人筛选、或只有一个报账人时，每张卡片都带同一个名字是重复信息，不再显示。
  const owner = (State.profiles.length > 1 && !$('#filterProfile')?.value) ? State.profileById[e.profile_id] : null;
  const ownerBadge = owner
    ? `<button class="badge person badge-action" data-card-owner="${esc(e.profile_id)}"${owner.reviewer ? ` data-tooltip="审核人：${esc(owner.reviewer)} · 点击编辑"` : ' data-tooltip="点击编辑报账人"'}>${esc(owner.name)}</button>` : '';
  // 正在查看某个批次时，卡片上不再重复显示这个批次；仍属于其他批次的才显示。
  const reimbLocked = isEntryReimbursed(e);
  const focusedBatchId = actualBatchId();
  const otherBatches = (e.batches || []).filter((batch) => batch.id !== focusedBatchId);
  const batchBadges = (e.batches || []).length
    ? otherBatches.map((batch) => {
      const shared = batchSharedInfo(batch);
      const cachedBatch = (State.batches || []).find((item) => item.id === batch.id);
      const reimbursed = batch.reimbursement_stage === 'reimbursed' || (cachedBatch && isBatchReimbursed(cachedBatch));
      const reimbDate = batch.reimbursement_date || cachedBatch?.reimbursement_date || '';
      const labelPrefix = `${batch.archived ? '已归档' : ''}${shared ? '共享批次' : '报账批次'}`;
      const tooltip = reimbursed
        ? `已报销批次：${batch.name}${reimbDate ? `（${reimbDate}）` : ''}`
        : `${labelPrefix}：${batch.name}`;
      return `<button class="badge batch badge-action${batch.archived ? ' archived' : ''}${shared ? ' is-shared' : ''}${reimbursed ? ' is-reimbursed' : ''}" data-card-batch="${esc(batch.id)}" ` +
        `data-tooltip="${esc(tooltip)}">${shared ? uiIcon('cloud', 11) : ''}${reimbursed ? uiIcon('checkCircle', 11, 'badge-reimb-ico') : ''}<span class="badge-batch-name">${esc(batch.name)}</span></button>`;
    }).join('')
    : '<button class="badge batch empty badge-action" data-card-batch="" data-tooltip="点击设置报账批次">批次</button>';

  const itemTitle = actualCur || (e.items && e.items[0] && (e.items[0].actual_name || e.items[0].name)) || '未填物资名称';
  const notesPreview = notesCur
    ? `<span class="notes-preview important" data-tooltip-overflow="${esc(notesCur)}">${iconNote(12)}${esc(notesCur)}</span>`
    : '';
  const actionBtn = (action, label, on, title) => (
    `<button class="${on ? 'done' : ''}" data-card-action="${action}" data-tooltip="${esc(title)}">` +
    `<span class="action-state"></span>${label}</button>`
  );

  // 铁路卡片只放行程、乘车人和票据状态；报账人留在详情和批次统计里，不在卡片上重复。
  const main = el('div', 'entry-main', railway ? RailwayUI.cardMain(e, {titleDot, notes: notesPreview,
    badges: batchBadges + HubUI.badgeHtml(e) + checkBadge + modified + ocrBadge}) : `
    <div class="entry-line1">
      <span class="entry-title-wrap">${titleDot}<span class="entry-item-title" data-tooltip-overflow="${esc(itemTitle)}">${esc(itemTitle)}</span></span>
      ${ownerBadge}
      ${batchBadges}
      ${HubUI.badgeHtml(e)}
      ${checkBadge}
      ${modified}
      ${ocrBadge}
    </div>
    <div class="entry-line2">
      <span class="seller-muted" data-tooltip-overflow="${esc(e.seller || '')}">${esc(e.seller || '未识别销售方')}</span>
      <span class="mono">${esc(e.invoice_no || '无发票号')}</span>
    </div>
    <div class="entry-line3">
      <span>${esc(dateShort(e.invoice_date))}</span>
      ${State.showCreatedAt && e.created_at ? `<span class="entry-created">创建 ${esc(fmtCreatedMinute(e.created_at))}</span>` : ''}
      ${notesPreview}
    </div>`);
  const tags = Array.isArray(e.tags) ? e.tags : [];
  if (tags.length) {
    main.insertAdjacentHTML('beforeend',
      `<div class="entry-tags">${tags.map((t) => `<span class="entry-tag">${esc(t)}</span>`).join('')}</div>`);
  }
  const batchNote = State.currentBatch?.entry_notes?.[e.id];
  if (batchNote) {
    main.insertAdjacentHTML('beforeend', `<div class="batch-entry-note" data-tooltip-overflow="${esc(batchNote)}">${iconNote(12)}${esc(batchNote)}</div>`);
  }
  const hubCardNote = HubUI.cardNoteHtml(e);
  if (hubCardNote) main.insertAdjacentHTML('beforeend', hubCardNote);

  const right = el('div', 'entry-right');
  const hasRoles = !!e.material_roles?.length;
  // 付款 / 查验由方案的快捷操作决定；实物图沿用"必需或已有才显示"。旧数据没有方案时按内置四类处理。
  const quickRole = (roleId) => {
    if (!hasRoles) return true;
    const role = entryMaterialRole(e, roleId);
    return !!role && role.presentation !== 'hidden' && !!role.quick_action;
  };
  const roleRequired = (roleId) => {
    const role = entryMaterialRole(e, roleId);
    if (!role) return false;
    return typeof role.required === 'boolean'
      ? role.required
      : ((role.min_count || 0) > 0 || (e.diagnostics || []).some((d) => ['MATERIAL_REQUIRED', 'RULE_MATERIAL_REQUIRED'].includes(d.code) && d.target === roleId));
  };
  const paidRequired = typeof e.paid_required === 'boolean'
    ? e.paid_required
    : (e.diagnostics || []).some((d) => d.code === 'RULE_FIELD_REQUIRED' && ['entry.paid_amount', 'invoice.paid_amount'].includes(d.target));
  const physicalRole = entryMaterialRole(e, 'physical_image');
  const showPhysicalAction = hasRoles
    ? !!physicalRole && physicalRole.presentation !== 'hidden'
      && (!!e.has_physical || !!physicalRole.quick_action || (typeof physicalRole.required === 'boolean' ? physicalRole.required : physicalRole.min_count > 0))
    : (State.materialRequirements.physical_image || e.has_physical);
  // 详情和材料共用操作网格，按实际数量排齐；按钮文案随卡片宽度收短。
  const detailAction = '<button class="entry-detail-action" data-card-action="detail" aria-label="打开详情" data-tooltip="打开详情">' +
    '<span class="detail-label-full">打开详情</span><span class="detail-label-short">详情</span></button>';
  const hubApproveAction = typeof HubUI !== 'undefined' && typeof HubUI.canQuickApprove === 'function' && HubUI.canQuickApprove(e)
    ? '<button class="entry-hub-approve-action" data-card-action="hub-approve" aria-label="审核通过并锁定" data-tooltip="审核通过并锁定（通过后队员不可修改，管理员可恢复待审核）">' +
      '<span class="detail-label-full">审核通过</span><span class="detail-label-short">通过</span></button>'
    : '';
  const hubReturnAction = typeof HubUI !== 'undefined' && typeof HubUI.canQuickReturn === 'function' && HubUI.canQuickReturn(e)
    ? '<button class="entry-hub-return-action" data-card-action="hub-return" aria-label="退回修改" data-tooltip="退回给队员修改并填写原因">' +
      '<span class="detail-label-full">退回修改</span><span class="detail-label-short">退回</span></button>'
    : '';
  const paymentCount = Number(e.attachment_types?.payment_screenshot || 0);
  const paymentActionLabel = paymentCount > 1
    ? `付款<span class="payment-count">×${paymentCount}</span>`
    : '付款';
  const onlineVerify = verificationVisible(e) && !railway;
  const inspectionBadge = inspectionCardBadge(e);
  const commonActions = [
    actionBtn('invoice', '发票', e.has_invoice, e.has_invoice ? '左键补充发票 PDF；右键打开已有材料' : '添加发票 PDF'),
    (!railway || paidRequired || paidDiff)
      ? actionBtn('paid', '实付', !!paidCur, paidCur ? '已填写实付金额；点击修改' : '填写实付金额')
      : '',
    (quickRole('payment_screenshot') && (!railway || roleRequired('payment_screenshot') || e.has_payment))
      ? actionBtn('pay', paymentActionLabel, e.has_payment, e.has_payment ? `已有 ${paymentCount} 张付款截图；左键继续添加，右键打开最近一张` : '添加付款截图')
      : '',
    (quickRole('inspection_pdf') && (!railway || roleRequired('inspection_pdf') || e.has_inspection))
      ? actionBtn('inspect', `查验${inspectionBadge.html}`, e.has_inspection,
        (inspectionBadge.tip ? `${inspectionBadge.tip}。` : '') + (onlineVerify
          ? (e.has_inspection ? '左键重新查验或补充；右键打开已有查验单' : '打开官网查验并自动归档 PDF')
          : (e.has_inspection ? '左键补充查验单 PDF；右键打开已有查验单' : '添加查验单 PDF')))
      : '',
    AdapterUI.cardActions(e),
  ].join('');
  const physicalAction = actionBtn('physical', '实物', e.has_physical, e.has_physical ? '左键继续添加实物图；右键打开已有实物图' : '添加实物图');
  right.innerHTML = `
    <div class="entry-total">${fmtMoney(e.total)}</div>
    ${paidDiff ? `<div class="entry-paid diff">实付 <b>${fmtMoney(paidCur)}</b><span>差异</span></div>` : ''}
    <div class="entry-inline-actions with-detail">${detailAction}${hubApproveAction}${hubReturnAction}${commonActions}${showPhysicalAction ? physicalAction : ''}</div>`;
  right.querySelectorAll('[data-card-action]').forEach((b) => {
    b.onclick = async (ev) => {
      ev.stopPropagation();
      if (ev.detail > 1) { ev.preventDefault(); return; }
      const action = b.dataset.cardAction;
      if (action === 'detail') { await openEntryDetail(e.id); return; }
      if (reimbLocked) {
        toast('已报销封口，如需调整请先撤回已报销', 'err');
        return;
      }
      if (action === 'hub-approve') await HubUI.quickApproveEntry(e, { button: b });
      else if (action === 'hub-return') await HubUI.openReturnDialog(e);
      else if (action === 'invoice') await quickAddAttachment(e.id, 'invoice_pdf');
      else if (action === 'paid') await quickPaidFlow(e);
      else if (action === 'pay') await quickAddAttachment(e.id, 'payment_screenshot');
      else if (action === 'physical') await quickAddAttachment(e.id, 'physical_image');
      else if (action === 'inspect') await (onlineVerify ? onlineVerificationFlow(e.id) : quickAddAttachment(e.id, 'inspection_pdf'));
    };
    if (['invoice', 'pay', 'physical', 'inspect'].includes(b.dataset.cardAction)) {
      b.oncontextmenu = async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        await openCardAttachment(e, b.dataset.cardAction);
      };
    }
    b.ondblclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
  });

  main.querySelector('[data-card-owner]')?.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (reimbLocked) { toast('已报销封口，如需调整请先撤回已报销', 'err'); return; }
    changeSelectionProfile([e.id], e.profile_id);
  });
  main.querySelector('[data-card-ocr]')?.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    openEntryDetail(e.id);
  });
  main.querySelector('[data-card-check]')?.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const rect = ev.currentTarget.getBoundingClientRect();
    openCheckMenu(rect.left, rect.bottom + 4, e);
  });
  main.querySelectorAll('[data-card-batch]').forEach((badge) => {
    badge.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (reimbLocked) { toast('已报销封口，如需调整请先撤回已报销', 'err'); return; }
      openEntryBatchFlow(e);
    });
  });

  AdapterUI.bindCardActions(right,e);
  if (reimbLocked) {
    right.addEventListener('click', (ev) => {
      const btn = ev.target instanceof Element ? ev.target.closest('[data-card-action]') : null;
      if (!btn || btn.dataset.cardAction === 'detail') return;
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      toast('已报销封口，如需调整请先撤回已报销', 'err');
    }, true);
  }
  card.append(main, right);
  // Tab 在卡片之间移动（见 stepEntryTab），卡片里的按钮不进 Tab 顺序；
  // 键盘操作这些按钮的功能走 Enter 打开的详情，或菜单键打开的条目菜单。
  card.querySelectorAll('button').forEach((button) => { button.tabIndex = -1; });
  card.onclick = (ev) => {
    syncEntryCardFocus(card);
    card.focus({ preventScroll: true });
    selectEntryFromCard(e.id, ev.shiftKey);
  };
  card.onfocus = () => syncEntryCardFocus(card);
  card.onblur = () => card.classList.remove('detail-return-focus');
  card.onkeydown = (ev) => handleEntryCardKeydown(ev, e);
  card.oncontextmenu = (ev) => {
    ev.preventDefault();
    openEntryMenu(ev.clientX, ev.clientY, e);
  };
  card.ondragover = (ev) => {
    ev.preventDefault();
    card.classList.add('card-dragging');
  };
  card.ondragleave = () => card.classList.remove('card-dragging');
  card.ondrop = async (ev) => {
    // 不拦截冒泡：原生层的拖放监听挂在 document 上，靠它拿到文件的真实路径；
    // 全局的 drop 处理对卡片内的落点会自行跳过。
    ev.preventDefault();
    card.classList.remove('card-dragging');
    if (reimbLocked) {
      toast('该条目所属批次已报销封口，如需补充材料请先撤回已报销', 'err');
      return;
    }
    const progress = taskProgress('正在读取拖入材料…');
    try {
      const added = await addDroppedMaterialFiles(e.id, [...(ev.dataTransfer?.files || [])], progress);
      if (added) {
        progress.update('正在刷新条目状态…');
        await refreshEntries();
        toast('材料已添加', 'ok');
      }
    } catch (err) { toast(err.message, 'err'); }
    finally { progress.close(); }
  };
  const position = entryCardPositions.get(e.id);
  if (position === undefined) {
    entryCardPositions.set(e.id, entryCardOrder.length);
    entryCardOrder.push(card);
  } else entryCardOrder[position] = card;
  entryCardNodes.set(e.id, card);
  return card;
}

// 卡片的抬头提示；不在方案抬头列表里时注明（工具栏筛选也有对应的提示点）。
function entryTitleTooltip(entry) {
  const name = entry.title || '';
  if (!name) return '抬头：未填写';
  const configured = !!entry.title_profile || State.titleProfiles.some((title) => title.name === name);
  return configured ? `抬头：${name}` : `抬头：${name}（方案里没有这个抬头）`;
}

function itemCardLabel(entry) {
  if (typeof RailwayUI !== 'undefined' && RailwayUI.isRailway(entry)) return `${RailwayUI.route(entry)}，乘车人 ${RailwayUI.facts(entry).passenger_name || '未识别'}，发票号 ${entry.invoice_no || '无'}`;
  const fields = entry.fields || {};
  const actual = fields.actual_item_name?.current;
  const item = actual || entry.items?.[0]?.actual_name || entry.items?.[0]?.name || '未填物资名称';
  return `${item}，${entry.seller || '未识别销售方'}，发票号 ${entry.invoice_no || '无'}`;
}

function entryCards() {
  return State.groupBy === 'none' ? entryCardOrder : entryCardOrder.filter(
    (card) => !entrySelectionGroups.get(card.dataset.entryId)?.collapsed
  );
}

function syncEntryCardFocus(card) {
  if (!card || entrySelectionGroups.get(card.dataset.entryId)?.collapsed || card === focusedEntryCard) return;
  if (focusedEntryCard) focusedEntryCard.tabIndex = -1;
  focusedEntryCard = card;
  State.focusedEntryId = card.dataset.entryId;
  card.tabIndex = 0;
}

function focusEntryCard(entryId, scroll = true) {
  const card = entryCardNodes.get(entryId);
  if (!card || entrySelectionGroups.get(entryId)?.collapsed) return;
  syncEntryCardFocus(card);
  card.focus({ preventScroll: true });
  if (scroll) card.scrollIntoView({ block: 'nearest' });
}

function restoreEntryDetailFocus(entryId, scroll = true) {
  const card = entryCardNodes.get(entryId);
  if (!card?.isConnected || $('#modalRoot')?.lastChild || entrySelectionGroups.get(entryId)?.collapsed) return;
  // 鼠标关闭弹窗时 :focus-visible 不一定生效，明确标记最后查看的卡片。
  card.classList.add('detail-return-focus');
  focusEntryCard(entryId, scroll);
}

function moveEntryFocus(currentId, targetIndex, extendSelection) {
  const cards = entryCards();
  if (!cards.length) return;
  const bounded = Math.max(0, Math.min(cards.length - 1, targetIndex));
  const targetId = cards[bounded].dataset.entryId;
  if (extendSelection) {
    if (!State.lastSelectedId) State.lastSelectedId = currentId;
    toggleSelect(targetId, true);
  }
  focusEntryCard(targetId);
}

// Tab / Shift+Tab 跳过折叠卡片，分组标题的选择和展开按钮也各算一站；
// 走到头就交给浏览器，焦点离开列表。
function stepEntryTab(ev) {
  if (ev.key !== 'Tab' || ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const from = ev.target.closest?.('.entry-card, .group-sel, .group-toggle');
  if (!from) return;
  const stops = [...$('#entryList').querySelectorAll('.entry-card, .group-sel, .group-toggle')]
    .filter((node) => !entrySelectionGroups.get(node.dataset.entryId)?.collapsed);
  const next = stops[stops.indexOf(from) + (ev.shiftKey ? -1 : 1)];
  if (!next) return;
  ev.preventDefault();
  if (next.classList.contains('entry-card')) focusEntryCard(next.dataset.entryId);
  else next.focus();
}

function handleEntryCardKeydown(ev, entry) {
  if (ev.target !== ev.currentTarget) return;
  const cards = entryCards();
  const index = State.groupBy === 'none' ? entryCardPositions.get(entry.id) : cards.indexOf(ev.currentTarget);
  const key = ev.key;
  let targetIndex = null;
  if (key === 'ArrowDown' || key === 'ArrowRight') targetIndex = index + 1;
  else if (key === 'ArrowUp' || key === 'ArrowLeft') targetIndex = index - 1;
  else if (key === 'Home') targetIndex = 0;
  else if (key === 'End') targetIndex = cards.length - 1;
  else if (key === 'PageDown') targetIndex = index + 5;
  else if (key === 'PageUp') targetIndex = index - 5;

  if (targetIndex != null) {
    ev.preventDefault();
    moveEntryFocus(entry.id, targetIndex, ev.shiftKey);
    return;
  }
  if (key === ' ' || key === 'Spacebar') {
    ev.preventDefault();
    toggleSelect(entry.id, ev.shiftKey);
    focusEntryCard(entry.id, false);
  } else if (key === 'Enter') {
    ev.preventDefault();
    openEntryDetail(entry.id);
  } else if ((ev.metaKey || ev.ctrlKey) && key.toLowerCase() === 'a') {
    ev.preventDefault();
    ev.stopPropagation();
    selectAllVisible().then(() => focusEntryCard(entry.id, false));
  } else if (key === 'Escape' && State.selected.size) {
    ev.preventDefault();
    ev.stopPropagation();
    clearEntrySelection();
    focusEntryCard(entry.id, false);
  } else if (key === 'ContextMenu' || (ev.shiftKey && key === 'F10')) {
    ev.preventDefault();
    const rect = ev.currentTarget.getBoundingClientRect();
    openEntryMenu(rect.left + 24, rect.top + 24, entry, { keyboard: true });
  }
}

function sameMoney(a, b) {
  const x = Number(a);
  const y = Number(b);
  if (!isFinite(x) || !isFinite(y)) return String(a || '') === String(b || '');
  return Math.round(x * 100) === Math.round(y * 100);
}

function entryHasPaidDifference(entry) {
  const paid = entry?.fields?.paid_amount?.current;
  return !!String(paid ?? '').trim() && !sameMoney(paid, entry?.total);
}

function entryHasManualChanges(entry) {
  return !!entry?.modified_fields?.length;
}

// 识别提醒在库里用「；」分隔；显示时逐条分行，去掉类别标记。条目上的提醒由后端拆好（check_lines），
// 这里只给导入预览这类还没落库的校验结果用。
function checkMessageLines(message) {
  return String(message || '').split('；').map((part) => part.trim()).filter(Boolean)
    .map((part) => part.replace(/^\[(?:发票金额|发票信息|抬头税号|付款截图识别|查验单)\]\s*/, ''));
}

// 卡片上的校验标记：识别提醒写出类别，点开可逐条核对；全部核对过后不占卡片视觉。
// 严重问题照旧，只显示不可点。
function entryCheckBadge(e) {
  if (!e.check_status || e.check_status === 'pass') return '';
  const lines = e.check_lines || [];
  if (e.check_status === 'warning') {
    const open = e.check_open || [];
    if (!open.length) return '';
    const describe = (line) => `${CHECK_CATEGORY_LABEL[line.category] || '其他'}：${line.text}`;
    const labelOf = (id) => (id === 'other' ? '识别提醒' : CHECK_CATEGORY_LABEL[id]);
    const label = open.length === 1 ? labelOf(open[0]) : `${labelOf(open[0])}等 ${open.length} 类`;
    const pending = lines.filter((line) => !line.reviewed).map(describe);
    const tooltip = ['识别提醒', ...pending, lines.length ? '点击逐条核对' : ''].filter(Boolean).join('\n');
    return `<button type="button" class="badge warning badge-action" data-card-check data-tooltip="${esc(tooltip)}">${esc(label)}</button>`;
  }
  const tooltip = lines.map((line) => line.text).join('\n');
  return `<span class="badge ${e.check_status}"${tooltip ? ` data-tooltip="${esc(tooltip)}"` : ''}>${CHECK_LABEL[e.check_status] || ''}</span>`;
}

// 待核对的按类别排在前面，已核对的排在后面；index 是在 check_lines 里的原位置。
function sortedCheckLines(e) {
  const order = Object.fromEntries(CHECK_CATEGORIES.map(([id], index) => [id, index]));
  return (e.check_lines || []).map((line, index) => ({ ...line, index }))
    .sort((a, b) => (a.reviewed - b.reviewed) || (order[a.category] - order[b.category]) || (a.index - b.index));
}

// 详情里的逐条提醒：待核对的在前，已核对的灰显在后，可撤销。严重问题的条目不能逐条核对。
function checkLinesHtml(e) {
  const lines = sortedCheckLines(e);
  if (!lines.length) return '';
  const reviewable = e.check_status === 'warning' && !isEntryReimbursed(e);
  const pending = lines.filter((line) => !line.reviewed);
  const rows = lines.map((line) => `
    <li class="check-line${line.reviewed ? ' reviewed' : ''}">
      <span class="check-line-cat">${esc(CHECK_CATEGORY_LABEL[line.category] || '其他')}</span>
      <span class="check-line-text">${esc(line.text)}</span>
      ${reviewable ? (line.reviewed
        ? `<span class="check-line-state">已核对</span><button type="button" class="link-btn" data-check-review="${line.index}" data-reviewed="0">撤销</button>`
        : `<button type="button" class="link-btn" data-check-review="${line.index}" data-reviewed="1" title="核对过、没有问题时点这里，这条提醒不再列入「识别提醒」">标为已核对</button>`) : ''}
    </li>`).join('');
  const all = reviewable && pending.length > 1
    ? `<button type="button" class="link-btn check-review-all" data-check-review-all>全部标为已核对</button>` : '';
  return `<div class="hint warn compact-hint check-lines-block"><ul class="check-lines">${rows}</ul>${all}</div>`;
}

// 详情里核对或撤销提醒：就地刷新提醒块和标题标记，不重开详情，便于连续核对几条。
function bindCheckLineActions(body, entryId, lines) {
  const run = async (texts, reviewed) => {
    try {
      const detail = await Api.reviewCheckLines(entryId, texts, reviewed, State.currentProfileId);
      const block = body.querySelector('[data-check-block]');
      if (block) block.innerHTML = checkLinesHtml(detail);
      const badge = body.querySelector('[data-detail-check-badge]');
      if (badge) badge.innerHTML = detailCheckBadge(detail);
      bindCheckLineActions(body, entryId, detail.check_lines || []);
      await syncEntryAfterChange(entryId, { affectsStatus: true }, detail);
    } catch (err) { toast(err.message, 'err'); }
  };
  const block = body.querySelector('[data-check-block]');
  if (!block) return;
  block.querySelectorAll('[data-check-review]').forEach((button) => {
    button.onclick = () => {
      const line = lines[Number(button.dataset.checkReview)];
      if (line) run([line.text], button.dataset.reviewed === '1');
    };
  });
  const all = block.querySelector('[data-check-review-all]');
  if (all) all.onclick = () => run(lines.filter((line) => !line.reviewed).map((line) => line.text), true);
}

function detailCheckBadge(e) {
  if (!e.check_status || e.check_status === 'pass') return '';
  if (e.check_status === 'warning' && !(e.check_open || []).length) return '';
  return `<span class="badge ${e.check_status}">${CHECK_LABEL[e.check_status]}</span>`;
}

function entryModifiedTooltip(entry) {
  const fields = entry?.fields || {};
  const changes = [];
  for (const key of entry?.modified_fields || []) {
    const row = fields[key];
    const label = historyFieldLabel(key);
    if (row) {
      const before = key === 'paid_amount' ? fmtMoney(row.origin) : String(row.origin || '空');
      const after = key === 'paid_amount' ? fmtMoney(row.current) : String(row.current || '空');
      changes.push(`${label}：“${before}”→“${after}”`);
    } else {
      const current = entry[key];
      changes.push(current && typeof current !== 'object' ? `${label}人工修改，当前为“${current}”` : `${label}人工修改`);
    }
  }
  return changes.length ? `已修改：${changes.join('\n')}` : '当前保留人工修改结果，详情中可查看修改记录';
}

function toggleEntryGroup(group) {
  group.collapsed = !group.collapsed;
  if (group.collapsed) collapsedEntryGroups.add(group.collapseKey);
  else collapsedEntryGroups.delete(group.collapseKey);
  group.content.hidden = group.collapsed;
  group.toggle.setAttribute('aria-expanded', String(!group.collapsed));
  if (group.collapsed && group.items.some((entry) => entry.id === State.lastSelectedId)) {
    State.lastSelectedId = null;
  }
  if (group.collapsed && group.items.some((entry) => entry.id === State.focusedEntryId)) {
    if (focusedEntryCard) focusedEntryCard.tabIndex = -1;
    focusedEntryCard = null;
    State.focusedEntryId = null;
  }
  if (!focusedEntryCard) syncEntryCardFocus(entryCards()[0]);
}

// 每组独占整行的小标题，卡片放在各自的网格里，折叠不改变选择。
function entryGroupKey(entry) {
  if (State.groupBy === 'passenger') {
    if (!RailwayUI.isRailway(entry)) return 'railway:nonrailway';
    // 与筛选、下拉选项同样去掉首尾空白，避免同名乘车人被拆成两组。
    const name = (RailwayUI.facts(entry).passenger_name || '').trim();
    return name ? 'passenger:' + JSON.stringify(name) : 'railway:missing';
  }
  if (State.groupBy === 'corridor') return RailwayUI.corridorKey(entry);
  if (State.groupBy === 'tag') {
    return JSON.stringify([...new Set(entry.tags || [])].sort((a, b) => a.localeCompare(b, 'zh-CN')));
  }
  return State.groupBy === 'profile'
    ? (State.profileById[entry.profile_id]?.name || '未知报账人')
    : (entry.title || '未标注抬头');
}

// 分组的显示名；铁路分组把未知项和普通发票单独成组。
function entryGroupName(key) {
  if (State.groupBy === 'passenger') {
    return key === 'railway:nonrailway' ? '非铁路发票'
      : key === 'railway:missing' ? '未识别乘车人' : JSON.parse(key.slice('passenger:'.length));
  }
  if (State.groupBy === 'corridor') return RailwayUI.corridorLabel(key);
  if (State.groupBy === 'tag') return JSON.parse(key).join('、') || '未打标签';
  return key;
}

function entryGroupRank(key) {
  return key === 'railway:nonrailway' ? 2 : key === 'railway:missing' || key === 'railway:nocity' ? 1 : 0;
}

function entryGroupMeta(items) {
  const total = items.reduce((s, e) => s + Math.round((Number(e.total) || 0) * 100), 0) / 100;
  const ready = items.filter((e) => (e.completeness?.ready)).length;
  const fees = typeof RailwayUI !== 'undefined' ? items.filter(e => RailwayUI.isRailway(e) && RailwayUI.facts(e).business_type === 'refund') : [];
  return `<b>${items.length}</b> 条 · 合计 <b>${fmtMoney(total)}</b> · 齐备 ${ready}/${items.length}${fees.length ? ` · 含 ${fees.length} 笔退票费` : ''}`;
}

function renderGroupedEntries(list) {
  const groups = new Map();
  State.entries.forEach((e) => {
    const k = entryGroupKey(e);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e);
  });

  const railwayGrouping = State.groupBy === 'passenger' || State.groupBy === 'corridor';
  // 未知项排在方向组之后，普通发票最后；方向组之间按组名排序，去程与返程自然排在一起。
  [...groups.entries()].sort(([a], [b]) => {
    if (!railwayGrouping) return 0;
    const byRank = entryGroupRank(a) - entryGroupRank(b);
    return byRank || (State.groupBy === 'corridor'
      ? entryGroupName(a).localeCompare(entryGroupName(b), 'zh-CN') : 0);
  }).forEach(([key, items]) => {
    const name = entryGroupName(key);
    const selectedCount = items.filter((e) => State.selected.has(e.id)).length;
    const tcls = State.groupBy === 'title' ? (TITLE_CLASS[name] || '') : '';

    const section = el('section', 'entry-group');
    const content = el('div', 'entry-group-cards');
    content.id = `entryGroup${groups.size}-${entrySelectionGroups.size}`;
    const collapseKey = JSON.stringify([activeBatchId(), State.groupBy, key]);
    const collapsed = collapsedEntryGroups.has(collapseKey);
    content.hidden = collapsed;
    const head = el('div', 'group-head' + (tcls ? ' ' + tcls : ''));
    head.innerHTML = `
      <button type="button" class="group-sel" role="checkbox" aria-checked="${selectedCount === items.length ? 'true' : selectedCount ? 'mixed' : 'false'}" aria-label="选择${esc(name)}这组" title="选中/取消这组">${selectedCount === items.length ? '✓' : selectedCount ? '−' : ''}</button>
      <button type="button" class="group-toggle" aria-expanded="${!collapsed}" aria-controls="${content.id}">
        <span class="group-name" title="${esc(name)}">${esc(name)}</span>
        <span class="group-meta">${entryGroupMeta(items)}</span>
      </button>`;
    // items 与单卡刷新共用：分组不变时只替换卡片并更新这一组的合计。
    const group = { key, items, meta: head.querySelector('.group-meta'),
      button: head.querySelector('.group-sel'), toggle: head.querySelector('.group-toggle'),
      content, collapseKey, collapsed, size: items.length, selectedCount };
    items.forEach((e) => entrySelectionGroups.set(e.id, group));
    group.button.onclick = () => {
      if (group.selectedCount === group.size) items.forEach((e) => State.selected.delete(e.id));
      else items.forEach((e) => State.selected.add(e.id));
      syncVisibleSelectionState(items.map((e) => e.id));
    };
    group.toggle.onclick = () => toggleEntryGroup(group);
    section.append(head, content);
    list.appendChild(section);
    items.forEach((e) => content.appendChild(entryCard(e)));
  });
}

function renderEmptyState() {
  const hasFilter = hasAnyFilter();
  // 批次栏聚焦（含「已归档」）本身不算普通筛选；只有搜索/状态/日期等条件才应显示“没有匹配”。
  const hasNonBatchFilter = !!(
    $('#filterCheck').value || $('#filterProfile').value ||
    $('#filterTitle').value || $('#filterKeyword').value || $('#filterAmountMin').value ||
    $('#filterAmountMax').value || $('#filterDateFrom').value || $('#filterDateTo').value ||
    State.tagFilter || State.notesFilter || State.paymentCountFilter || State.quickView !== 'all' ||
    (typeof RailwayUI !== 'undefined' && RailwayUI.active())
  );
  const hasArchivedEntries = State.batches.some((batch) => batch.archived && (batch.stats?.count || 0) > 0);
  const illus = $('#emptyIllus');
  if (inArchivedShelf()) {
    if (hasNonBatchFilter) {
      illus.innerHTML = `<svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="21" cy="21" r="13"/><path d="m31 31 7 7M16 21h10M21 16v10"/></svg>`;
      $('#emptyTitle').textContent = '没有匹配的条目';
      $('#emptySub').textContent = '清掉一些筛选，或换个关键词、抬头。';
      $('#emptyNew').textContent = '清空筛选';
      $('#emptyNew').onclick = () => clearAllFilters();
    } else {
      illus.innerHTML = `<svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17h34v24H7z"/><path d="M5 11h38v6H5zM18 25h12"/></svg>`;
      $('#emptyTitle').textContent = '还没有归档条目';
      $('#emptySub').textContent = '批次归档后，其中的条目会放在这里。';
      $('#emptyNew').textContent = '返回在办';
      $('#emptyNew').onclick = () => focusBatch('');
    }
  } else if (!hasFilter && hasArchivedEntries) {
    illus.innerHTML = `<svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17h34v24H7z"/><path d="M5 11h38v6H5zM18 25h12"/></svg>`;
    $('#emptyTitle').textContent = '在办没有条目';
    $('#emptySub').textContent = '当前要处理的条目都已完成批次并归档；可到「已归档」查看或恢复。';
    $('#emptyNew').textContent = '查看已归档';
    $('#emptyNew').onclick = () => focusBatch(ARCHIVED_BATCH_ID);
  } else if (State.quickView === 'warning' && !State.checkCategory && State.checkCategoryCounts?.reviewed) {
    illus.innerHTML = `<svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="24" cy="24" r="16"/><path d="m16.5 24.5 5 5 10-11"/></svg>`;
    $('#emptyTitle').textContent = '提醒都已核对';
    $('#emptySub').textContent = '核对过的条目在「已核对」里，可以随时撤销。';
    $('#emptyNew').textContent = '查看已核对';
    $('#emptyNew').onclick = () => setQuickView('warning', 'reviewed');
  } else if (hasFilter) {
    illus.innerHTML = `<svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="21" cy="21" r="13"/><path d="m31 31 7 7M16 21h10M21 16v10"/></svg>`;
    $('#emptyTitle').textContent = '没有匹配的条目';
    $('#emptySub').textContent = '清掉一些筛选，或换个关键词、抬头。';
    $('#emptyNew').textContent = '清空筛选';
    $('#emptyNew').onclick = () => clearAllFilters();
  } else {
    illus.innerHTML = `<svg viewBox="0 0 48 48" width="42" height="42" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14h22l6 6v22a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V16a2 2 0 0 1 2-2z"/><path d="M31 14v6h6M14 26h16M14 32h12M14 38h8"/><path d="M9 14l3-5h18l3 5" opacity=".6"/></svg>`;
    $('#emptyTitle').textContent = '还没有报账条目';
    $('#emptySub').textContent = '上传一张发票，开始整理报账凭证。';
    $('#emptyNew').textContent = '新建第一条';
    $('#emptyNew').onclick = () => openNewEntry();
  }
  const emptyBox = $('#emptyState');
  emptyBox.querySelector('.archived-match-bar')?.remove();
  const archivedBar = buildArchivedMatchBar(State.archivedSearchMatches, { inEmpty: true });
  if (archivedBar) emptyBox.appendChild(archivedBar);
}

function syncGroupingControls() {
  const labels = { title: '抬头', profile: '报账人', tag: '标签' };
  $$('[data-group-by]').forEach((button) => {
    const active = State.groupBy === button.dataset.groupBy;
    const action = `${active ? '取消' : ''}按${labels[button.dataset.groupBy]}分组`;
    button.setAttribute('aria-pressed', String(active));
    button.setAttribute('aria-label', action);
    button.dataset.tooltip = `点击${action}；右侧下拉框用于筛选`;
  });
}

function setEntryGrouping(mode, { persist = true } = {}) {
  if (!VIEW_GROUP_BY_MODES.includes(mode)) return;
  State.groupBy = mode;
  // 只有用户自己切换分组时才算显式选择，之后不再被默认规则覆盖。
  if (persist) {
    State.groupByExplicit = true;
    persistViewPreference(VIEW_GROUP_BY_KEY, mode);
    persistViewPreference(VIEW_GROUP_BY_EXPLICIT_KEY, '1');
  }
  syncGroupingControls();
  if (typeof RailwayUI !== 'undefined') RailwayUI.syncControls();
  // 只按报账人分组时即使只有一个报账人也保留筛选下拉，方便直接取消该分组。
  setProfileChipHidden(State.profiles);
  renderEntries();
}

function toggleEntryGrouping(mode) {
  setEntryGrouping(State.groupBy === mode ? 'none' : mode);
}

function syncFilterControlStates() {
  $('#filterKeyword')?.closest('.search')
    ?.classList.toggle('is-filtered', !!$('#filterKeyword')?.value);

  ['filterTitle', 'filterProfile', 'filterTag', 'filterHubReview'].forEach((id) => {
    const control = $('#' + id);
    control?.closest('.chip-select')?.classList.toggle('is-filtered', !!control.value);
  });
  syncGroupingControls();
  const dateRange = [$('#filterDateFrom')?.value || '', $('#filterDateTo')?.value || ''].join();
  $$('[data-date-range]').forEach((btn) => {
    btn.classList.toggle('active', dateRange === dateRangeOf(btn.dataset.dateRange).join());
  });

  const advancedGroups = [
    ['filterDateFrom', 'filterDateTo'],
    ['filterAmountMin', 'filterAmountMax'],
    ['filterCheck'],
    ['filterNotes'],
    ['filterPaymentCount'],
  ];
  let hasAdvancedFilter = !!$('#filterTrain')?.value;
  advancedGroups.forEach((ids) => {
    const filtered = ids.some((id) => !!$('#' + id)?.value);
    const field = $('#' + ids[0])?.closest('.adv-field');
    field?.classList.toggle('is-filtered', filtered);
    hasAdvancedFilter ||= filtered;
  });

  const toggle = $('#advancedToggle');
  toggle?.classList.toggle('is-filtered', hasAdvancedFilter);
  if (toggle) toggle.title = hasAdvancedFilter ? '已启用高级筛选' : '高级筛选';

  if (typeof RailwayUI !== 'undefined') RailwayUI.syncControls();
  const clearButton = $('#clearFilters');
  if (clearButton) clearButton.disabled = !hasAnyFilter();
}

function hasAnyFilter() {
  return !!($('#filterCheck').value || $('#filterProfile').value || $('#filterTitle').value ||
    $('#filterKeyword').value || $('#filterAmountMin').value || $('#filterAmountMax').value ||
    $('#filterDateFrom').value || $('#filterDateTo').value || $('#filterHubReview')?.value ||
    State.tagFilter || State.notesFilter || State.paymentCountFilter || State.batchFilter ||
    State.quickView !== 'all' || (typeof RailwayUI !== 'undefined' && RailwayUI.active()));
}

function updateQuickViewButtons() {
  $$('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === State.quickView));
}

function resetNonBatchFilters({ keepKeyword = false } = {}) {
  ['filterCheck', 'filterProfile', 'filterTitle', ...(keepKeyword ? [] : ['filterKeyword']), 'filterAmountMin', 'filterAmountMax', 'filterDateFrom', 'filterDateTo', 'filterTag', 'filterHubReview', 'filterNotes', 'filterPaymentCount'].forEach((id) => {
    const n = $('#' + id);
    if (n) n.value = '';
  });
  State.quickView = 'all';
  State.checkCategory = '';
  updateQuickViewButtons();
  State.activeTitle = '';
  if (typeof RailwayUI !== 'undefined') {
    const type = $('#filterInvoiceType'); if (type) type.value = '';
    RailwayUI.clearConditions();
  }
  State.tagFilter = '';
  State.notesFilter = '';
  State.paymentCountFilter = '';
  showSearchHintIfEmpty();
}

function setHubReviewFilter(reviewState = '') {
  const next = String(reviewState || '').trim();
  const select = $('#filterHubReview');
  if (select) select.value = next;
  if (State.quickView === 'hub_needs_fix' || State.quickView === 'hub_updated') {
    State.quickView = 'all';
    updateQuickViewButtons();
  }
  syncFilterControlStates();
  if (typeof HubUI !== 'undefined' && typeof HubUI.renderBatchBar === 'function') HubUI.renderBatchBar();
  return refreshEntries();
}

function setQuickView(v, checkCategory = '') {
  State.quickView = v || 'all';
  State.checkCategory = State.quickView === 'warning' ? checkCategory : '';
  // 「识别提醒」本身就是按校验结果筛选，再叠加高级里的校验条件只会互相覆盖。
  if (State.quickView === 'warning') $('#filterCheck').value = '';
  const select = $('#filterHubReview');
  if (select) {
    if (State.quickView === 'hub_needs_fix') select.value = 'needs_fix';
    else if (State.quickView === 'hub_updated') select.value = 'updated';
    else if (State.quickView === 'all' && (select.value === 'needs_fix' || select.value === 'updated')) select.value = '';
  }
  updateQuickViewButtons();
  syncFilterControlStates();
  if (typeof HubUI !== 'undefined' && typeof HubUI.renderBatchBar === 'function') HubUI.renderBatchBar();
  return refreshEntries();
}

function showSearchHintIfEmpty() {
  const hasText = !!$('#filterKeyword')?.value;
  const kb = $('#searchKbd');
  if (kb) kb.hidden = hasText;
  const clear = $('#searchClear');
  if (clear) clear.classList.toggle('hidden', !hasText);
}

// ------------------------------------------------------------------ 选择 / 批量
function toggleSelect(id, range) {
  selectEntryFromCard(id, range);
}

function selectEntryFromCard(id, range) {
  const changedIds = [];
  let selectedRange = false;
  if (range && State.lastSelectedId) {
    // 范围按屏幕上的卡片顺序计算；分组浏览时与数据顺序不同。
    const start = entryCardPositions.get(State.lastSelectedId);
    const end = entryCardPositions.get(id);
    if (start !== undefined && end !== undefined) {
      const [from, to] = start < end ? [start, end] : [end, start];
      for (let index = from; index <= to; index++) {
        const entryId = entryCardOrder[index].dataset.entryId;
        if (entrySelectionGroups.get(entryId)?.collapsed) continue;
        if (State.selected.has(entryId)) continue;
        State.selected.add(entryId);
        changedIds.push(entryId);
      }
      selectedRange = true;
    }
  }
  if (!selectedRange) {
    if (State.selected.has(id)) State.selected.delete(id);
    else State.selected.add(id);
    changedIds.push(id);
  }
  State.lastSelectedId = id;
  syncVisibleSelectionState(changedIds);
}

function syncVisibleSelectionState(changedIds = null) {
  const cards = changedIds
    ? changedIds.map((id) => entryCardNodes.get(id)).filter(Boolean)
    : entryCardNodes.values();
  const changedGroups = new Set();
  for (const card of cards) {
    const selected = State.selected.has(card.dataset.entryId);
    if (card.classList.contains('selected') === selected) continue;
    card.classList.toggle('selected', selected);
    card.setAttribute('aria-selected', selected ? 'true' : 'false');
    const group = entrySelectionGroups.get(card.dataset.entryId);
    if (group) {
      group.selectedCount += selected ? 1 : -1;
      changedGroups.add(group);
    }
  }
  for (const group of changedGroups) {
    const label = group.selectedCount === group.size ? '✓' : group.selectedCount ? '−' : '';
    if (group.button.textContent !== label) group.button.textContent = label;
    group.button.setAttribute('aria-checked', group.selectedCount === group.size ? 'true' : group.selectedCount ? 'mixed' : 'false');
  }
  updateSelectionBar();
}
async function selectAllVisible() {
  const changedIds = State.entries.filter((entry) => !State.selected.has(entry.id)).map((entry) => entry.id);
  State.entries.forEach((e) => State.selected.add(e.id));
  State.lastSelectedId = State.entries.length ? State.entries[State.entries.length - 1].id : null;
  syncVisibleSelectionState(changedIds);
}
function clearEntrySelection() {
  const restoreCardFocus = document.activeElement === $('#clearSelBtn');
  const changedIds = [...State.selected];
  State.selected.clear();
  State.lastSelectedId = null;
  syncVisibleSelectionState(changedIds);
  if (restoreCardFocus) focusEntryCard(State.focusedEntryId, false);
}
function toggleSelectAllVisible() {
  const allSelected = State.entries.length > 0 && State.entries.every((entry) => State.selected.has(entry.id));
  if (allSelected) {
    const ids = State.entries.map(entry => entry.id);
    ids.forEach(id => State.selected.delete(id));
    syncVisibleSelectionState(ids);
    return;
  }
  selectAllVisible();
}
// ------------------------------------------------------------------ 批次（运营组）
// 启动时先取一次批次列表用于校验恢复的批次视图，首次拉条目时直接复用。
let preloadedBatchListing = null;
async function loadBatches() {
  try {
    const result = await Api.listBatches(true);
    applyBatchListing(result);
    return result;
  } catch (e) {
    toast(`批次统计刷新失败：${e.message}`, 'err');
    return null;
  }
}

// 上次查看的批次可能已被删除；只保留仍存在的批次和「未进批次」「已归档」两个范围。
function validateRestoredBatchFilter() {
  const id = State.batchFilter;
  if (!id || id === UNBATCHED_BATCH_ID || id === ARCHIVED_BATCH_ID) return false;
  if (State.batches.some((batch) => batch.id === id)) return false;
  State.batchFilter = '';
  State.currentBatch = null;
  persistViewPreference(VIEW_BATCH_FILTER_KEY, '');
  renderBatchFolders();
  return true;
}

function applyBatchListing(result) {
  State.batches = Array.isArray(result) ? result : (result?.batches || []);
  State.unbatchedCount = Array.isArray(result) ? 0 : Number(result?.unbatched_count || 0);
  const current = State.batches.find((batch) => batch.id === State.currentBatch?.id);
  if (current) State.currentBatch = { ...State.currentBatch, ...current };
  if (typeof HubUI !== 'undefined' && typeof HubUI.syncFromBatches === 'function') HubUI.syncFromBatches(State.batches);
  renderBatchFolders();
}

let renderedBatchShelf = null;
let renderedBatchFilter = null;

function renderBatchFolders() {
  const wrap = $('#batchFolders');
  if (!wrap) return;
  const folders = State.batches.filter((b) => !b.archived);
  const archived = State.batches.filter((b) => b.archived);
  const shelf = inArchivedShelf();
  if (!folders.length && !archived.length && !State.batchFilter && !State.unbatchedCount) {
    wrap.innerHTML = '';
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');

  const scopeChip = (id, label, active) =>
    `<button type="button" class="batch-scope-btn${active ? ' active' : ''}" data-folder="${id}" role="tab" aria-selected="${active ? 'true' : 'false'}" title="${id === ARCHIVED_BATCH_ID ? '批次可通过右侧 ⋯ 归档' : '查看在办条目'}">` +
      `<span>${label}</span></button>`;
  const folderChip = (batch) => {
    const st = batch.stats || {};
    const reimbursed = isBatchReimbursed(batch);
    const reimbTip = reimbursed
      ? `已报销${batch.reimbursement_date ? ' · ' + batch.reimbursement_date : ''}${batch.reimbursement_note ? ' · ' + batch.reimbursement_note : ''}`
      : '';
    const reimbMark = reimbursed
      ? `<span class="batch-reimb-mark" title="${esc(reimbTip)}" aria-label="${esc(reimbTip)}">${uiIcon('checkCircle', 12)}</span>`
      : '';
    const meta = batch.archived
      ? ''
      : `${st.count || 0} 条${st.incomplete ? ` · <span class="miss">缺 ${st.incomplete}</span>` : ''}`;
    const hint = batch.archived ? '恢复到在办' : '通过菜单归档批次';
    return `<span class="batch-folder${batch.archived ? ' archived' : ''}${reimbursed ? ' reimbursed' : ''}${State.batchFilter === batch.id ? ' active' : ''}" data-folder="${esc(batch.id)}">
      <button type="button" class="folder-open"><span class="folder-title"><span data-tooltip-overflow="${esc(batch.name)}">${esc(batch.name)}</span>${typeof HubUI !== 'undefined' ? HubUI.batchIndicatorHtml(batch) : ''}${reimbMark}</span>${meta ? `<small>${meta}</small>` : ''}</button>
      ${batch.note ? `<span class="batch-folder-note" data-tooltip="批次备注：${esc(batch.note)}">${iconNote(11)}</span>` : ''}
      <button type="button" class="folder-menu" data-folder-menu="${esc(batch.id)}" title="${hint}" aria-label="批次菜单">${uiIcon('moreHorizontal', 14) || '⋯'}</button>
    </span>`;
  };

  let track = '';
  if (shelf) {
    track = archived.map(folderChip).join('');
  } else {
    const showUnbatched = folders.length > 0 || inUnbatchedView();
    track = `
      ${showUnbatched ? `<button type="button" class="batch-folder unbatched${inUnbatchedView() ? ' active' : ''}" data-folder="${UNBATCHED_BATCH_ID}">
        <span>未进批次</span><small>${State.unbatchedCount} 条</small>
      </button>` : ''}
      ${folders.map(folderChip).join('')}
      <button type="button" class="batch-folder new" id="folderNewBatch">新建批次</button>`;
  }
  // 重绘会换掉整条批次栏：同一范围内保留横向滚动位置，切换到别的批次时再把它滚进视野。
  const previousTrack = wrap.querySelector('.batch-folder-track');
  const keepScroll = previousTrack && renderedBatchShelf === shelf ? previousTrack.scrollLeft : 0;
  const revealActive = renderedBatchFilter !== State.batchFilter;
  renderedBatchShelf = shelf;
  renderedBatchFilter = State.batchFilter;
  wrap.innerHTML = `
    <div class="batch-scope" role="tablist" aria-label="报账批次视图">
      ${scopeChip('', '在办', !shelf)}
      ${scopeChip(ARCHIVED_BATCH_ID, '已归档', shelf)}
    </div>
    <span class="batch-scope-divider" aria-hidden="true"></span>
    <div class="batch-folder-track">${track}</div>`;

  wrap.querySelectorAll('[data-folder]').forEach((node) => {
    node.onclick = (ev) => {
      if (ev.target instanceof Element && ev.target.closest('[data-folder-menu]')) return;
      focusBatch(node.dataset.folder || '');
    };
    const batch = State.batches.find((b) => b.id === node.dataset.folder);
    if (batch) {
      node.oncontextmenu = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        openBatchMenu(ev.clientX, ev.clientY, batch);
      };
    }
  });
  wrap.querySelectorAll('[data-folder-menu]').forEach((btn) => {
    btn.onclick = (ev) => {
      ev.stopPropagation();
      const b = State.batches.find((x) => x.id === btn.dataset.folderMenu);
      if (!b) return;
      // 键盘触发的点击没有鼠标位置（detail 为 0），菜单贴在按钮下方。
      if (ev.detail === 0) {
        const rect = btn.getBoundingClientRect();
        openBatchMenu(rect.left, rect.bottom + 4, b, { keyboard: true });
      } else openBatchMenu(ev.clientX, ev.clientY, b);
    };
  });
  const scopeEl = wrap.querySelector('.batch-scope');
  if (scopeEl) {
    scopeEl.addEventListener('keydown', (ev) => {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
      const tabs = [...scopeEl.querySelectorAll('.batch-scope-btn')];
      const idx = tabs.indexOf(document.activeElement);
      if (idx < 0 || tabs.length < 2) return;
      ev.preventDefault();
      const next = tabs[(idx + (ev.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
      next.focus();
      next.click();
    });
  }
  const newBtn = $('#folderNewBatch');
  if (newBtn) newBtn.onclick = () => newBatchFlow();

  const trackNode = wrap.querySelector('.batch-folder-track');
  trackNode.scrollLeft = keepScroll;
  const active = revealActive && trackNode.querySelector('.batch-folder.active');
  if (active) {
    const t = trackNode.getBoundingClientRect(), c = active.getBoundingClientRect();
    if (c.left < t.left) trackNode.scrollLeft -= t.left - c.left + 8;
    else if (c.right > t.right) trackNode.scrollLeft += c.right - t.right + 8;
  }
  trackNode.querySelectorAll('.batch-folder[data-folder]:not(.unbatched)').forEach((chip) => {
    chip.addEventListener('pointerdown', (ev) => startBatchDrag(ev, trackNode, chip));
  });
  syncHorizontalScrollers();
}

// 按住批次左右拖动调整顺序（只在当前的「在办」或「已归档」范围内）；移动不到 5 像素仍算单击。
// 用指针事件而非 HTML 拖放，免得和拖入文件的处理互相干扰。
function startBatchDrag(downEvent, track, chip) {
  if (downEvent.button !== 0 || downEvent.pointerType === 'touch') return;
  if (downEvent.target instanceof Element && downEvent.target.closest('[data-folder-menu]')) return;
  const chips = () => [...track.querySelectorAll('.batch-folder[data-folder]:not(.unbatched)')];
  const before = chips().map((node) => node.dataset.folder);
  const grabOffset = downEvent.clientX - chip.getBoundingClientRect().left;
  let dragging = false;
  let lastX = downEvent.clientX;
  let frame = 0;

  const place = () => {
    chip.style.transform = '';
    const width = chip.getBoundingClientRect().width;
    const center = lastX - grabOffset + width / 2;
    const others = chips().filter((node) => node !== chip);
    const next = others.find((node) => {
      const r = node.getBoundingClientRect();
      return center < r.left + r.width / 2;
    });
    if (next) {
      if (chip.nextElementSibling !== next) track.insertBefore(chip, next);
    } else if (others.length && others[others.length - 1].nextElementSibling !== chip) {
      others[others.length - 1].after(chip);
    }
    chip.style.transform = `translateX(${lastX - grabOffset - chip.getBoundingClientRect().left}px)`;
  };
  // 指针停在批次栏两端附近时持续滚动，拖到看不见的位置也不必松手。
  const autoScroll = () => {
    const r = track.getBoundingClientRect();
    const step = lastX < r.left + 36 ? -10 : lastX > r.right - 36 ? 10 : 0;
    if (step) {
      const from = track.scrollLeft;
      track.scrollLeft += step;
      if (track.scrollLeft !== from) place();
    }
    frame = requestAnimationFrame(autoScroll);
  };
  const onMove = (ev) => {
    if (ev.pointerId !== downEvent.pointerId) return;
    lastX = ev.clientX;
    if (!dragging) {
      if (Math.abs(lastX - downEvent.clientX) < 5) return;
      dragging = true;
      try { chip.setPointerCapture(ev.pointerId); } catch (e) {}
      chip.classList.add('dragging');
      document.documentElement.classList.add('batch-dragging');
      frame = requestAnimationFrame(autoScroll);
    }
    place();
  };
  const finish = (ev) => {
    if (ev.pointerId !== downEvent.pointerId) return;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
    if (!dragging) return;
    cancelAnimationFrame(frame);
    chip.style.transform = '';
    chip.classList.remove('dragging');
    document.documentElement.classList.remove('batch-dragging');
    // 松手后浏览器还会补发一次单击，吞掉它，免得拖完顺手打开了这个批次。
    const swallow = (click) => { click.stopPropagation(); click.preventDefault(); };
    track.addEventListener('click', swallow, true);
    setTimeout(() => track.removeEventListener('click', swallow, true), 0);
    const after = chips().map((node) => node.dataset.folder);
    if (after.join('\n') !== before.join('\n')) saveBatchOrder(after);
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
}

async function saveBatchOrder(visibleIds) {
  const visible = new Set(visibleIds);
  const byId = new Map(State.batches.map((batch) => [batch.id, batch]));
  const order = [...visibleIds, ...State.batches.filter((batch) => !visible.has(batch.id)).map((batch) => batch.id)];
  State.batches = order.map((id) => byId.get(id)).filter(Boolean);
  try {
    const result = await Api.reorderBatches(order);
    State.batches = result.batches || State.batches;
    State.unbatchedCount = Number(result.unbatched_count || 0);
  } catch (e) {
    toast(e.message, 'err');
    await loadBatches();
    return;
  }
  renderBatchFolders();
}

function focusBatch(batchId) {
  const requested = batchId || '';
  if (requested && requested === State.batchFilter) {
    State.batchFilter = inArchivedShelf() ? ARCHIVED_BATCH_ID : '';
  } else {
    State.batchFilter = requested;
  }
  persistViewPreference(VIEW_BATCH_FILTER_KEY, State.batchFilter);
  State.currentBatch = null;
  State.hubScopeBatchId = '';
  State.hubScopeEntries = null;
  applyTitleOptions(State.batches.find((batch) => batch.id === actualBatchId()));
  syncFilterControlStates();
  State.selected.clear();
  State.lastSelectedId = null;
  renderBatchFolders();
  return refreshEntries();
}

function hasArchivedBatches() {
  return State.batches.some((batch) => batch.archived);
}

function openBatchMenu(x, y, b, options) {
  const menu = el('div', 'entry-context-menu');
  const item = (label, fn, { danger = false, icon = '', disabled = false, title = '' } = {}) => {
    const ico = icon ? uiIcon(icon, 14) : '';
    const cls = [danger ? 'danger' : '', disabled ? 'is-disabled' : ''].filter(Boolean).join(' ');
    const btn = el('button', cls, `${ico}<span>${esc(label)}</span>`);
    if (title) btn.title = title;
    if (disabled) btn.setAttribute('aria-disabled', 'true');
    btn.onclick = async () => { closeEntryMenu({ restoreFocus: true }); await fn(); };
    menu.appendChild(btn);
  };
  const sep = () => { const d = el('div', 'menu-sep'); d.setAttribute('role', 'separator'); menu.appendChild(d); };
  const reimbursed = isBatchReimbursed(b);
  const batchEntryIds = async () => {
    const detail = await Api.getBatch(b.id);
    const ids = detail?.entry_ids || [];
    if (!ids.length) toast('该批次中没有条目', 'err');
    return ids;
  };
  item('打开这批', () => focusBatch(b.id), { icon: 'folder' });
  item('编辑批次', () => renameBatchFlow(b), { icon: 'pencil' });
  item(reimbursed ? '报销状态 / 撤回…' : '标为已报销…', () => openBatchReimbursementDialog(b), { icon: reimbursed ? 'checkCircle' : 'wallet' });
  item('导出', async () => {
    try { const ids = await batchEntryIds(); if (ids.length) await doExport(ids); }
    catch (err) { toast(err.message, 'err'); }
  }, { icon: 'upload' });
  item('打印', async () => {
    try { const ids = await batchEntryIds(); if (ids.length) await openPrintDialog(ids); }
    catch (err) { toast(err.message, 'err'); }
  }, { icon: 'doc' });
  if (typeof HubUI !== 'undefined' && HubUI.isConnected()) {
    const shared = HubUI.batchInfo(b);
    if (shared) {
      if (shared.can_stop && typeof HubUI.stopBatchSync === 'function') {
        item(shared.stopping ? '正在停止…' : '停止同步', () => HubUI.stopBatchSync(b), { icon: 'stop' });
      } else if (shared.can_resume) {
        item('继续同步', () => HubUI.syncBatch(b), { icon: 'rotateCcw' });
      } else {
        item('立即同步', () => HubUI.syncBatch(b), { icon: 'rotateCcw' });
      }
      if (typeof HubUI.openBatchReport === 'function') {
        item('同步明细', () => HubUI.openBatchReport(b), { icon: 'list' });
      }
      item('核对共享变化', () => HubUI.openBatchChanges(b), { icon: 'cloud' });
      item('共享设置', () => HubUI.openBatchSharing(b), { icon: 'pencil' });
    } else {
      item('共享此批次', () => HubUI.openBatchSharing(b), { icon: 'cloud' });
    }
  }
  item(b.archived ? '恢复到在办' : '归档批次', () => archiveBatchFlow(b), { icon: b.archived ? 'rotateCcw' : 'archive' });
  sep();
  if (reimbursed) {
    item('删除批次', () => toast('请先撤回已报销再删除', 'err'), { danger: true, icon: 'trash', disabled: true, title: '请先撤回已报销再删除' });
  } else {
    item('删除批次', () => deleteBatchFlow(b), { danger: true, icon: 'trash' });
  }
  showContextMenu(menu, x, y, options);
}

async function deleteBatchFlow(batchSummary) {
  let batch;
  try {
    batch = await Api.getBatch(batchSummary.id);
  } catch (e) {
    toast(e.message, 'err');
    return;
  }
  if (!batch) {
    toast('批次不存在或已经删除', 'err');
    await loadBatches();
    return;
  }
  if (isBatchReimbursed(batch)) {
    toast('请先撤回已报销再删除', 'err');
    return;
  }
  const count = Number(batch.count || batch.entry_ids?.length || 0);
  const body = el('div', 'batch-delete-confirm');
  body.innerHTML = `
    <div class="batch-delete-copy">
      <b>${esc(batch.name)}</b>
      <p>${count ? `${count} 个条目会移到「未进批次」，条目及其材料会保留。` : '这个批次中没有条目。'}</p>
      ${batch.shared_batch ? '<p class="hub-inline-note">这里只删除本机批次。共享批次及已上传的条目会保留，需要撤回时请先在条目中操作。</p>' : ''}
    </div>
    ${count ? `<label class="batch-delete-option">
      <input type="checkbox" name="batchDeleteEntries"/>
      <span><b>同时永久删除条目</b><small>将删除 ${count} 个条目及其全部材料，此操作不可恢复。</small></span>
    </label>` : ''}`;
  const deleteBtn = mkBtn('删除批次', 'danger', async () => {
    const deleteEntries = !!body.querySelector('[name="batchDeleteEntries"]:checked');
    deleteBtn.disabled = true;
    try {
      const wasFocused = State.batchFilter === batch.id;
      const result = await Api.deleteBatch(batch.id, deleteEntries);
      m.close();
      State.selected.clear();
      await loadBatches();
      if (wasFocused) focusBatch(batch.archived && hasArchivedBatches() ? ARCHIVED_BATCH_ID : '');
      else await refreshEntries();
      const message = deleteEntries
        ? `批次及 ${result.deleted_entries || 0} 个条目已删除`
        : '批次已删除，条目已保留';
      toast(result.cleanup_warning || message, result.cleanup_warning ? 'err' : 'ok');
    } catch (e) {
      deleteBtn.disabled = false;
      toast(e.message, 'err');
    }
  });
  const m = modal({
    title: '删除批次',
    compact: true,
    body,
    footer: [mkBtn('取消', 'ghost', () => m.close()), deleteBtn],
  });
  const deleteEntriesToggle = body.querySelector('[name="batchDeleteEntries"]');
  const syncScope = () => {
    const deleteEntries = !!deleteEntriesToggle?.checked;
    deleteEntriesToggle?.closest('.batch-delete-option')?.classList.toggle('is-selected', deleteEntries);
    deleteBtn.textContent = deleteEntries ? '永久删除批次和条目' : '删除批次';
  };
  if (deleteEntriesToggle) deleteEntriesToggle.onchange = syncScope;
}

async function archiveBatchFlow(batch) {
  if (batch.archived) {
    try {
      await Api.archiveBatch(batch.id, false);
      await loadBatches();
      focusBatch(batch.id);
      toast(`「${batch.name}」已恢复到在办`, 'ok');
    } catch (e) { toast(e.message, 'err'); }
    return;
  }

  const stats = batch.stats || {};
  const body = el('div');
  body.innerHTML = `
    <div class="archive-confirm">
      <div class="archive-confirm-summary">
        <b>${esc(batch.name)}</b>
        <span>${Number(stats.count || 0)} 条 · ${fmtMoney(stats.total || 0)}${stats.incomplete ? ` · 缺 ${stats.incomplete}` : ' · 材料齐备'}</span>
      </div>
      ${stats.incomplete ? `<div class="archive-confirm-warning">仍有 ${stats.incomplete} 个条目材料未齐</div>` : ''}
      ${batch.note ? `<div class="archive-confirm-note"><b>批次备注</b><span>${esc(batch.note)}</span></div>` : ''}
    </div>`;
  const m = modal({
    title: '确认归档批次',
    compact: true,
    body,
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      mkBtn('确认归档', 'primary', async () => {
        try {
          await Api.archiveBatch(batch.id, true);
          m.close();
          await loadBatches();
          if (State.batchFilter === batch.id) focusBatch(batch.id);
          else await refreshEntries();
          toast(`已归档「${batch.name}」`, 'ok');
        } catch (e) { toast(e.message, 'err'); }
      }),
    ],
  });
}

async function renameBatchFlow(b) {
  const body = el('div');
  body.innerHTML = `
    <div class="form-row"><label>批次名称</label><input id="bName" value="${esc(b.name)}"/></div>
    <div class="form-row"><label>批次备注（可选）</label><textarea id="bNote" rows="3" style="width:100%;font-family:inherit;font-size:13px;padding:10px;border-radius:9px;border:1px solid var(--line);resize:vertical">${esc(b.note || '')}</textarea></div>`;
  if (!isBatchReimbursed(b)) {
    body.append(mkBtn('批次报账信息', 'ghost', () => AdapterUI.batchFields(b.id)));
  }
  const m = modal({
    title: '编辑批次', body,
    footer: [mkBtn('取消', 'ghost', () => m.close()), mkBtn('保存', 'primary', async () => {
      const name = body.querySelector('#bName').value.trim();
      if (!name) { toast('名称不能为空', 'err'); return; }
      try {
        await Api.updateBatch(b.id, { name, note: body.querySelector('#bNote').value });
        m.close(); await refreshEntries();
        toast('已保存', 'ok');
      } catch (e) { toast(e.message, 'err'); }
    })],
  });
  setTimeout(() => body.querySelector('#bName')?.focus(), 20);
}

let batchReimbursementOpening = false;
let batchReimbursementDialog = null;
async function openBatchReimbursementDialog(batchSummary) {
  if (batchReimbursementOpening || batchReimbursementDialog?.mask?.isConnected) return;
  batchReimbursementOpening = true;
  let batch = batchSummary;
  try {
    const fresh = await Api.getBatch(batchSummary.id);
    if (fresh) batch = fresh;
  } catch (e) {
    // 保留传入摘要作为兜底，不阻断查看历史或状态。
  } finally {
    batchReimbursementOpening = false;
  }
  const shared = typeof HubUI !== 'undefined' && HubUI.isConnected() ? HubUI.batchInfo(batch) : null;
  const isAdmin = typeof HubUI !== 'undefined' && HubUI.isAdmin();
  const isArchived = !!batch.archived;
  const isMemberReadOnly = !!(shared && !isAdmin);
  const needsUpgrade = !!(shared && shared.reimbursement_needs_upgrade);
  const curStage = batchReimbStage(batch);
  const isReimbursed = curStage === 'reimbursed';
  const canManage = !isMemberReadOnly && !needsUpgrade;
  const canMark = !isReimbursed && canManage && !isArchived;

  const curDate = batch.reimbursement_date || '';
  const curNote = batch.reimbursement_note || '';
  const todayStr = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();

  let statusReason = '';
  if (!isReimbursed && isArchived) {
    statusReason = '已归档批次默认只读，请恢复到在办后再标为已报销。';
  } else if (isMemberReadOnly) {
    statusReason = '共享批次的报销状态由管理员统一更新，队员只读。';
  } else if (needsUpgrade) {
    statusReason = '当前共享区服务端版本较旧，暂不支持共享报销状态同步；未共享的本地批次仍可正常记录。';
  }

  const syncWarn = shared && shared.state === 'error'
    ? `<p class="reimb-inline-note is-warn">最近一次同步未成功，当前显示最后已知状态（未收到新更新）。</p>`
    : '';

  const entryCount = Number(batch.entry_ids?.length || batch.stats?.count || batch.count || 0);
  const isEmptyBatch = entryCount === 0;
  let precheckWarn = '';
  if (canMark) {
    if (isEmptyBatch) {
      precheckWarn = '<p class="reimb-inline-note is-warn">空批次不能标记为已报销，请先添加条目。</p>';
    } else {
      const warnParts = [];
      const incomplete = Number(batch.stats?.incomplete || 0);
      const needsFix = Number(shared?.needs_fix_count || 0);
      const updated = Number(shared?.updated_count || 0);
      const pendingSync = !!(shared && (shared.state === 'syncing' || Number(shared.pending_count || 0) > 0 || Number(shared.conflict_count || 0) > 0));
      const loadedScope = State.hubScopeBatchId === batch.id && Array.isArray(State.hubScopeEntries)
        ? State.hubScopeEntries
        : (actualBatchId() === batch.id ? State.entries : []);
      const unapproved = shared
        ? loadedScope.filter((entry) => entry.hub?.review_state && !['locked', 'withdrawn'].includes(entry.hub.review_state)).length
        : 0;
      if (incomplete > 0) warnParts.push(`${incomplete} 条缺材料`);
      if (needsFix > 0) warnParts.push(`${needsFix} 条待修改`);
      if (updated > 0) warnParts.push(`${updated} 条待复核`);
      if (!needsFix && !updated && unapproved > 0) warnParts.push(`${unapproved} 条未审核锁定`);
      if (pendingSync) warnParts.push('共享同步尚未完成');
      if (warnParts.length) {
        precheckWarn = `<p class="reimb-inline-note is-warn">当前有 ${esc(warnParts.join('、'))}，仍可直接标为已报销。</p>`;
      }
    }
  }

  const alsoArchiveLabel = shared
    ? '同时归档（同步后所有成员端也会自动收进已归档）'
    : '同时归档';

  let stateBody = '';
  if (!isReimbursed) {
    stateBody = canMark ? `
      <p class="reimb-inline-note">将「<b>${esc(batch.name)}</b>」整批标为已报销后，批次将封口锁定（不可移动、删除或改金额，仍可改备注和标签，查看/导出/打印不受影响）。</p>
      ${syncWarn}
      ${precheckWarn}
      <div class="form-grid compact">
        <div class="form-row">
          <label for="reimbDate">报销日期（可选）</label>
          <input id="reimbDate" type="date" value="${esc(curDate || todayStr)}"/>
        </div>
        <div class="form-row">
          <label for="reimbNote">报销备注（可选）</label>
          <input id="reimbNote" value="" placeholder="如：财务单号、到账说明"/>
        </div>
      </div>
      <label class="hub-inline-check"><input type="checkbox" id="reimbAlsoArchive"/>${esc(alsoArchiveLabel)}</label>
    ` : `
      ${syncWarn}
      <div class="reimb-readonly-summary">
        <div class="reimb-readonly-head">
          <span class="batch-stage-pill is-organizing"><span>整理中</span></span>
        </div>
        <p class="reimb-inline-note">${esc(statusReason)}</p>
      </div>
    `;
  } else {
    stateBody = `
      ${syncWarn}
      <div class="reimb-readonly-summary">
        <div class="reimb-readonly-head">
          <span class="batch-stage-pill is-reimbursed">${uiIcon('checkCircle', 12)}<span>已报销</span></span>
          ${curDate ? `<span class="reimb-meta-text">日期 ${esc(curDate)}</span>` : ''}
          ${batch.reimbursement_updated_by ? `<span class="reimb-meta-text">操作人 ${esc(batch.reimbursement_updated_by)}</span>` : ''}
        </div>
        ${curNote ? `<p class="reimb-readonly-note">备注：${esc(curNote)}</p>` : ''}
        ${!canManage ? `<p class="reimb-inline-note">${esc(statusReason)}</p>` : ''}
      </div>
      ${canManage && !isArchived ? `
        <div class="form-grid compact">
          <div class="form-row">
            <label for="reimbDate">报销日期（可选）</label>
            <input id="reimbDate" type="date" value="${esc(curDate)}"/>
          </div>
          <div class="form-row">
            <label for="reimbNote">报销备注（可选）</label>
            <input id="reimbNote" value="${esc(curNote)}" placeholder="如：财务单号、到账说明或撤回原因"/>
          </div>
        </div>
      ` : ''}
      ${canManage && isArchived ? `
        <p class="reimb-inline-note">撤回已报销后将自动恢复到「在办」。</p>
        <div class="form-row">
          <label for="reimbNote">撤回原因（可选）</label>
          <input id="reimbNote" value="" placeholder="如：误标、需补充材料"/>
        </div>
      ` : ''}
    `;
  }

  const body = el('div', 'reimb-dialog');
  body.innerHTML = `
    ${stateBody}
    <details class="detail-section minor-section" id="reimbHistoryDetails">
      <summary>变更记录</summary>
      <div id="reimbHistoryBox" class="reimb-history-box"><span class="reimb-meta-text">展开后读取变更记录…</span></div>
    </details>`;

  let historyLoaded = false;
  const histDetails = body.querySelector('#reimbHistoryDetails');
  const histBox = body.querySelector('#reimbHistoryBox');
  histDetails.addEventListener('toggle', async () => {
    if (!histDetails.open || historyLoaded) return;
    histBox.innerHTML = '<span class="reimb-meta-text">正在读取变更记录…</span>';
    try {
      const res = shared && typeof Api.hubBatchReimbursementHistory === 'function'
        ? await Api.hubBatchReimbursementHistory(batch.id)
        : await Api.batchReimbursementHistory(batch.id);
      historyLoaded = true;
      const rows = res?.history || [];
      if (!rows.length) {
        histBox.innerHTML = `<span class="reimb-meta-text">${res?.needs_upgrade ? '服务端较旧，暂无共享变更记录。' : '暂无报销状态变更记录。'}</span>`;
        return;
      }
      const upgradeNote = res?.needs_upgrade
        ? '<p class="reimb-inline-note">服务端版本较旧，仅显示本机保存的记录。</p>'
        : '';
      histBox.innerHTML = `${upgradeNote}<div class="reimb-history-list">${rows.map((item) => {
        const fromLabel = item.from_stage ? (REIMB_HISTORY_STAGE_LABELS[item.from_stage] || item.from_stage) : '初始';
        const toLabel = REIMB_HISTORY_STAGE_LABELS[item.to_stage] || item.to_stage;
        const timeStr = String(item.changed_at || '').replace('T', ' ').replace('Z', '').slice(0, 16);
        return `<div class="reimb-history-row">
          <div class="reimb-history-main"><b>${esc(fromLabel)} → ${esc(toLabel)}</b>${item.stage_date ? `<span> · 日期 ${esc(item.stage_date)}</span>` : ''}${item.note ? `<span> · ${esc(item.note)}</span>` : ''}</div>
          <div class="reimb-history-meta">${esc(item.actor_name || '本机')} · ${esc(timeStr)}</div>
        </div>`;
      }).join('')}</div>`;
    } catch (e) {
      histBox.innerHTML = `<span class="reimb-meta-text">读取失败：${esc(e.message)}</span>`;
    }
  });

  let busy = false;
  let m;
  const submitReimbUpdate = async (btn, busyText, nextStage, nextDate, nextNote, alsoArchive, unarchiveIfNeeded, successMsg) => {
    if (busy) return;
    busy = true;
    window.TidocUI?.setBusy(btn, true, busyText);
    try {
      if (shared) {
        await Api.hubUpdateBatchReimbursement(
          batch.id,
          nextStage,
          nextDate,
          nextNote,
          shared.reimbursement_revision ?? 0,
          !!alsoArchive,
          !!unarchiveIfNeeded,
        );
        if (typeof HubUI.refreshState === 'function') await HubUI.refreshState();
      } else {
        await Api.updateBatchReimbursement(batch.id, nextStage, nextDate, nextNote, !!alsoArchive, !!unarchiveIfNeeded);
      }
      m.close();
      await loadBatches();
      await refreshEntries();
      toast(successMsg, 'ok');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      busy = false;
      if (m.mask?.isConnected) window.TidocUI?.setBusy(btn, false);
    }
  };

  const footer = [];
  if (!isReimbursed && canMark) {
    const markBtn = mkBtn('标为已报销', 'primary', async () => {
      const nextDate = body.querySelector('#reimbDate')?.value.trim() || '';
      const nextNote = body.querySelector('#reimbNote')?.value.trim() || '';
      const alsoArchive = !!body.querySelector('#reimbAlsoArchive')?.checked;
      await submitReimbUpdate(
        markBtn,
        '保存中…',
        'reimbursed',
        nextDate,
        nextNote,
        alsoArchive,
        false,
        alsoArchive ? `已将「${batch.name}」标为已报销并归档` : `已将「${batch.name}」标为已报销`,
      );
    });
    if (isEmptyBatch) markBtn.disabled = true;
    footer.push(mkBtn('取消', 'ghost', () => { if (!busy) m.close(); }), markBtn);
  } else if (isReimbursed && canManage) {
    const revokeBtn = mkBtn('撤回已报销', 'ghost', async () => {
      if (busy) return;
      const confirmed = await confirmDialog({
        title: '撤回已报销',
        message: isArchived
          ? `确定撤回「${batch.name}」的已报销状态？撤回后将自动恢复到「在办」并解除封口锁定。`
          : `确定撤回「${batch.name}」的已报销状态？撤回后将解除封口锁定，允许继续修改条目与材料。`,
        confirmText: '确认撤回',
        cancelText: '取消',
      });
      if (!confirmed) return;
      const nextNote = body.querySelector('#reimbNote')?.value.trim() || '';
      await submitReimbUpdate(
        revokeBtn,
        '撤回中…',
        'organizing',
        '',
        nextNote,
        false,
        isArchived,
        isArchived ? `已撤回「${batch.name}」的已报销状态并恢复到「在办」` : `已撤回「${batch.name}」的已报销状态`,
      );
    });
    if (!isArchived) {
      revokeBtn.classList.add('push-left');
      const saveBtn = mkBtn('保存更改', 'primary', async () => {
        const nextDate = body.querySelector('#reimbDate')?.value.trim() || '';
        const nextNote = body.querySelector('#reimbNote')?.value.trim() || '';
        await submitReimbUpdate(saveBtn, '保存中…', 'reimbursed', nextDate, nextNote, false, false, '已更新报销信息');
      });
      footer.push(revokeBtn, mkBtn('取消', 'ghost', () => { if (!busy) m.close(); }), saveBtn);
    } else {
      footer.push(mkBtn('关闭', 'ghost', () => { if (!busy) m.close(); }), revokeBtn);
    }
  } else {
    footer.push(mkBtn('关闭', 'ghost', () => { if (!busy) m.close(); }));
  }

  m = modal({
    title: `${isReimbursed ? '报销状态' : '标为已报销'} · ${batch.name}`,
    compact: true,
    guard: () => !busy,
    onClose: () => { if (batchReimbursementDialog === m) batchReimbursementDialog = null; },
    body,
    footer,
  });
  batchReimbursementDialog = m;
}

async function newBatchFlow(presetIds) {
  const ids = presetIds || [...State.selected];
  if (ids.length && selectionHasReimbursed(ids)) {
    toast('所选条目包含已报销封口条目，如需移动请先撤回已报销', 'err');
    return;
  }
  const canShare = typeof HubUI !== 'undefined' && HubUI.isConnected() && HubUI.isAdmin();
  const body = el('div');
  body.innerHTML = `
    <div class="form-row"><label>批次名称</label><input id="bName" placeholder="如：7月第一批 / 张三这次的"/></div>
    <div class="form-row"><label>批次备注（可选）</label><input id="bNote" placeholder="备注这批的用途或注意事项"/></div>
    ${canShare ? '<label class="hub-inline-check"><input id="bShared" type="checkbox"/>同时创建同名共享批次并同步</label>' : ''}`;
  let busy = false;
  const m = modal({
    title: ids.length ? `新建批次 · ${ids.length} 条` : '新建批次', body,
    guard: () => !busy,
    footer: [mkBtn('取消', 'ghost', () => { if (!busy) m.close(); }), mkBtn('创建', 'primary', async () => {
      if (busy) return;
      const name = body.querySelector('#bName').value.trim();
      if (!name) { toast('请填批次名称', 'err'); return; }
      busy = true;
      let created;
      try {
        if (ids.length && typeof HubUI !== 'undefined' && typeof HubUI.confirmAndWithdrawBeforeBatchLeave === 'function') {
          if (!(await HubUI.confirmAndWithdrawBeforeBatchLeave(ids, '', {actionLabel: '移到新建批次', confirmLabel: '撤回并创建'}))) return;
        }
        const b = await Api.createBatch(name, body.querySelector('#bNote').value, ids);
        created = b;
        busy = false;
        m.close();
        if (canShare && body.querySelector('#bShared').checked) {
          await Api.hubLinkBatch(b.id, '', false);
          await HubUI.refreshState();
        }
        await loadBatches(); await focusBatch(b.id);
        toast(`批次「${name}」已创建`, 'ok');
        if (canShare && body.querySelector('#bShared').checked) await HubUI.syncBatch(b);
      } catch (e) {
        if (created) {
          await loadBatches(); await focusBatch(created.id);
          toast(`本地批次已创建，共享未完成：${e.message}。可右键该批次打开共享设置继续。`, 'err');
        } else toast(e.message, 'err');
      } finally { busy = false; }
    })],
  });
  setTimeout(() => body.querySelector('#bName')?.focus(), 20);
}

function batchSharedInfo(batch) {
  if (!batch) return null;
  const full = batch.shared_batch ? batch : ((State.batches || []).find((item) => item.id === batch.id) || batch);
  return (typeof HubUI !== 'undefined' && typeof HubUI.batchInfo === 'function' ? HubUI.batchInfo(full) : null) || full?.shared_batch || null;
}

function batchSharedMarkHtml(batch) {
  const shared = batchSharedInfo(batch);
  if (!shared) return '';
  if (typeof HubUI !== 'undefined' && typeof HubUI.batchIndicatorHtml === 'function') {
    const html = HubUI.batchIndicatorHtml(batch);
    if (html) return html;
  }
  const title = `共享批次${shared.space_name ? ` · ${shared.space_name}` : ''}`;
  return `<span class="batch-shared-mark" title="${esc(title)}" aria-label="${esc(title)}">${uiIcon('cloud', 12)}</span>`;
}

function batchDestinationOption(id, name, meta, currentCount, total, batch = null) {
  const current = currentCount === total;
  const partial = currentCount > 0 && !current;
  const sharedMark = batchSharedMarkHtml(batch);
  return `<button type="button" class="batch-destination${current ? ' current is-selected' : ''}" data-batch-destination="${esc(id)}" role="radio" aria-checked="${current ? 'true' : 'false'}">
    <span class="batch-destination-copy"><span class="batch-destination-title"><b>${esc(name)}</b>${sharedMark}</span><small>${esc(meta)}</small></span>
    <span class="batch-destination-state">${current ? '当前' : partial ? `${currentCount}/${total} 条在这里` : ''}</span>
    <span class="batch-destination-check" aria-hidden="true">${iconCheck(14)}</span>
  </button>`;
}

// 调整所选条目的唯一批次归属：移动到一个批次，或移到“未进批次”。
async function addSelectionToBatch(idsArg) {
  const fromSelection = !Array.isArray(idsArg);
  const ids = fromSelection ? [...State.selected] : idsArg;
  if (!ids.length) { toast('请先选择条目', 'err'); return; }
  if (selectionHasReimbursed(ids)) {
    toast('所选条目包含已报销封口条目，如需移动请先撤回已报销', 'err');
    return;
  }
  await loadBatches();
  let memberships = [];
  try { memberships = await Promise.all(ids.map((id) => Api.batchesOfEntry(id))); }
  catch (e) { toast(e.message, 'err'); return; }
  if (memberships.some((rows) => rows.some((batch) => isBatchReimbursed(batch)))) {
    toast('所选条目包含已报销封口条目，如需移动请先撤回已报销', 'err');
    return;
  }
  const memberCounts = new Map();
  let unbatchedCount = 0;
  memberships.forEach((rows) => {
    const batch = rows[0];
    if (batch) memberCounts.set(batch.id, (memberCounts.get(batch.id) || 0) + 1);
    else unbatchedCount += 1;
  });
  const body = el('div');
  const moving = memberships.some((rows) => rows.length);
  const activeBatches = State.batches.filter((batch) => !batch.archived && !isBatchReimbursed(batch));
  const sharedInfo = (batch) => batchSharedInfo(batch);
  const rows = [
    batchDestinationOption('', '未进批次', '不放入任何批次', unbatchedCount, ids.length),
    ...activeBatches.map((batch) => batchDestinationOption(
      batch.id,
      batch.name,
      `${sharedInfo(batch) ? '共享批次' : '本地批次'} · ${batch.stats?.count || 0} 条${batch.stats?.incomplete ? ` · 缺 ${batch.stats.incomplete}` : ''}`,
      memberCounts.get(batch.id) || 0,
      ids.length,
      batch,
    )),
  ].join('');
  body.innerHTML = `<div class="batch-destination-list" role="radiogroup" aria-label="目标批次">${rows}</div>
    <div id="batchDestinationSync" hidden>
      <label class="hub-inline-check"><input id="batchSyncAfterMove" type="checkbox" checked/>移动后同步目标共享批次</label>
      <p class="hub-inline-note">同步会处理目标批次全部条目；未勾选时按原同步设置处理，手动同步的批次请稍后点击「立即同步」。</p>
    </div>
    <p id="batchDestinationHint" class="hub-inline-note" role="status"></p>`;
  let busy = false;
  const createBtn = mkBtn('新建批次', 'ghost', () => { if (!busy) { m.close(); newBatchFlow(ids); } });
  createBtn.classList.add('push-left');
  const applyBtn = mkBtn(moving ? '移动' : '加入', 'primary', async () => {
    if (busy) return;
    const selected = body.querySelector('[data-batch-destination].is-selected');
    if (!selected) return;
    const targetId = selected.dataset.batchDestination || '';
    const target = activeBatches.find((batch) => batch.id === targetId);
    const previousLabel = applyBtn.textContent;
    const syncAfterMove = body.querySelector('#batchSyncAfterMove').checked;
    busy = true;
    applyBtn.disabled = true;
    createBtn.disabled = true;
    applyBtn.textContent = '正在移动…';
    try {
      if (typeof HubUI !== 'undefined' && typeof HubUI.validateBatchDestination === 'function') {
        if (!(await HubUI.validateBatchDestination(targetId))) { applyBtn.disabled = false; return; }
      }
      if (typeof HubUI !== 'undefined' && typeof HubUI.confirmAndWithdrawBeforeBatchLeave === 'function') {
        const ok = await HubUI.confirmAndWithdrawBeforeBatchLeave(ids, targetId);
        if (!ok) {
          applyBtn.disabled = false;
          return;
        }
      }
      const sourceView = actualBatchId();
      await Api.setEntriesBatch(ids, targetId);
      m.close();
      if (fromSelection) State.selected.clear();
      await loadBatches();
      if (sourceView && sourceView !== targetId) await focusBatch(targetId || UNBATCHED_BATCH_ID);
      else await refreshEntries();
      const verb = moving ? '移动' : '加入';
      toast(target ? `已${verb} ${ids.length} 条到「${target.name}」` : `已移动 ${ids.length} 条到“未进批次”`, 'ok');
      if (sharedInfo(target) && syncAfterMove && typeof HubUI !== 'undefined' && HubUI.canSyncBatch(target)) {
        await HubUI.syncBatch(target);
      }
    } catch (e) {
      applyBtn.disabled = false;
      toast(e.message, 'err');
    } finally {
      busy = false;
      createBtn.disabled = false;
      applyBtn.textContent = previousLabel;
    }
  });
  applyBtn.disabled = true;
  const m = modal({
    title: `${moving ? '移动到批次' : '加入批次'} · ${ids.length} 条`,
    body,
    guard: () => !busy,
    footer: [createBtn, mkBtn('取消', 'ghost', () => { if (!busy) m.close(); }), applyBtn],
  });
  body.querySelectorAll('[data-batch-destination]').forEach((btn) => {
    btn.onclick = async () => {
      if (busy) return;
      body.querySelectorAll('[data-batch-destination]').forEach((option) => {
        const selected = option === btn;
        option.classList.toggle('is-selected', selected);
        option.setAttribute('aria-checked', selected ? 'true' : 'false');
      });
      const targetId = btn.dataset.batchDestination || '';
      const target = activeBatches.find((batch) => batch.id === targetId);
      const shared = sharedInfo(target);
      const canSync = !!(shared && typeof HubUI !== 'undefined' && HubUI.canSyncBatch(target));
      body.querySelector('#batchDestinationSync').hidden = !canSync;
      body.querySelector('#batchDestinationHint').textContent = shared && !canSync
        ? '当前未连接此共享批次，移动后请连接对应账号并同步。'
        : '';
      const unchanged = targetId
        ? (memberCounts.get(targetId) || 0) === ids.length
        : unbatchedCount === ids.length;
      applyBtn.disabled = unchanged;
      applyBtn.textContent = moving ? '确认移动' : '确认加入';
    };
  });
}

async function openEntryBatchFlow(entry) {
  await addSelectionToBatch([entry.id]);
}

// 批量打标签
async function tagSelectionFlow(idsArg) {
  const ids = Array.isArray(idsArg) ? idsArg : [...State.selected];
  if (!ids.length) { toast('请先选择条目', 'err'); return; }
  try { State.allTags = await Api.listTags(); } catch (e) { State.allTags = []; }
  const body = el('div');
  const selectedEntries = State.entries.filter((entry) => ids.includes(entry.id));
  const tagCounts = new Map();
  selectedEntries.forEach((entry) => (entry.tags || []).forEach((tag) => tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1)));
  const existing = State.allTags.map((t) => {
    const count = tagCounts.get(t) || 0;
    return `<button class="tag-pick${count === ids.length ? ' applied' : count ? ' partial' : ''}" data-tag="${esc(t)}" data-count="${count}">${esc(t)}</button>`;
  }).join('');
  body.innerHTML = `
    <div class="tag-toolbar">
      <div class="segmented compact">
      <button class="seg active" data-mode="add">添加</button>
      <button class="seg" data-mode="remove">移除</button>
      </div>
    </div>
    <div class="form-row"><input id="tagInput" placeholder="输入新标签，按回车应用"/></div>
    ${existing ? `<div class="tag-cloud">${existing}</div>` : ''}`;
  let mode = 'add';
  const syncTagChoices = () => {
    body.querySelectorAll('[data-tag]').forEach((btn) => {
      const count = Number(btn.dataset.count || 0);
      btn.disabled = mode === 'add' ? count === ids.length : count === 0;
    });
  };
  const apply = async (tag) => {
    tag = (tag || '').trim();
    if (!tag) return;
    try {
      const r = mode === 'remove' ? await Api.removeTag(ids, tag) : await Api.addTag(ids, tag);
      await refreshTagOptions(); await refreshEntries(); await loadBatches();
      toast(mode === 'remove' ? `已从 ${r.changed} 条移除「${tag}」` : `已给 ${r.changed} 条打上「${tag}」`, 'ok');
      m.close();
    } catch (e) { toast(e.message, 'err'); }
  };
  const m = modal({
    title: `标签 · ${ids.length} 条`, body,
    footer: [
      ...(State.allTags.length ? [mkBtn('管理标签', 'ghost', () => { m.close(); manageTagsFlow(); })] : []),
      mkBtn('关闭', 'ghost', () => m.close()),
    ],
  });
  const input = body.querySelector('#tagInput');
  body.querySelectorAll('[data-mode]').forEach((btn) => {
    btn.onclick = () => {
      mode = btn.dataset.mode;
      body.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('active', b === btn));
      input.placeholder = mode === 'add' ? '输入新标签，按回车应用' : '输入要移除的标签';
      syncTagChoices();
    };
  });
  input.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); apply(input.value); } };
  body.querySelectorAll('[data-tag]').forEach((btn) => { btn.onclick = () => apply(btn.dataset.tag); });
  syncTagChoices();
  setTimeout(() => input.focus(), 20);
}

async function changeSelectionProfile(idsArg, selectedProfileId = '') {
  const fromSelection = !Array.isArray(idsArg);
  const ids = fromSelection ? [...State.selected] : idsArg;
  if (!ids.length) { toast('请先选择条目', 'err'); return; }
  if (selectionHasReimbursed(ids)) {
    toast('所选条目包含已报销封口条目，不可修改报账人；如需调整请先撤回已报销', 'err');
    return;
  }
  if (!State.profiles.length) { toast('还没有可选择的报账人', 'err'); return; }
  const body = el('div');
  body.innerHTML = `
    <div class="form-row">
      <label>改为报账人</label>
      <div class="profile-picker-row">
        <select id="batchProfileSelect">${profileOptionsHtml(selectedProfileId)}</select>
        <button type="button" class="btn small ghost profile-create-btn" data-create-profile data-profile-target="#batchProfileSelect">新建报账人</button>
      </div>
    </div>`;
  const m = modal({
    title: `修改报账人 · ${ids.length} 条`,
    body,
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      mkBtn('确认修改', 'primary', async () => {
        const profileId = body.querySelector('#batchProfileSelect').value;
        try {
          const result = await Api.updateEntryProfiles(ids, profileId, State.currentProfileId);
          m.close();
          if (fromSelection) {
            State.selected.clear();
            State.lastSelectedId = null;
          }
          await refreshEntries();
          await loadBatches();
          toast(result.changed ? `已修改 ${result.changed} 个条目的报账人` : '所选条目已经属于该报账人', 'ok');
        } catch (e) { toast(e.message, 'err'); }
      }),
    ],
  });
}

async function manageTagsFlow() {
  try { State.allTags = await Api.listTags(); } catch (e) { State.allTags = []; }
  const body = el('div');
  body.innerHTML = State.allTags.length ? `<div class="tag-manage-list">${State.allTags.map((tag) => `
    <div class="tag-manage-row" data-managed-tag="${esc(tag)}">
      <button class="tag-name-btn" data-rename-tag="${esc(tag)}" title="重命名">${esc(tag)}</button>
      <button class="tag-delete-btn" data-delete-tag="${esc(tag)}" title="删除标签" aria-label="删除标签 ${esc(tag)}">${CLOSE_ICON}</button>
    </div>`).join('')}</div>` : '<div class="hint">还没有标签。</div>';
  const m = modal({ title: '管理标签', body, footer: [mkBtn('关闭', 'ghost', () => m.close())] });
  body.querySelectorAll('[data-rename-tag]').forEach((btn) => {
    btn.onclick = () => { m.close(); renameTagFlow(btn.dataset.renameTag); };
  });
  body.querySelectorAll('[data-delete-tag]').forEach((btn) => {
    btn.onclick = async () => {
      const tag = btn.dataset.deleteTag;
      if (!confirm(`从所有条目删除标签「${tag}」？`)) return;
      try {
        const r = await Api.deleteTag(tag);
        if (State.tagFilter === tag) State.tagFilter = '';
        m.close(); await refreshTagOptions(); await refreshEntries(); await loadBatches();
        toast(`已从 ${r.changed} 条删除「${tag}」`, 'ok'); manageTagsFlow();
      } catch (e) { toast(e.message, 'err'); }
    };
  });
}

function renameTagFlow(oldTag) {
  const body = el('div');
  body.innerHTML = `<div class="form-row"><input id="renameTagInput" value="${esc(oldTag)}"/></div>`;
  const m = modal({
    title: '重命名标签', body,
    footer: [
      mkBtn('取消', 'ghost', () => { m.close(); manageTagsFlow(); }),
      mkBtn('保存', 'primary', async () => {
        const newTag = body.querySelector('#renameTagInput').value.trim();
        if (!newTag || newTag === oldTag) return;
        try {
          const r = await Api.renameTag(oldTag, newTag);
          if (State.tagFilter === oldTag) State.tagFilter = newTag;
          m.close(); await refreshTagOptions(); await refreshEntries(); await loadBatches();
          toast(`已更新 ${r.changed} 条`, 'ok'); manageTagsFlow();
        } catch (e) { toast(e.message, 'err'); }
      }),
    ],
  });
  setTimeout(() => { const input = body.querySelector('#renameTagInput'); input.focus(); input.select(); }, 20);
}

// ------------------------------------------------------------------ 卡片快捷
async function quickPaidFlow(e) {
  if (isEntryReimbursed(e)) {
    toast('已报销封口，如需调整请先撤回已报销', 'err');
    return;
  }
  const cur = (await Api.getEntry(e.id)).fields?.paid_amount?.current || '';
  const body = el('div');
  body.innerHTML = `
    <div class="form-row">
      <label>实付金额</label>
      <input id="qpInput" type="number" step="0.01" value="${esc(cur)}" placeholder="例如 128.50"/>
    </div>`;
  const m = modal({
    title: '填写实付金额',
    body,
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      mkBtn('保存', 'primary', async () => {
        try {
          await Api.updateField(e.id, 'paid_amount', body.querySelector('#qpInput').value, State.currentProfileId);
          m.close(); await syncEntryAfterChange(e.id, { affectsStatus: true }); toast('实付金额已保存', 'ok');
        } catch (err) { toast(err.message, 'err'); }
      }),
    ],
  });
  setTimeout(() => body.querySelector('#qpInput')?.focus(), 20);
}

function askInspectionReplacement(detail) {
  return new Promise((resolve) => {
    const attachments = detail.attachments || [];
    let decided = false, dialog;
    const body = el('div');
    body.innerHTML = `<p class="confirm-message">当前条目已有 ${attachments.length} 份查验单。通常只需保留一份，请确认如何处理新文件。</p>
      <div class="form-row"><label>要替换的查验单</label><select data-inspection-replace>
        ${attachments.map((att, index) => `<option value="${esc(att.id)}"${index === attachments.length - 1 ? ' selected' : ''}>${esc(att.original_name || '查验单')} · ${esc(att.added_at || '')}</option>`).join('')}
      </select></div><p class="hint">「替换」只更换所选文件。选择「仍添加一份」会保留已有材料，并加入多份查验单的识别提醒。</p>`;
    const finish = (action) => {
      if (decided) return;
      decided = true;
      const choice = action ? {
        inspection_action: action,
        inspection_existing_ids: detail.existing_ids,
        inspection_replace_id: body.querySelector('[data-inspection-replace]').value,
      } : null;
      dialog.close();
      resolve(choice);
    };
    const cancel = mkBtn('取消', 'ghost', () => finish(null));
    dialog = modal({ title: '已有查验单', body, compact: true, transient: true,
      onClose: () => finish(null), footer: [cancel,
        mkBtn('仍添加一份', 'ghost', () => finish('keep')),
        mkBtn('替换所选查验单', 'primary', () => finish('replace'))] });
    cancel.focus();
  });
}

async function confirmInspectionOperation(operation, isCancelled = () => false) {
  let options = {};
  while (!isCancelled()) {
    try { return await operation(options); }
    catch (error) {
      if (error.code !== 'inspection_conflict' || !error.detail) throw error;
      const choice = await askInspectionReplacement(error.detail);
      if (!choice || isCancelled()) return null;
      options = choice;
    }
  }
  return null;
}

async function addAttachmentWithInspectionConfirmation(entryId, path, type, note = '', options = {}) {
  return confirmInspectionOperation((choice) => Api.addAttachment(entryId, path, type, note, { ...options, ...choice }));
}

async function quickAddAttachment(entryId, type) {
  const cachedEntry = (State.entries || []).find((item) => item.id === entryId);
  if (cachedEntry && isEntryReimbursed(cachedEntry)) {
    toast('已报销封口，如需补充材料请先撤回已报销', 'err');
    return;
  }
  let progress = null;
  try {
    const res = await Api.pickFiles(type === 'payment_screenshot' || type === 'physical_image');
    const paths = res.paths || [];
    if (!paths.length) return;
    progress = taskProgress(type === 'payment_screenshot'
      ? (State.paymentAiEnabled ? '正在识别付款截图金额…' : '正在添加付款截图…')
      : '正在校验并添加材料…');
    if (type === 'payment_screenshot') {
      const infos = (await materialInfosForPaths(paths, progress)).map((info) => ({ ...info, type }));
      progress.update('正在添加截图并处理实付金额…');
      const result = await addMaterialInfosToEntry(entryId, infos);
      await syncEntryAfterChange(entryId, { affectsStatus: true });
      toast(result.message || '材料已添加', 'ok');
    } else {
      let added = 0;
      for (const p of paths) if (await addAttachmentWithInspectionConfirmation(entryId, p, type)) added++;
      if (!added) return;
      await syncEntryAfterChange(entryId, { affectsStatus: true });
      toast('材料已添加', 'ok');
    }
  } catch (err) { toast(err.message, 'err'); }
  finally { progress?.close(); }
}

// 查验单正文里读到的次数，例如「当日第 2 次查验 · 2026-10-29 13:56」；读不出时直说读不出。
function inspectionCountText(info, withTime = true) {
  if (!info?.count) return '未读出查验次数';
  const text = `${info.count_scope === 'day' ? '当日' : ''}第 ${info.count} 次查验`;
  return withTime && info.checked_at ? `${text} · ${info.checked_at.slice(0, 16)}` : text;
}

// 卡片「查验」按钮上的小标记：最新一份不是第 1 次时写序数（2nd、4th），读不出次数写 ?，
// 有多份查验单写 ×N；第 1 次且只有一份时不显示。查验单提醒已核对过的标记变灰。
function inspectionCardBadge(entry) {
  const info = entry.inspection;
  if (!info?.files) return { html: '', tip: '' };
  const count = Number(info.count) || 0;
  const ordinal = (n) => `${n}${['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th'}`;
  const chips = [];
  if (count > 1) chips.push(ordinal(count));
  else if (!count) chips.push('?');
  if (info.files > 1) chips.push(`×${info.files}`);
  const tips = [count ? `最新一份：${inspectionCountText(info)}` : '最新一份没有读出查验次数'];
  if (info.files > 1) tips.push(`共 ${info.files} 份查验单`);
  const open = (entry.check_open || []).includes('inspection');
  return {
    html: chips.map((chip) => `<span class="inspection-count${open ? ' warn' : ''}">${esc(chip)}</span>`).join(''),
    tip: chips.length ? tips.join('；') : '',
  };
}

async function onlineVerificationFlow(entryId) {
  const cachedEntry = (State.entries || []).find((item) => item.id === entryId);
  if (cachedEntry && isEntryReimbursed(cachedEntry)) {
    toast('已报销封口，如需查验请先撤回已报销', 'err');
    return;
  }
  let info;
  try {
    info = await Api.invoiceVerificationInfo(entryId);
  } catch (err) {
    toast(err.message, 'err');
    return;
  }

  const watchDirectory = State.verificationWatchDirectory;
  const archiveLocationHint = watchDirectory
    ? '设置中的归档目录，或下载、桌面、文档'
    : '下载、桌面或文档';
  const saveGuide = info.auto_save
    ? '<li>官网显示发票详情后会自动保存查验单，不需要点击官网「打印」</li><li>请等待「查验单已保存」，材料会归入当前条目</li>'
    : `<li>查验成功后点击官网「打印」，在系统窗口另存为 PDF</li>
       <li>保存到${esc(archiveLocationHint)}后，请等待约 1–2 秒，软件会核对并归入当前条目</li>`;
  const existing = info.existing_inspections || [];
  const existingBlock = existing.length ? `
    <div class="verification-existing">
      <b>条目已有 ${existing.length} 份查验单</b>
      <ul>${existing.map((att) => `<li><span data-tooltip-overflow="${esc(att.name)}">${esc(att.name)}</span><small>${esc(inspectionCountText(att))}</small></li>`).join('')}</ul>
      <label><span>重新查验后</span>
        <select data-verification-save>
          ${existing.map((att, index) => `<option value="replace:${esc(att.id)}"${index === existing.length - 1 ? ' selected' : ''}>${existing.length > 1 ? `替换「${esc(att.name)}」` : '替换这份查验单'}</option>`).join('')}
          <option value="keep">另加一份，保留已有的</option>
        </select>
      </label>
      <small>同一天内重新查验，新查验单会是第 2 次或以后，条目的「识别提醒」会写明次数。没查验成功时保留已有的查验单</small>
    </div>` : '';
  const body = el('div', 'verification-flow');
  body.innerHTML = `
    <div class="verification-fields">
      <label><span>发票号码</span>
        <input data-verification-field="invoice_no" value="${esc(info.invoice_no || '')}"/>
      </label>
      <label><span>开票日期 <small>YYYYMMDD</small></span>
        <input data-verification-field="invoice_date" value="${esc(info.invoice_date || '')}" inputmode="numeric"/>
      </label>
      <label><span>${esc(info.verification_value_label || '价税合计')}</span>
        <input data-verification-field="verification_value" value="${esc(info.verification_value || '')}" inputmode="decimal"
          placeholder="按发票价税合计填写"/>
      </label>
    </div>
    ${existingBlock}
    ${info.auto_available ? `
    <label class="verification-auto">
      <input type="checkbox" data-verification-auto checked/>
      <span>用 AI 自动填写验证码</span>
      <small>识别后自动提交，看不清或填错时换一张再试，最多 10 次。验证码图片会上传到 AI 服务商，按量计费</small>
    </label>` : ''}
    <div class="verification-guide">
      <ul>
        <li>${info.auto_available
          ? '取消勾选，或 AI 没有通过验证码时，可以在官网手动填写，通常不区分大小写'
          : '验证码在官网填写，通常不区分大小写'}</li>
        ${saveGuide}
        ${!info.auto_save && State.verificationTrashSource
          ? '<li>归档完成后，原 PDF 会移到系统废纸篓或回收站</li>'
          : ''}
      </ul>
    </div>
    <div class="verification-status hidden" data-verification-status>
      <span class="verification-status-dot"></span>
      <div><b></b><small></small></div>
    </div>`;

  let sessionId = '';
  let pollTimer = null;
  let attached = false;
  let closed = false;
  const status = body.querySelector('[data-verification-status]');
  const autoToggle = body.querySelector('[data-verification-auto]');
  const saveSelect = body.querySelector('[data-verification-save]');
  // 开始前选好替换哪一份或另加一份，保存时就不再询问；没有已有查验单时为 null。
  const saveChoice = () => {
    if (!saveSelect) return null;
    return saveSelect.value === 'keep'
      ? { mode: 'keep' }
      : { mode: 'replace', replace_id: saveSelect.value.slice('replace:'.length) };
  };
  const fields = () => Object.fromEntries(
    [...body.querySelectorAll('[data-verification-field]')].map((input) => [
      input.dataset.verificationField, input.value.trim(),
    ]),
  );
  const setStatus = (state, title, detail) => {
    status.classList.remove('hidden');
    status.className = `verification-status ${state || ''}`;
    status.querySelector('b').textContent = title;
    const detailEl = status.querySelector('small');
    detailEl.textContent = detail || '';
    detailEl.hidden = !detail;
  };
  const stopPolling = () => {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = null;
  };

  const chooseBtn = mkBtn('上传已有 PDF', 'ghost verification-upload', async () => {
    try {
      const res = await Api.pickFiles(false, ['PDF 文件 (*.pdf)']);
      const path = (res.paths || [])[0];
      if (!path) return;
      setStatus('working', '正在核对查验单', '确认是否属于当前发票…');
      if (!await addAttachmentWithInspectionConfirmation(entryId, path, 'inspection_pdf', '手动选择的查验单')) {
        setStatus('waiting', '已取消添加', '已有查验单保持不变。');
        return;
      }
      if (sessionId) await Api.closeInvoiceVerification(sessionId);
      await finishAttachment();
    } catch (err) {
      setStatus('error', '未能添加', err.message);
      toast(err.message, 'err');
    }
  });

  const poll = async () => {
    if (!sessionId || attached || closed) return;
    try {
      const result = await confirmInspectionOperation(
        (options) => Api.invoiceVerificationStatus(sessionId, options), () => closed);
      if (closed) return;
      if (!result) {
        await Api.closeInvoiceVerification(sessionId);
        sessionId = '';
        openBtn.style.display = '';
        openBtn.disabled = false;
        if (autoToggle) autoToggle.disabled = false;
        if (saveSelect) saveSelect.disabled = false;
        body.querySelectorAll('[data-verification-field]').forEach((input) => { input.readOnly = false; });
        setStatus('waiting', '已取消添加', '已有查验单保持不变。');
        return;
      }
      if (result.state === 'attached') {
        await finishAttachment(result);
        return;
      }
      if (result.state === 'processing') {
        setStatus('working', '正在保存并核对查验单', '处理完成后会自动归入当前条目…');
      } else if (result.auto_save_rejected && result.message) {
        setStatus('error', '还未归档', result.message);
      } else if (result.auto_state === 'failed') {
        setStatus('error', '自动查验未完成', result.auto_message
          || '可以在官网手动填写验证码，或重新打开查验。');
      } else if (result.auto_state === 'backoff') {
        setStatus('working', '官网访问过于频繁', result.auto_message
          || '正在等待后重试，请保持窗口打开。');
      } else if (result.auto_state && result.auto_state !== 'success') {
        const autoTitles = {
          starting: '正在打开查验平台',
          waiting: '正在读取验证码',
          recognizing: 'AI 正在识别验证码',
          submitting: '正在提交验证码',
          retry: '正在换一张验证码重试',
        };
        setStatus('working', autoTitles[result.auto_state] || 'AI 正在自动查验',
          result.auto_message || '');
      } else if (result.auto_state === 'success') {
        setStatus('working', '验证码已通过', '正在等待查验单保存…');
      } else if (result.message) {
        setStatus('error', '还未归档', result.message);
      } else if (result.window_closed) {
        setStatus('waiting', '查验窗口已关闭', '请重新查验，或上传已有 PDF。');
      }
    } catch (err) {
      setStatus('error', '检测中断', err.message);
      return;
    }
    pollTimer = setTimeout(poll, 1200);
  };

  const openBtn = mkBtn('打开查验官网', 'primary', async () => {
    const values = fields();
    if (!values.invoice_no || !values.invoice_date || !values.verification_value) {
      setStatus('error', '信息还不完整', '请填写发票号码、开票日期和价税合计。');
      return;
    }
    const auto = !!(autoToggle && autoToggle.checked);
    openBtn.disabled = true;
    if (autoToggle) autoToggle.disabled = true;
    if (saveSelect) saveSelect.disabled = true;
    body.querySelectorAll('[data-verification-field]').forEach((input) => { input.readOnly = true; });
    setStatus('working', '正在打开官网',
      auto ? 'AI 会自动填写验证码并提交，请等待查验结果…' : '加载完成后请填写验证码并点击“查验”…');
    try {
      const result = await Api.startInvoiceVerification(entryId, values, auto, saveChoice());
      sessionId = result.session_id;
      openBtn.style.display = 'none';
      setStatus('waiting', auto ? 'AI 正在自动查验' : (result.auto_save ? '请在官网填写验证码并查验' : '请在官网完成查验并打印'),
        auto ? '验证码看不清或错误时会自动换一张，最多尝试 10 次。'
          : (result.auto_save ? '发票详情出现后会自动保存，请等待「查验单已保存」。'
            : '另存为 PDF 后请等待约 1–2 秒，软件会核对并自动归入当前条目。'));
      pollTimer = setTimeout(poll, 800);
    } catch (err) {
      openBtn.disabled = false;
      if (autoToggle) autoToggle.disabled = false;
      if (saveSelect) saveSelect.disabled = false;
      body.querySelectorAll('[data-verification-field]').forEach((input) => { input.readOnly = false; });
      setStatus('error', '官网未打开', err.message);
    }
  });

  const closeBtn = mkBtn('取消', 'ghost', () => m.close());
  const finishAttachment = async (result = {}) => {
    attached = true;
    stopPolling();
    await syncEntryAfterChange(entryId, { affectsStatus: true });
    const warning = result.cleanup_warning || '';
    const captchaCost = Number(result.auto_cost) > 0
      ? `验证码识别费用：${PaymentAiUI.money(Number(result.auto_cost))}。` : '';
    const countLine = result.inspection
      ? (result.inspection.count > 1
        ? `这是${inspectionCountText(result.inspection, false)}，条目的「识别提醒」里会写明次数。`
        : result.inspection.count
          ? `这是${inspectionCountText(result.inspection, false)}。`
          : '查验单正文没有读出查验次数，「识别提醒」里会请你核对。')
      : '';
    const detail = warning || ((result.source_trashed
      ? '已归入当前条目，原 PDF 已移到废纸篓或回收站。'
      : result.replaced ? '已替换原有的查验单。' : '已归入当前条目的查验材料。') + countLine + captchaCost);
    setStatus(warning ? 'done warning' : 'done', '查验单已保存', detail);
    openBtn.style.display = 'none';
    chooseBtn.style.display = 'none';
    closeBtn.textContent = '完成';
    closeBtn.classList.remove('ghost');
    closeBtn.classList.add('primary');
    toast(result.message || '查验单已保存到当前条目', warning ? 'err' : 'ok');
  };
  const m = modal({
    title: '在线查验',
    body,
    footer: [chooseBtn, closeBtn, openBtn],
    onClose: () => {
      closed = true;
      stopPolling();
      if (sessionId) Api.closeInvoiceVerification(sessionId).catch(() => {});
    },
  });
  m.foot.classList.add('verification-foot');
}

async function openBatchVerification(ids) {
  if (selectionHasReimbursed(ids)) {
    toast('所选条目包含已报销封口条目，不可批量查验；如需调整请先撤回已报销', 'err');
    return;
  }
  const wanted = new Set(ids);
  const entries = State.entries.filter((entry) => wanted.has(entry.id) && verificationVisible(entry));
  if (!entries.length) {
    toast('所选条目的方案没有开放在线查验', 'err');
    return;
  }
  // 已有查验单的条目默认跳过；勾选「重新查验」后也查验，成功后替换原查验单。
  let replaceExisting = false;
  const inspectionCount = (entry) => Number(entry.attachment_types?.inspection_pdf || 0);
  const hasInspection = (entry) => inspectionCount(entry) > 0;
  // 查验单有未核对的提醒（读不出次数、第 2 次或以后、号码不一致、多份）：这些才最有理由重新查验。
  const flagged = (entry) => (entry.check_open || []).includes('inspection');
  const complete = (entry) => !!(entry.invoice_no && entry.invoice_date && entry.total);
  const noteFor = (entry) => {
    if (!complete(entry)) return '缺少发票号码、开票日期或价税合计';
    if (hasInspection(entry) && !replaceExisting) return `已有查验单${flagged(entry) ? '（有查验单提醒）' : ''}，跳过`;
    return '';
  };
  const waitingText = (entry) => {
    if (!hasInspection(entry)) return '等待开始';
    return inspectionCount(entry) > 1 ? '等待开始 · 成功后替换最近的一份，其余保留' : '等待开始 · 成功后替换原查验单';
  };
  const runnableCount = () => entries.filter((entry) => !noteFor(entry)).length;
  const reverifiableEntries = entries.filter((entry) => complete(entry) && hasInspection(entry));
  const reverifiable = reverifiableEntries.length;
  const reverifiableFlagged = reverifiableEntries.filter(flagged).length;
  const stateLabels = {
    queued: '排队中', opening: '正在打开', verifying: '自动查验中',
    done: '已保存', failed: '未完成', skipped: '已跳过', cancelled: '已取消',
  };
  const autoLabels = {
    waiting: '读取验证码', recognizing: '识别验证码', submitting: '提交验证码',
    retry: '重试中', backoff: '等待官网限流', success: '保存查验单',
    starting: '正在打开平台', failed: '未完成',
  };
  const body = el('div', 'verification-batch');
  const aiReady = !!State.paymentAiAvailable;
  body.innerHTML = `
    <div class="hint">${aiReady
      ? 'AI 自动识别验证码，每条最多 10 次；验证码图片会上传到 AI 服务商，按量计费。'
      : '尚未保存 AI 识别 Key，请先在「设置 → 开发者选项 → 付款截图 AI 识别」填写。 <button type="button" class="link-btn" data-open-dev-settings>打开设置</button>'}</div>
    <div class="verification-batch-head">
      <label>同时查验
        <select data-batch-concurrency>
          <option value="1">1 个窗口</option>
          <option value="2" selected>2 个窗口</option>
          <option value="3">3 个窗口</option>
          <option value="4">4 个窗口</option>
        </select>
      </label>
      <span data-batch-count></span>
    </div>
    ${reverifiable ? `<label class="verification-batch-replace">
      <input type="checkbox" data-batch-replace/>
      <span>已有查验单的 ${reverifiable} 条也重新查验${reverifiableFlagged ? `（${reverifiableFlagged} 条的查验单有提醒）` : ''}，成功后替换原查验单</span>
      <small>同日重验会增加查验次数并记入「识别提醒」，且需再付验证码费用；未成功条目保留原查验单。</small>
    </label>` : ''}
    <div class="verification-batch-list" data-batch-list>
      ${entries.map((entry) => `<div class="verification-batch-row" data-batch-row="${esc(entry.id)}">
          <span class="verification-batch-name">${esc(entry.invoice_no || entry.seller || '未识别销售方')}</span>
          <span class="verification-batch-amount">${entry.total ? fmtMoney(entry.total) : ''}</span>
          <span class="verification-batch-state"></span>
        </div>`).join('')}
    </div>
    <div class="verification-batch-summary hidden" data-batch-summary></div>`;
  const list = body.querySelector('[data-batch-list]');
  const concurrent = body.querySelector('[data-batch-concurrency]');
  const summary = body.querySelector('[data-batch-summary]');
  const replaceBox = body.querySelector('[data-batch-replace]');
  let jobId = '';
  let timer = null;
  let done = false;
  let skippedHere = 0;

  // 开始前按「重新查验」勾选情况刷新每行的说明和可查验数量。
  const renderPlan = () => {
    entries.forEach((entry) => {
      const row = list.querySelector(`[data-batch-row="${entry.id}"]`);
      const note = noteFor(entry);
      row.classList.toggle('muted', !!note);
      row.querySelector('.verification-batch-state').textContent = note || waitingText(entry);
    });
    const runnable = runnableCount();
    body.querySelector('[data-batch-count]').textContent = `共 ${entries.length} 条，可立即查验 ${runnable} 条`;
    startBtn.disabled = !aiReady || !runnable;
  };

  const describe = (job) => {
    const cancelled = (job.items || []).filter((item) => item.state === 'cancelled').length;
    const parts = [job.done ? '已结束' : `进度 ${job.completed}/${job.total}`, `已保存 ${job.succeeded} 条`];
    if (job.failed) parts.push(`未完成 ${job.failed} 条`);
    if (cancelled) parts.push(`已取消 ${cancelled} 条`);
    if (skippedHere + job.skipped) parts.push(`跳过 ${skippedHere + job.skipped} 条`);
    if (job.cost > 0) parts.push(`识别费用 ${PaymentAiUI.money(job.cost)}`);
    return parts.join(' · ');
  };

  const render = (items) => {
    items.forEach((item) => {
      const row = list.querySelector(`[data-batch-row="${item.entry_id}"]`);
      if (!row) return;
      row.classList.toggle('done', item.state === 'done');
      row.classList.toggle('failed', item.state === 'failed');
      row.classList.toggle('muted', item.state === 'skipped');
      const label = stateLabels[item.state] || item.state;
      const detail = item.state === 'verifying'
        ? `${autoLabels[item.auto_state] || '自动查验中'}${item.attempts ? ` · 第 ${item.attempts} 次` : ''}`
        : (item.message || label);
      const stateNode = row.querySelector('.verification-batch-state');
      stateNode.textContent = detail;
      stateNode.title = item.state === 'failed' ? detail : '';
    });
  };

  const poll = async () => {
    if (!jobId || done) return;
    try {
      const job = await Api.invoiceVerificationBatchStatus(jobId);
      render(job.items || []);
      summary.classList.remove('hidden');
      summary.textContent = describe(job);
      if (job.done) {
        done = true;
        stopBtn.style.display = 'none';
        closeBtn.classList.remove('ghost');
        closeBtn.classList.add('primary');
        await refreshEntries();
        return;
      }
      timer = setTimeout(poll, 1500);
    } catch (err) {
      timer = setTimeout(poll, 2500);
      summary.classList.remove('hidden');
      summary.textContent = `读取进度失败：${err.message}`;
    }
  };

  const startBtn = mkBtn('开始查验', 'primary', async () => {
    startBtn.disabled = true;
    startBtn.textContent = '正在打开…';
    concurrent.disabled = true;
    if (replaceBox) replaceBox.disabled = true;
    try {
      const job = await Api.startInvoiceVerificationBatch(
        entries.filter((entry) => !noteFor(entry)).map((entry) => entry.id),
        Number(concurrent.value) || 2,
        replaceExisting,
      );
      skippedHere = entries.length - runnableCount();
      jobId = job.id;
      stopBtn.disabled = false;
      startBtn.style.display = 'none';
      timer = setTimeout(poll, 800);
    } catch (err) {
      startBtn.disabled = false;
      startBtn.textContent = '开始查验';
      concurrent.disabled = false;
      if (replaceBox) replaceBox.disabled = false;
      summary.classList.remove('hidden');
      summary.textContent = err.message;
    }
  });
  const stopBtn = mkBtn('取消剩余', 'ghost', async () => {
    if (!jobId) return;
    stopBtn.disabled = true;
    stopBtn.textContent = '正在取消…';
    try { await Api.cancelInvoiceVerificationBatch(jobId); }
    catch (err) { toast(err.message, 'err'); }
  });
  stopBtn.disabled = true;
  if (replaceBox) replaceBox.onchange = () => { replaceExisting = replaceBox.checked; renderPlan(); };
  renderPlan();
  const closeBtn = mkBtn('关闭', 'ghost', () => m.requestClose());
  const m = modal({
    title: '批量查验',
    body,
    wide: true,
    footer: [closeBtn, stopBtn, startBtn],
    // 关闭窗口会取消剩余条目，进行中先确认，避免误以为会在后台继续。
    guard: async () => !jobId || done || confirmDialog({
      title: '批量查验还在进行',
      message: '关闭窗口会取消剩余条目，已保存的查验单会保留。',
      confirmText: '取消剩余并关闭',
      cancelText: '继续查验',
    }),
    onClose: () => {
      if (timer) clearTimeout(timer);
      if (jobId && !done) Api.cancelInvoiceVerificationBatch(jobId).catch(() => {});
    },
  });
  body.querySelector('[data-open-dev-settings]')?.addEventListener('click', () => {
    // 没配 Key 时从这里直接进设置，省去自己找开发者选项。
    try { localStorage.setItem('tidoc.settings.devOptionsOpen', '1'); } catch (_) { /* 忽略 */ }
    m.close();
    openSettings();
  });
}

async function maybeSetPaidFromInvoice(entryId) {
  const entry = await Api.getEntry(entryId);
  const paid = entry.fields?.paid_amount?.current || '';
  if (!entry.total) return;
  if (paid && !sameMoney(paid, entry.total)) return;
  if (await askUseInvoiceTotal(entry.total, !!paid)) {
    if (paid) return;
    await Api.updateField(entryId, 'paid_amount', entry.total, State.currentProfileId);
  } else {
    await quickPaidFlow(entry);
  }
}

function askUseInvoiceTotal(total, alreadyDefault) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      m.close();
      resolve(value);
    };
    const body = el('div', 'hint', '付款截图已添加。');
    const m = modal({
      title: '实付金额',
      body,
      footer: [
        mkBtn('修改实付', 'ghost', () => done(false)),
        mkBtn(`${alreadyDefault ? '保持' : '按'} ${fmtMoney(total)}`, 'primary', () => done(true)),
      ],
      onClose: () => {
        if (!settled) {
          settled = true;
          resolve(false);
        }
      },
    });
  });
}

async function settlePaymentAmountAfterAdd(entryId, paymentInfos) {
  if (!paymentInfos.length) return "";
  const entry = await Api.getEntry(entryId);
  const paidField = entry.fields?.paid_amount || {};
  const paid = paidField.current || '';
  const total = entry.total || '';
  if (!State.paymentAiEnabled) {
    if (State.defaultPaidToInvoice && total && !paid) {
      await Api.updateField(entryId, 'paid_amount', total, State.currentProfileId);
      return `已按发票金额填写实付 ${fmtMoney(total)}`;
    }
    if (State.defaultPaidToInvoice && total && sameMoney(paid, total)) {
      return `付款截图已添加，实付保持 ${fmtMoney(total)}`;
    }
    return paid ? `付款截图已添加，保留当前实付 ${fmtMoney(paid)}` : '付款截图已添加';
  }
  const currentIsUserSet = !!paid
    && (paidField.value_source === 'manual' || ((!total || !sameMoney(paid, total))
      && !['payment_ai', 'payment_ocr'].includes(paidField.value_source)));
  const amounts = paymentInfos
    .map((info) => moneyText(info.paid_amount || info.payment_ai?.paid_amount || ''))
    .filter(Boolean);

  if (!amounts.length) {
    await maybeSetPaidFromInvoice(entryId);
    return "";
  }
  if (currentIsUserSet) {
    return `已识别付款 ${paymentAmountSummary(amounts)}，保留当前实付 ${fmtMoney(paid)}`;
  }

  const sum = sumMoneyText(amounts);
  const differsFromInvoice = !!total && !sameMoney(sum, total);
  if (paymentInfos.length === 1 && amounts.length === 1 && !differsFromInvoice && !paymentInfos[0].payment_ai?.needs_review) {
    await Api.setRecognizedPaidAmount(entryId, amounts[0]);
    return `已按付款截图填写实付 ${fmtMoney(amounts[0])}`;
  }

  const notes = [...new Set(paymentInfos.map(info => info.payment_ai?.reason).filter(Boolean))].join('；');
  const choice = await askUseRecognizedPaymentAmount(amounts, sum, paid, total, notes);
  if (choice === 'use') {
    await Api.setRecognizedPaidAmount(entryId, sum);
    return `已填写实付 ${fmtMoney(sum)}`;
  } else if (choice === 'manual') {
    await quickPaidFlow(entry);
  }
  return "";
}

function moneyText(value) {
  const text = String(value ?? '').replace(/,/g, '').trim();
  if (!text) return '';
  const n = Number(text);
  if (!isFinite(n) || n < 0) return '';
  return n.toFixed(2);
}

function sumMoneyText(values) {
  const cents = values.reduce((acc, v) => acc + Math.round(Number(v) * 100), 0);
  return (cents / 100).toFixed(2);
}

function paymentAmountSummary(amounts) {
  if (amounts.length === 1) return fmtMoney(amounts[0]);
  return `${amounts.map((a) => fmtMoney(a)).join(' + ')} = ${fmtMoney(sumMoneyText(amounts))}`;
}

function askUseRecognizedPaymentAmount(amounts, sum, currentPaid = '', invoiceTotal = '', notes = '') {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      m.close();
      resolve(value);
    };
    const body = el('div');
    body.innerHTML = `
      <div class="hint">识别到付款金额：${esc(paymentAmountSummary(amounts))}</div>
      ${notes ? `<div class="hint warn">${esc(notes)}</div>` : ''}
      ${invoiceTotal ? `<div class="hint">发票金额：${fmtMoney(invoiceTotal)}${
        sameMoney(sum, invoiceTotal) ? '' : '，与截图金额不一致，请确认。'
      }</div>` : ''}`;
    const m = modal({
      title: '实付金额',
      body,
      footer: [
        mkBtn(currentPaid ? `保持当前 ${fmtMoney(currentPaid)}` : '暂不修改', 'ghost', () => done('keep')),
        mkBtn('手动填写', 'ghost', () => done('manual')),
        mkBtn(`按截图 ${fmtMoney(sum)}`, 'primary', () => done('use')),
      ],
      onClose: () => {
        if (!settled) {
          settled = true;
          resolve('keep');
        }
      },
    });
  });
}

function openEntryMenu(x, y, e, options) {
  const menu = el('div', 'entry-context-menu');
  // keys：右侧淡色显示的对应按键，只给键盘上能直接做到的项。
  const item = (label, fn, { danger = false, keys = '', icon = '' } = {}) => {
    const ico = icon ? uiIcon(icon, 14) : '';
    const b = el('button', danger ? 'danger' : '', `${ico}<span>${esc(label)}</span>${keys ? `<kbd>${esc(keys)}</kbd>` : ''}`);
    if (keys) b.classList.add('with-keys');
    b.onclick = async () => { closeEntryMenu({ restoreFocus: true }); await fn(); };
    menu.appendChild(b);
  };
  const sep = () => {
    if (!menu.lastElementChild || menu.lastElementChild.classList.contains('menu-sep')) return;
    const d = el('div', 'menu-sep');
    d.setAttribute('role', 'separator');
    menu.appendChild(d);
  };
  const reimbLocked = isEntryReimbursed(e);
  if (reimbLocked) {
    item('打开详情', () => openEntryDetail(e.id), { keys: 'Enter', icon: 'eye' });
    sep();
    item('编辑条目备注', () => quickNoteFlow(e), { icon: 'note' });
    item('打标签', () => tagSelectionFlow([e.id]), { icon: 'tag' });
    if (actualBatchId()) item('批次催办备注', () => batchEntryNoteFlow(e), { icon: 'pencil' });
    sep();
    item('导出', () => doExport([e.id]), { icon: 'upload' });
    item('打印', () => openPrintDialog([e.id]), { icon: 'doc' });
    showContextMenu(menu, x, y, options);
    return;
  }
  // 方案关掉快捷操作或隐藏起来的材料角色不进菜单；旧条目没有方案角色时保持原有菜单。
  const hasRoles = !!e.material_roles?.length;
  const roleQuick = (roleId) => {
    const role = entryMaterialRole(e, roleId);
    return hasRoles ? !!role && role.presentation !== 'hidden' && !!role.quick_action : true;
  };
  item('打开详情', () => openEntryDetail(e.id), { keys: 'Enter', icon: 'eye' });
  sep();
  item('填写实付金额', () => quickPaidFlow(e), { icon: 'wallet' });
  if (roleQuick('payment_screenshot')) item('添加付款截图', () => quickAddAttachment(e.id, 'payment_screenshot'), { icon: 'image' });
  if (roleQuick('inspection_pdf') && verificationVisible(e) && !(typeof RailwayUI !== 'undefined' && RailwayUI.isRailway(e))) item(e.has_inspection ? '重新在线查验' : '在线查验', () => onlineVerificationFlow(e.id), { icon: 'inspect' });
  if (roleQuick('inspection_pdf')) item('上传已有查验单', () => quickAddAttachment(e.id, 'inspection_pdf'), { icon: 'upload' });
  item('添加发票 PDF', () => quickAddAttachment(e.id, 'invoice_pdf'), { icon: 'pdf' });
  if (cloudRecognitionVisible()) item('云识别', () => openOcrDialog([e.id]), { icon: 'cloud' });
  sep();
  item('编辑条目备注', () => quickNoteFlow(e), { icon: 'note' });
  item('打标签', () => tagSelectionFlow([e.id]), { icon: 'tag' });
  // 有待核对的提醒时，可以直接跳到同类提醒，或在不打开详情的情况下整条标为已核对。
  (e.check_open || []).forEach((id) => {
    if (State.quickView === 'warning' && State.checkCategory === id) return;
    item(`只看「${id === 'other' ? '其他' : CHECK_CATEGORY_LABEL[id]}」提醒`, () => setQuickView('warning', id), { icon: 'filter' });
  });
  if (e.check_status === 'warning' && (e.check_open || []).length) {
    item('提醒全部标为已核对', async () => {
      const texts = (e.check_lines || []).filter((line) => !line.reviewed).map((line) => line.text);
      try {
        const detail = await Api.reviewCheckLines(e.id, texts, true, State.currentProfileId);
        await syncEntryAfterChange(e.id, { affectsStatus: true }, detail);
        toast(`已核对 ${texts.length} 条提醒`, 'ok');
      } catch (err) { toast(err.message, 'err'); }
    }, { icon: 'checkCircle' });
  }
  if (actualBatchId()) item('批次催办备注', () => batchEntryNoteFlow(e), { icon: 'pencil' });
  if (actualBatchId()) item('移动到其他批次…', () => addSelectionToBatch([e.id]), { icon: 'folder' });
  item(actualBatchId() ? '移出当前批次' : '批次', async () => {
    if (actualBatchId()) {
      try {
        if (typeof HubUI !== 'undefined' && typeof HubUI.confirmAndWithdrawBeforeBatchLeave === 'function') {
          if (!(await HubUI.confirmAndWithdrawBeforeBatchLeave([e.id], ''))) return;
        }
        const r = await Api.removeEntriesFromBatch(actualBatchId(), [e.id]);
        State.selected.delete(e.id);
        await refreshEntries();
        toast(r.removed ? '已移出当前批次' : '条目已不在当前批次', 'ok');
      } catch (err) { toast(err.message, 'err'); }
      return;
    }
    await addSelectionToBatch([e.id]);
  }, { icon: actualBatchId() ? 'folderOutput' : 'folder' });
  if (HubUI.isConnected()) {
    const hubLinked = HubUI.matchesCurrentHub(e.hub) && e.hub?.space_id && e.hub?.review_state !== 'withdrawn';
    const inSharedBatch = typeof HubUI.entrySharedBatch === 'function' ? HubUI.entrySharedBatch(e) : null;
    const canPushItem = (hubLinked && (e.hub?.review_state !== 'locked' || HubUI.isAdmin()))
      || (!hubLinked && !!inSharedBatch);
    const canReviewItem = HubUI.matchesCurrentHub(e.hub) && HubUI.isAdmin() && e.hub.review_state !== 'withdrawn';
    const canWithdrawItem = HubUI.matchesCurrentHub(e.hub) && e.hub.review_state !== 'withdrawn'
      && (e.hub.review_state !== 'locked' || HubUI.isAdmin());
    if (canPushItem || canReviewItem || canWithdrawItem) sep();
    if (hubLinked && (e.hub?.review_state !== 'locked' || HubUI.isAdmin())) {
      item('上传更新到共享区', () => HubUI.pushEntryUpdate(e), { icon: 'cloudUpload' });
    } else if (!hubLinked && inSharedBatch) {
      item('上传到当前共享区', () => HubUI.pushEntryUpdate(e), { icon: 'cloudUpload' });
    }
    if (canReviewItem) {
      if (typeof HubUI.canQuickApprove === 'function' && HubUI.canQuickApprove(e)) {
        item('审核通过并锁定', () => HubUI.quickApproveEntry(e), { icon: 'checkCircle' });
        item('退回修改…', () => HubUI.openReturnDialog(e), { icon: 'rotateCcw' });
      } else if (typeof HubUI.canRevertReview === 'function' && HubUI.canRevertReview(e)) {
        item('恢复待审核', () => HubUI.quickRevertReview(e), { icon: 'rotateCcw' });
      }
      item('共享区审核状态', () => HubUI.openReviewDialog(e), { icon: 'checkCircle' });
    }
    if (canWithdrawItem) {
      item('从共享区撤回', () => HubUI.withdrawEntryFlow(e), { icon: 'rotateCcw' });
    }
  }
  sep();
  item('删除条目', () => quickDelete(e), { danger: true, icon: 'trash' });
  showContextMenu(menu, x, y, options);
}

// 卡片提醒弹层沿用详情的提醒行，只在明确点击核对或撤销按钮时更新。
function openCheckMenu(x, y, e) {
  const lines = e.check_lines || [];
  if (!lines.length) { openEntryDetail(e.id); return; }
  const run = async (texts, reviewed) => {
    closeEntryMenu({ restoreFocus: true });
    try {
      const detail = await Api.reviewCheckLines(e.id, texts, reviewed, State.currentProfileId);
      await syncEntryAfterChange(e.id, { affectsStatus: true }, detail);
      toast(reviewed ? `已核对 ${texts.length} 条提醒` : '已撤销核对', 'ok');
    } catch (err) { toast(err.message, 'err'); }
  };
  const menu = el('div', 'entry-context-menu check-menu');
  menu.innerHTML = checkLinesHtml(e);
  menu.querySelectorAll('[data-check-review]').forEach((button) => {
    button.onclick = () => {
      const line = lines[Number(button.dataset.checkReview)];
      if (line) run([line.text], button.dataset.reviewed === '1');
    };
  });
  const all = menu.querySelector('[data-check-review-all]');
  if (all) all.onclick = () => run(lines.filter((line) => !line.reviewed).map((line) => line.text), true);
  showContextMenu(menu, x, y);
}

// 「识别提醒」视图里多选后一起核对：所选条目当前的提醒全部标为已核对，有严重问题的跳过。
async function batchReviewChecks() {
  const ids = [...State.selected];
  if (!ids.length) return;
  if (selectionHasReimbursed(ids)) {
    toast('所选条目包含已报销封口条目，不可核对修改；如需调整请先撤回已报销', 'err');
    return;
  }
  try {
    const result = await Api.reviewAllCheckLines(ids, State.currentProfileId);
    State.selected.clear();
    await refreshEntries();
    if (result.lines) toast(`已核对 ${result.entries} 个条目的 ${result.lines} 条提醒`, 'ok');
    else toast('所选条目没有待核对的提醒');
  } catch (err) { toast(err.message, 'err'); }
}

/*
 * 右键菜单的共用部分：定位、键盘操作和关闭。鼠标右键打开时焦点不动；键盘打开
 * （options.keyboard：菜单键、Shift+F10、回车点「⋯」）时焦点进入菜单，↑↓ 移动并首尾循环，
 * Home/End 跳到头尾，Enter 或空格执行，Esc 或 Tab 关闭并把焦点还给打开前的位置。
 */
function showContextMenu(menu, x, y, { keyboard = false } = {}) {
  closeEntryMenu();
  const items = [...menu.querySelectorAll('button')];
  menu.setAttribute('role', 'menu');
  if (keyboard) menu.dataset.keyboard = '1';
  items.forEach((item) => { item.setAttribute('role', 'menuitem'); item.tabIndex = -1; });
  document.body.appendChild(menu);
  if (window.TidocUI?.positionFloating) {
    window.TidocUI.positionFloating(menu, { x, y, width: 0, height: 0 }, {
      placement: 'bottom-start',
      offset: 2,
      padding: 8,
      zIndexBase: 120,
    });
  } else {
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8)) + 'px';
  }
  if (keyboard) {
    menu.dataset.state = 'open';
  } else {
    requestAnimationFrame(() => { if (menu.isConnected) menu.dataset.state = 'open'; });
  }
  const focusItem = (index) => items[(index + items.length) % items.length]?.focus();
  menu._opener = document.activeElement;
  menu._onKeydown = (ev) => {
    const current = items.indexOf(document.activeElement);
    const handled = () => { ev.preventDefault(); ev.stopPropagation(); };
    if (ev.key === 'Escape') { handled(); closeEntryMenu({ restoreFocus: true }); }
    else if (ev.key === 'Tab') { ev.preventDefault(); closeEntryMenu({ restoreFocus: true }); }
    else if (ev.key === 'ArrowDown') { handled(); focusItem(current + 1); }
    else if (ev.key === 'ArrowUp') { handled(); focusItem(current < 0 ? -1 : current - 1); }
    else if (ev.key === 'Home') { handled(); focusItem(0); }
    else if (ev.key === 'End') { handled(); focusItem(-1); }
    // 在菜单外按了别的键：菜单收起，这个键照常生效。
    else if (!menu.contains(ev.target) && !['Shift', 'Control', 'Alt', 'Meta'].includes(ev.key)) closeEntryMenu();
  };
  menu._onViewport = (ev) => {
    if (ev && ev.target instanceof Node && menu.contains(ev.target)) return;
    closeEntryMenu();
  };
  document.addEventListener('keydown', menu._onKeydown, true);
  window.addEventListener('resize', menu._onViewport, true);
  window.addEventListener('scroll', menu._onViewport, true);
  setTimeout(() => { if (menu.isConnected) document.addEventListener('click', closeEntryMenu, { once: true }); }, 0);
  if (keyboard) items[0]?.focus();
}

async function batchEntryNoteFlow(e) {
  const batch = State.currentBatch || await Api.getBatch(actualBatchId());
  const body = el('div');
  body.innerHTML = `<div class="form-row"><textarea id="batchEntryNote" rows="4" placeholder="这条在本批次中的催办事项">${esc(batch?.entry_notes?.[e.id] || '')}</textarea></div>`;
  const m = modal({
    title: '批次催办备注', body,
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      mkBtn('保存', 'primary', async () => {
        try {
          await Api.setBatchEntryNote(actualBatchId(), e.id, body.querySelector('#batchEntryNote').value.trim());
          m.close(); await refreshEntries(); toast('批次备注已保存', 'ok');
        } catch (err) { toast(err.message, 'err'); }
      }),
    ],
  });
  setTimeout(() => body.querySelector('#batchEntryNote')?.focus(), 20);
}

function closeEntryMenu({ restoreFocus = false } = {}) {
  const menu = $('.entry-context-menu');
  if (!menu) return;
  document.removeEventListener('keydown', menu._onKeydown, true);
  window.removeEventListener('resize', menu._onViewport, true);
  window.removeEventListener('scroll', menu._onViewport, true);
  document.removeEventListener('click', closeEntryMenu);
  menu.remove();
  if (restoreFocus && menu._opener?.isConnected) menu._opener.focus({ preventScroll: true });
}

async function quickNoteFlow(e) {
  const cur = (await Api.getEntry(e.id)).fields?.notes?.current || '';
  const body = el('div');
  body.innerHTML = `
    <div class="form-row" style="margin-top:14px">
      <label>条目备注</label>
      <textarea id="qnInput" rows="5" style="width:100%;font-family:inherit;font-size:13px;padding:10px;border-radius:9px;border:1px solid var(--line);resize:vertical">${esc(cur)}</textarea>
    </div>`;
  const m = modal({
    title: '条目备注', body,
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      mkBtn('保存', 'primary', async () => {
        try { await Api.updateField(e.id, 'notes', body.querySelector('#qnInput').value, State.currentProfileId); m.close(); await syncEntryAfterChange(e.id, { searchable: true, notes: true }); toast('备注已保存', 'ok'); }
        catch (err) { toast(err.message, 'err'); }
      }),
    ],
  });
}
async function quickDelete(e) {
  if (!confirm(`确认删除「${e.seller || '该条目'}」？此操作不可撤销。`)) return;
  try {
    const result = await Api.deleteEntry(e.id);
    State.selected.delete(e.id);
    if (State.lastSelectedId === e.id) State.lastSelectedId = null;
    await refreshEntries();
    toast(result.cleanup_warning || '已删除', result.cleanup_warning ? 'err' : 'ok');
  }
  catch (err) { toast(err.message, 'err'); }
}

// ------------------------------------------------------------------ 事件
function bindEvents() {
  $$('.chip-select select, .sort-chip select').forEach((select) => {
    select.addEventListener('change', () => requestAnimationFrame(() => select.blur()));
  });

  $$('[data-view]').forEach((btn) => {
    btn.onclick = () => setQuickView(btn.dataset.view);
  });
  $('#viewPresets')?.addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    const buttons = $$('[data-view]:not(.hidden)', $('#viewPresets'));
    const idx = buttons.indexOf(document.activeElement);
    if (idx < 0 || buttons.length < 2) return;
    ev.preventDefault();
    const next = buttons[(idx + (ev.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length];
    next.focus();
    next.click();
  });

  let kwTimer = null;
  const relist = () => { syncFilterControlStates(); return refreshEntries(); };
  const queueRelist = () => { clearTimeout(kwTimer); kwTimer = setTimeout(() => { kwTimer = null; relist(); }, 220); };
  $('#filterTitle').onchange = () => { State.activeTitle = $('#filterTitle').value; relist(); };
  $('#filterCheck').onchange = () => {
    State.quickView = 'all';
    State.checkCategory = '';
    updateQuickViewButtons();
    if (typeof HubUI !== 'undefined') HubUI.renderBatchBar();
    relist();
  };
  $('#filterProfile').onchange = relist;
  $('#sortSelect').onchange = () => {
    const field = $('#sortSelect').value;
    State.sortDir = SORT_DEFAULT_DIR[field] || 'desc';
    persistViewPreference(VIEW_SORT_KEY, field);
    persistViewPreference(VIEW_SORT_DIR_KEY, State.sortDir);
    syncSortDirButton();
    relist();
  };
  syncSortDirButton();
  $('#sortDirBtn').onclick = () => {
    State.sortDir = State.sortDir === 'asc' ? 'desc' : 'asc';
    persistViewPreference(VIEW_SORT_DIR_KEY, State.sortDir);
    syncSortDirButton();
    relist();
  };
  $$('[data-group-by]').forEach((button) => {
    button.onclick = () => toggleEntryGrouping(button.dataset.groupBy);
  });
  $$('[data-date-range]').forEach((btn) => {
    btn.onclick = () => {
      const [from, to] = dateRangeOf(btn.dataset.dateRange);
      $('#filterDateFrom').value = from;
      $('#filterDateTo').value = to;
      relist();
    };
  });
  $('#filterKeyword').oninput = () => { showSearchHintIfEmpty(); syncFilterControlStates(); queueRelist(); };
  // 搜索框里按 ↓ 或 Enter：搜索词立即生效，焦点落到结果列表的当前卡片上。
  $('#filterKeyword').addEventListener('keydown', async (ev) => {
    if (ev.isComposing || (ev.key !== 'Enter' && ev.key !== 'ArrowDown')) return;
    ev.preventDefault();
    if (kwTimer !== null) { clearTimeout(kwTimer); kwTimer = null; await relist(); }
    focusEntryCard(State.focusedEntryId);
  });
  $('#searchClear').onclick = () => {
    $('#filterKeyword').value = '';
    showSearchHintIfEmpty();
    clearTimeout(kwTimer);
    kwTimer = null;
    relist();
    $('#filterKeyword').focus();
  };
  $('#filterAmountMin').oninput = () => { syncFilterControlStates(); queueRelist(); };
  $('#filterAmountMax').oninput = () => { syncFilterControlStates(); queueRelist(); };
  $('#filterDateFrom').onchange = relist;
  $('#filterDateTo').onchange = relist;

  $('#advancedToggle').onclick = () => {
    const p = $('#advancedPanel');
    p.classList.toggle('hidden');
    $('#advancedToggle').classList.toggle('active', !p.classList.contains('hidden'));
    $('#advancedToggle').setAttribute('aria-expanded', p.classList.contains('hidden') ? 'false' : 'true');
    if (typeof RailwayUI !== 'undefined') RailwayUI.syncControls();
  };
  $('#clearFilters').onclick = () => clearAllFilters();
  if (typeof RailwayUI !== 'undefined') RailwayUI.bind(relist);


  $('#newEntryBtn').onclick = openNewEntry;
  $('#batchImportBtn').onclick = openBatchImport;
  $('#settingsBtn').onclick = openSettings;
  $('#updateActionBtn').onclick = handleTopbarUpdateAction;
  $('#themeToggle').onclick = toggleTheme;
  $('#docsBtn').onclick = () => Api.openExternalUrl(DOCS_SITE_URL).catch((e) => toast(e.message, 'err'));
  $('#appTitle').onclick = () => Api.openExternalUrl('https://github.com/totok22/tidoc').catch((e) => toast(e.message, 'err'));
  $('#appTitle').onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      $('#appTitle').click();
    }
  };
  $('#emptyNew').onclick = () => openNewEntry();
  $('#hubBtn').onclick = () => HubUI.openWorkspace();
  $('#actionImport').onclick = doImport;

  $('#clearSelBtn').onclick = clearEntrySelection;
  $('#selectAllBtn').onclick = toggleSelectAllVisible;
  $('#addToBatchBtn').onclick = addSelectionToBatch;
  $('#tagBtn').onclick = () => tagSelectionFlow();
  $('#tagBtn').oncontextmenu = event => {
    event.preventDefault();
    const ids = [...State.selected];
    if (selectionHasReimbursed(ids)) {
      toast('所选条目包含已报销封口条目，不可批量填写报账信息', 'err');
      return;
    }
    AdapterUI.batchFill(ids);
  };
  $('#changeProfileBtn').onclick = () => changeSelectionProfile();
  $('#batchReviewBtn').onclick = batchReviewChecks;
  $('#batchReparseBtn').onclick = batchReparse;
  $('#batchOcrBtn').onclick = () => openOcrDialog([...State.selected]);
  $('#batchVerificationBtn').onclick = () => openBatchVerification([...State.selected]);
  $('#batchSummaryBtn').onclick = () => exportSummary([...State.selected]);
  $('#batchExportBtn').onclick = () => doExport([...State.selected]);
  $('#batchHubReviewBtn').onclick = () => HubUI.openBatchReviewDialog([...State.selected]);
  $('#batchPrintBtn').onclick = () => openPrintDialog([...State.selected]);
  $('#batchDeleteBtn').onclick = batchDelete;

  // 新增筛选维度
  $('#filterTag').onchange = () => { State.tagFilter = $('#filterTag').value; relist(); };
  $('#filterHubReview')?.addEventListener('change', () => {
    if (State.quickView === 'hub_needs_fix' || State.quickView === 'hub_updated') {
      State.quickView = 'all';
      updateQuickViewButtons();
    }
    if (typeof HubUI !== 'undefined' && typeof HubUI.renderBatchBar === 'function') HubUI.renderBatchBar();
    relist();
  });
  $('#filterNotes').onchange = () => { State.notesFilter = $('#filterNotes').value; relist(); };
  $('#filterPaymentCount').onchange = () => { State.paymentCountFilter = $('#filterPaymentCount').value; relist(); };
  setupGlobalDrop();
  setupClipboardUpload();
  $('#entryList').addEventListener('keydown', stepEntryTab);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const activeModal = $('#modalRoot').lastChild;
      if (activeModal?._closeModal) {
        e.preventDefault();
        activeModal._closeModal();
        return;
      }
    }
    // 弹窗打开时，列表快捷键（/、n、t、?、Cmd+A）不应作用到后面的页面。
    if ($('#modalRoot').lastChild) return;
    if (e.target?.isContentEditable || e.target.matches?.('input, textarea, select')) {   // 事件目标可能是 document（脚本派发的事件），没有 matches
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;   // Cmd/Ctrl+N 等组合键不当作单键快捷键
    if (e.key === '/' && plain) { e.preventDefault(); $('#filterKeyword').focus(); }
    else if (e.key.toLowerCase() === 'n' && plain) openNewEntry();
    else if (e.key === '?' && plain) { e.preventDefault(); openShortcutHelp(); }
    else if (e.key.toLowerCase() === 't' && plain && State.selected.size) tagSelectionFlow();
    else if (e.key === 'Escape' && State.selected.size) {
      clearEntrySelection();
    }
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); selectAllVisible(); }
  });
}

function clearAllFilters() {
  resetNonBatchFilters();
  State.batchFilter = '';
  persistViewPreference(VIEW_BATCH_FILTER_KEY, '');
  State.hubScopeBatchId = '';
  State.hubScopeEntries = null;
  syncFilterControlStates();
  renderBatchFolders();
  if (typeof HubUI !== 'undefined' && typeof HubUI.renderBatchBar === 'function') HubUI.renderBatchBar();
  refreshEntries();
}

// ------------------------------------------------------------------ 通用弹层
let modalSequence = 0;
const MODAL_FOCUSABLE = 'button, [href], input, select, textarea, summary, [tabindex]';
// 回车可以提交的单行输入类型；搜索框、复选框、文件框等不算。
const TEXT_FIELD_TYPES = new Set(['text', 'number', 'email', 'url', 'tel', 'password', 'date', 'time', 'datetime-local', 'month', 'week']);

const isFocusable = (node) => !node.disabled && node.tabIndex >= 0
  && !node.closest('[hidden], [inert]') && node.getClientRects().length > 0;
const findModalByKey = (key) => $(`#modalRoot [data-modal-key="${key}"]`);

// 只有最上层弹窗可交互：下层弹窗和主界面设为 inert，键盘焦点和点击都不会漏到后面。
function syncModalLayers() {
  const masks = [...$('#modalRoot').children];
  masks.forEach((mask, index) => {
    const inert = index < masks.length - 1;
    if (mask.inert !== inert) mask.inert = inert;
    mask.style.zIndex = String(51 + index);
  });
  const app = $('#app');
  if (app && app.inert !== (masks.length > 0)) app.inert = masks.length > 0;
}

/*
 * 选项：
 * - key：同一 key 的弹窗同时只开一个，重复打开时聚焦已有的并返回它。
 * - guard：用户主动关闭（关闭按钮、点遮罩、Esc）前的确认，返回 false 则不关；程序调用 close() 不受影响。
 * - transient：临时确认类弹窗，关闭后不触发下层弹窗的 _onResume。
 * - replace：就地替换同类弹窗（刷新用），跳过入场动画并沿用原弹窗的焦点归还目标。
 * 下层弹窗可设置 mask._onResume，在上层弹窗关闭、它重新成为最上层时被调用。
 */
function modal({ title, subhead, titleChip, headerActions = [], body, footer, wide, compact, onClose, key, guard, transient, replace }) {
  const existing = key && !replace ? findModalByKey(key) : null;
  if (existing) {
    $('.modal', existing)?.focus({ preventScroll: true });
    return existing._api;
  }
  // 替换已显示的加载窗口时，新窗口从它当前的高度和透明度接着过渡，而不是先消失再弹出。
  const replacedBox = replace?.isConnected && !replace.classList.contains('is-deferred') ? $('.modal', replace) : null;
  const from = replacedBox ? {
    // 布局尺寸不受入场缩放影响，宽度比较和高度过渡都按它计算。
    width: replacedBox.offsetWidth,
    height: replacedBox.offsetHeight,
    opacity: Number(getComputedStyle(replacedBox).opacity),
    transform: getComputedStyle(replacedBox).transform,
    scrim: Number(getComputedStyle(replace).opacity),
  } : null;
  const mask = el('div', 'modal-mask' + (from ? ' is-replacing' : ''));
  const box = el('div', 'modal' + (wide ? ' wide' : compact ? ' compact' : ''));
  const titleId = 'modal-title-' + (++modalSequence);
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-labelledby', titleId);
  box.tabIndex = -1;
  if (key) mask.dataset.modalKey = key;
  const head = el('div', 'modal-head');
  const titleRow = el('div', 'modal-title-row');
  if (titleChip) titleRow.appendChild(el('span', 'title-chip lg ' + titleChip.cls, esc(titleChip.text)));
  const titleCopy = el('div', 'modal-title-copy');
  const heading = el('h2', null, esc(title));
  heading.id = titleId;
  titleCopy.appendChild(heading);
  if (subhead) titleCopy.appendChild(el('div', 'modal-subhead', esc(subhead)));
  titleRow.appendChild(titleCopy);
  head.appendChild(titleRow);
  const closeBtn = el('button', 'modal-close', CLOSE_ICON);
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', '关闭');
  const actions = (headerActions || []).filter(Boolean);
  if (actions.length) {
    const actionWrap = el('div', 'modal-head-actions');
    actions.forEach((node) => actionWrap.appendChild(node));
    actionWrap.appendChild(closeBtn);
    head.appendChild(actionWrap);
  } else {
    head.appendChild(closeBtn);
  }
  const bodyEl = el('div', 'modal-body');
  if (typeof body === 'string') bodyEl.innerHTML = body; else bodyEl.appendChild(body);
  const foot = el('div', 'modal-foot');
  (footer || []).forEach((b) => foot.appendChild(b));

  box.append(head, bodyEl, foot);
  mask.appendChild(box);
  // 记住打开前的焦点位置，关闭后归还；就地替换时沿用原弹窗的归还目标。
  const active = document.activeElement;
  const opener = replace?._opener || (active instanceof HTMLElement && active !== document.body ? active : null);
  mask._opener = opener;
  // 就地替换时插回原来的层级位置，不能盖到之后才打开的子页面上面。
  if (replace?.isConnected) {
    replace.after(mask);
    // 被替换的窗口在关闭前不再参与绘制，避免两层遮罩叠在一起变暗。
    replace.classList.add('is-replaced');
  } else $('#modalRoot').appendChild(mask);
  syncModalLayers();
  if (from) continueModalTransition(mask, box, bodyEl, from);

  let closed = false;
  let asking = false;
  const close = () => {
    if (closed) return;
    closed = true;
    const root = $('#modalRoot');
    const wasTop = root.lastChild === mask;
    if (wasTop) fadeOutModal(mask);
    mask.remove();
    window.TidocSelect?.prune();
    syncModalLayers();
    const top = root.lastChild;
    if (wasTop) {
      const restore = mask._opener;
      if (restore?.isConnected) restore.focus({ preventScroll: true });
      if (top && !transient) setTimeout(() => {
        if (top.isConnected) top._onResume?.(mask);
      }, 0);
    }
    if (onClose) onClose();
    if (!top) setTimeout(() => handleSecondaryLaunch(), 0);
  };
  const requestClose = async () => {
    if (closed || asking) return;
    asking = true;
    try { if (guard && !(await guard())) return; } finally { asking = false; }
    close();
  };
  mask._closeModal = requestClose;
  closeBtn.onclick = requestClose;
  // 只有按下和松开都落在遮罩上才算"点遮罩关闭"；在弹窗里选文字拖到遮罩上松手不应关闭。
  let pressedOnMask = false;
  mask.addEventListener('mousedown', (e) => { pressedOnMask = e.target === mask; });
  mask.addEventListener('click', (e) => {
    // 尚未显示的加载窗口是透明的，误点不应取消正在进行的打开。
    const direct = pressedOnMask && e.target === mask && !mask.classList.contains('is-deferred');
    pressedOnMask = false;
    if (direct) requestClose();
  });
  // 焦点留在最上层弹窗内循环。
  mask.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const items = [...box.querySelectorAll(MODAL_FOCUSABLE)].filter(isFocusable);
    if (!items.length) { e.preventDefault(); box.focus(); return; }
    const first = items[0], last = items[items.length - 1], current = document.activeElement;
    if (e.shiftKey && (current === first || current === box)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && current === last) { e.preventDefault(); first.focus(); }
  });
  // Enter 等于点默认按钮（页脚最右边的主按钮；只有一个按钮的提示窗口就是它）。
  // 在单行输入框里回车，或在简单窗口里直接回车时生效；按钮、下拉里的回车保持原样，
  // 多行文本框里回车是换行，Ctrl/Cmd + Enter 才提交；输入法组字时的回车只确认文字。
  mask.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || e.repeat || e.altKey || e.shiftKey) return;
    const target = e.target;
    const multiline = target instanceof HTMLTextAreaElement;
    const singleLine = target instanceof HTMLInputElement && TEXT_FIELD_TYPES.has(target.type);
    const onFrame = target === box || target === mask;
    const buttons = [...foot.querySelectorAll('button')];
    if (multiline ? !(e.ctrlKey || e.metaKey) : !(singleLine || (onFrame && (compact || buttons.length === 1)))) return;
    const primary = buttons.filter((b) => !b.disabled && b.classList.contains('primary')).pop();
    const lone = onFrame && buttons.length === 1 && !buttons[0].disabled && !buttons[0].classList.contains('danger')
      ? buttons[0] : null;
    const button = primary || lone;
    if (!button) return;
    e.preventDefault();
    button.click();
  });
  // 弹窗里的下拉是 innerHTML 直接生成的，创建后统一接入自绘组件
  enhanceNativeSelects(bodyEl);
  setupInlineProfileCreation(bodyEl);
  box.focus({ preventScroll: true });
  // 内容从文本框开始的窗口，直接把光标放进去，打开就能输入；以下拉或按钮开头的窗口保持焦点在窗口上。
  const firstControl = [...bodyEl.querySelectorAll(MODAL_FOCUSABLE)].find(isFocusable);
  if (firstControl instanceof HTMLTextAreaElement
      || (firstControl instanceof HTMLInputElement && TEXT_FIELD_TYPES.has(firstControl.type))) {
    firstControl.focus({ preventScroll: true });
    try { firstControl.setSelectionRange(firstControl.value.length, firstControl.value.length); } catch (e) { /* number、date 没有光标位置 */ }
  }
  const api = { mask, body: bodyEl, close, requestClose, foot };
  mask._api = api;
  return api;
}

// 确认弹窗：代替原生 confirm()，样式与键盘行为和其他弹窗一致。危险操作默认聚焦"取消"，避免回车误确认。
function confirmDialog({ title, message, confirmText = '确定', cancelText = '取消', danger = false }) {
  return new Promise((resolve) => {
    let decided = false;
    let dialog;
    const finish = (value) => {
      if (decided) return;
      decided = true;
      dialog.close();
      resolve(value);
    };
    const body = el('p', 'confirm-message');
    body.textContent = message;
    const cancelBtn = mkBtn(cancelText, 'ghost', () => finish(false));
    const okBtn = mkBtn(confirmText, danger ? 'danger' : 'primary', () => finish(true));
    dialog = modal({ title, compact: true, body, transient: true, onClose: () => finish(false), footer: [cancelBtn, okBtn] });
    (danger ? cancelBtn : okBtn).focus();
  });
}

// 同一类弹窗在加载期间或已打开时不再重复打开（连点按钮、快捷键重复触发）。
// 加载窗口先以透明状态占住层级（防止重复打开、挡住背后的误操作），100 ms 内加载完成就直接显示
// 最终窗口；更慢时才显示与最终窗口同宽的加载窗口，内容到达后由 modal() 平滑过渡过去。
const MODAL_LOADING_DELAY = 100;
async function openOnce(key, open, title = '正在打开…', { wide = false, compact = false } = {}) {
  const existing = findModalByKey(key);
  if (existing) { $('.modal', existing)?.focus({ preventScroll: true }); return undefined; }
  const body = el('div', 'modal-loading' + (wide ? ' wide' : ''), `
    <span class="modal-loading-line"></span>
    <span class="modal-loading-line"></span>
    <span class="modal-loading-line short"></span>
    <span class="sr-only">正在读取，请稍候…</span>`);
  body.setAttribute('role', 'status');
  const pending = modal({ title, key, body, wide, compact, footer: [mkBtn('关闭', 'ghost', () => pending.close())] });
  pending.mask.classList.add('is-deferred');
  const reveal = setTimeout(() => pending.mask.classList.remove('is-deferred'), MODAL_LOADING_DELAY);
  try { return await open(pending); } finally { clearTimeout(reveal); pending.close(); }
}

const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const MODAL_EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';

// 新窗口接替加载窗口：遮罩保持当前深浅，窗口从加载窗口的高度、透明度和位移过渡到最终状态；
// 宽度不同时只过渡透明度，避免逐帧重新排版正文。
function continueModalTransition(mask, box, bodyEl, from) {
  if (prefersReducedMotion() || !box.animate) return;
  const to = { width: box.offsetWidth, height: box.offsetHeight };
  const sameWidth = Math.abs(to.width - from.width) < 2;
  const start = { opacity: from.opacity, transform: from.transform === 'none' ? 'none' : from.transform };
  const end = { opacity: 1, transform: 'none' };
  if (sameWidth && Math.abs(to.height - from.height) > 2) {
    start.height = `${from.height}px`;
    end.height = `${to.height}px`;
  }
  box.animate([start, end], { duration: 200, easing: MODAL_EASE });
  bodyEl.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, delay: 40, easing: 'ease-out', fill: 'backwards' });
  if (from.scrim < 1) mask.animate([{ opacity: from.scrim }, { opacity: 1 }], { duration: 120, easing: 'ease-out' });
}

// 关闭时留一个不可交互的快照淡出，原窗口立即移除，焦点和下层窗口的恢复逻辑不受影响。
function fadeOutModal(mask) {
  if (prefersReducedMotion() || mask.classList.contains('is-deferred') || mask.classList.contains('is-replaced')) return;
  const ghost = mask.cloneNode(true);
  if (!ghost.animate) return;
  const sources = mask.querySelectorAll('input, textarea, select');
  ghost.querySelectorAll('input, textarea, select').forEach((node, index) => {
    const source = sources[index];
    if (!source) return;
    if (node.type === 'checkbox' || node.type === 'radio') node.checked = source.checked;
    else node.value = source.value;
  });
  ghost.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
  ghost.removeAttribute('data-modal-key');
  ghost.classList.add('is-leaving');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  ghost.style.zIndex = mask.style.zIndex;
  document.body.appendChild(ghost);
  const sourceBody = $('.modal-body', mask), ghostBody = $('.modal-body', ghost);
  if (sourceBody && ghostBody) ghostBody.scrollTop = sourceBody.scrollTop;
  const remove = () => ghost.remove();
  ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: MODAL_EASE }).finished.then(remove, remove);
  // 窗口隐藏或最小化时动画可能暂停，快照不能因此一直留着。
  setTimeout(remove, 400);
  $('.modal', ghost)?.animate([{ transform: 'none' }, { transform: 'translateY(4px) scale(.975)' }], { duration: 150, easing: MODAL_EASE });
}

// 已打开的窗口内容大幅变化（加载完成、切换步骤）时，窗口高度平滑过渡到新内容。
function morphModalHeight(dialog, update) {
  const box = dialog?.mask ? $('.modal', dialog.mask) : null;
  const before = box?.offsetHeight;
  update();
  if (!box || !box.animate || prefersReducedMotion() || !box.isConnected) return;
  const after = box.offsetHeight;
  if (Math.abs(after - before) < 4) return;
  box.animate([{ height: `${before}px` }, { height: `${after}px` }], { duration: 200, easing: MODAL_EASE });
  dialog.body.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });
}

function mkBtn(text, cls, onClick) {
  const b = el('button', 'btn' + (cls ? ' ' + cls : ''), esc(text));
  b.onclick = onClick;
  return b;
}

// ------------------------------------------------------------------ 报账人管理
function openProfileManager(forceCreate) {
  const wrap = el('div');

  function renderList() {
    const list = el('div', 'profile-list');
    if (!State.profiles.length) {
      list.innerHTML = '<p class="empty-sub">还没有报账人。</p>';
      return list;
    }
    State.profiles.forEach((p) => {
      const row = el('div', 'profile-row');
      const hubNote = p.hub && typeof HubUI !== 'undefined' && HubUI.isConnected()
        ? (p.hub.disabled ? ' · 共享账号已停用' : ' · 已关联共享账号')
        : '';
      row.innerHTML = `<div class="profile-row-main">
        <div class="profile-row-title"><b>${esc(p.name)}</b><span class="arrow">→</span>${esc(p.reviewer)}
          ${p.is_default ? ' <span class="badge pass">默认</span>' : ''}</div>
        <div class="profile-row-extra">发票归属人${esc(hubNote)}</div>
      </div>`;
      const actions = el('div', 'profile-row-actions');
      actions.appendChild(mkBtn('编辑', 'small ghost', () => editProfileFlow(p, refreshProfileList)));
      if (!p.is_default) actions.appendChild(mkBtn('设为默认', 'small ghost', async () => {
        await Api.setDefaultProfile(p.id); await loadProfiles(); refreshProfileList();
      }));
      actions.appendChild(mkBtn('删除', 'small danger', async () => {
        try { await Api.deleteProfile(p.id); await loadProfiles(); refreshProfileList(); toast('已删除', 'ok'); }
        catch (e) { toast(e.message, 'err'); }
      }));
      row.appendChild(actions);
      list.appendChild(row);
    });
    return list;
  }
  function refreshProfileList() { wrap.replaceChild(renderList(), wrap.firstChild); }

  const form = el('div');
  form.innerHTML = `
    <h3 class="detail-section" style="margin:18px 0 10px"><span>新增报账人</span><span class="h3-line"></span></h3>
    <div class="form-grid">
      <div class="form-row"><label>姓名 *</label><input id="pfName" placeholder="必填"/></div>
      ${AdapterUI.reviewerControl("pfReviewer")}
    </div>
    `;

  wrap.appendChild(renderList());
  wrap.appendChild(form);

  const addBtn = mkBtn('添加报账人', 'primary', async () => {
    const name = form.querySelector('#pfName').value.trim();
    const reviewer = form.querySelector('#pfReviewer').value.trim();
    if (!name || (AdapterUI.reviewerRequired() && !reviewer)) { toast(AdapterUI.reviewerRequired() ? '请填写姓名与审核人' : '请填写姓名', 'err'); return; }
    try {
      await Api.createProfile(name, reviewer, State.profiles.length === 0, {
      });
      await loadProfiles();
      refreshProfileList();
      ['pfName', 'pfReviewer'].forEach((id) => { form.querySelector('#' + id).value = ''; });
      toast('报账人已添加', 'ok');
    } catch (e) { toast(e.message, 'err'); }
  });

  const m = modal({
    title: '报账人管理',
    key: 'profiles',
    wide: true,
    body: wrap,
    footer: [...(forceCreate && !State.profiles.length ? [mkBtn('已有个人登录码，直接登录', 'ghost', () => {
      m.close(); HubUI.openSettings();
    })] : []), addBtn, mkBtn('关闭', 'ghost', () => m.close())],
  });
}

// 编辑已有报账人（后端 update_profile 支持全部字段）
function editProfileFlow(p, onDone) {
  const body = el('div');
  body.innerHTML = `
    <div class="form-grid">
      <div class="form-row"><label>姓名 *</label><input id="epName" value="${esc(p.name)}"/></div>
      ${AdapterUI.reviewerControl("epReviewer",p.reviewer)}
    </div>`;
  const m = modal({
    title: '编辑报账人', body,
    footer: [mkBtn('取消', 'ghost', () => m.close()), mkBtn('保存', 'primary', async () => {
      const name = body.querySelector('#epName').value.trim();
      const reviewer = body.querySelector('#epReviewer').value.trim();
      if (!name || (AdapterUI.reviewerRequired() && !reviewer)) { toast(AdapterUI.reviewerRequired() ? '请填写姓名与审核人' : '请填写姓名', 'err'); return; }
      try {
        await Api.updateProfile(p.id, {
          name, reviewer,
        });
        await loadProfiles();
        m.close(); if (onDone) onDone();
        toast('已保存', 'ok');
      } catch (e) { toast(e.message, 'err'); }
    })],
  });
}

// 设置先显示可关闭的窗口；数据加载完成后在原层级替换，关闭后的响应不会重新打开它。
function openSettings() {
  return openOnce('settings', (pending) => buildSettings({ replace: pending }), '设置', { wide: true });
}

async function buildSettings(options = {}) {
  let paths, printStatus, appInfo, multiMode;
  let autoUpdateMode, betaChannel, verificationPrefs, ocrStatus, showCreatedAtMode, paymentAi;
  let maintenance = {};
  const themeMode = State.themeMode;
  try {
    const [data, print, ocr] = await Promise.all([
      Api.settingsData(), Api.printComponentStatus(), Api.ocrComponentStatus(),
    ]);
    if (!options.replace?.mask.isConnected) return;
    ({ paths, app_info: appInfo, verification: verificationPrefs, payment_ai: paymentAi } = data);
    printStatus = print;
    ocrStatus = ocr;
    multiMode = (data.preferences[MULTI_CLAIMANT_KEY] || (State.multiClaimantMode ? '1' : '0')) === '1';
    autoUpdateMode = data.preferences[AUTO_UPDATE_KEY] === '1';
    showCreatedAtMode = data.preferences[SHOW_CREATED_AT_KEY] === '1';
    betaChannel = data.channel === 'beta';
  } catch (e) { if (options.replace?.mask.isConnected) toast(e.message, 'err'); return; }
  const body = el('div');

  const profileCount = State.profiles.length;
  const defaultProfile = State.profiles.find((p) => p.is_default);
  const printBadge = printStatus.available
    ? '<span class="settings-ok">已安装</span>'
    : '<span class="settings-warn">未安装</span>';
  const ocrBadge = ocrStatus.available
    ? '<span class="settings-ok">已安装</span>'
    : '<span class="settings-warn">未安装</span>';
  const hasAvailableUpdate = (State.updateStatus?.updates || []).some(
    (item) => item.available
  );

  body.innerHTML = `
    <div class="settings-shell">
      <div class="settings-block">
        <div class="settings-row" id="setPayeeRow" ${AdapterUI.usesPayee() ? '' : 'hidden'}>
          <div class="settings-row-copy">
            <b>个人收款信息</b>
            <span>只保存在本机</span>
          </div>
          <button class="btn small" id="setPayees">填写</button>
        </div>
        <div class="settings-row">
          <div class="settings-row-copy">
            <b>导出记录</b>
            <span>查看历史导出，或按原数据重新生成</span>
          </div>
          <button class="btn small" id="setExportJobs">查看</button>
        </div>
        <div class="settings-row">
          <div class="settings-row-copy">
            <b>协同共享区</b>
            <span id="setHubSummary">${esc(HubUI.summaryText())}</span>
          </div>
          <button class="btn small" id="setHubManage">${HubUI.isConnected() ? '管理' : '配置'}</button>
        </div>
      </div>
      <!-- 报账人 -->
      <div class="settings-block">
        <div class="settings-row" id="setProfiles">
          <div class="settings-row-copy">
            <b>报账人</b>
            <span id="setProfileSummary">${profileCount ? `${profileCount} 个${defaultProfile ? ' · 默认 ' + esc(defaultProfile.name) : ''}` : '0 个'}</span>
          </div>
          <button class="btn small" id="setProfilesManage">管理</button>
        </div>
        <div class="settings-row">
          <div class="settings-row-copy">
            <b>代填模式</b>
            <span>新建/导入时选择报账人</span>
          </div>
          <label class="switch-line"><input type="checkbox" role="switch" id="setMultiClaimant" ${multiMode ? 'checked' : ''}/><span>${multiMode ? '已开启' : '已关闭'}</span></label>
        </div>
      </div>

      <!-- 偏好 -->
      <div class="settings-block">
        <div class="settings-block-title">偏好</div>
        <div class="settings-row">
          <div class="settings-row-copy">
            <b>启动默认抬头</b>
            <span>打开软件时默认聚焦哪个抬头分区</span>
          </div>
          <select id="setDefaultTitle" class="settings-select">
            <option value="">全部</option>
            ${(State.titleOptions.length ? State.titleOptions : configuredTitleNames()).map((title) =>
              `<option value="${esc(title)}">${esc(TITLE_SHORT[title] || title)}</option>`).join('')}
          </select>
        </div>
        <div class="settings-row">
          <div class="settings-row-copy">
            <b>默认列表密度</b>
            <span>条目列表的默认松紧</span>
          </div>
          <select id="setDefaultDensity" class="settings-select">
            <option value="comfortable">标准</option>
            <option value="compact">精简</option>
          </select>
        </div>
        <div class="settings-row">
          <div class="settings-row-copy">
            <b>外观主题</b>
            <span>跟随系统时会随电脑的浅色、深色外观切换</span>
          </div>
          <select id="setThemeMode" class="settings-select">
            ${[['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']].map(([value, label]) =>
              `<option value="${value}"${themeMode === value ? ' selected' : ''}>${label}</option>`).join('')}
          </select>
        </div>
        <div class="settings-row">
          <div class="settings-row-copy">
            <b>卡片显示创建时间</b>
            <span>精确到分钟</span>
          </div>
          <label class="switch-line"><input type="checkbox" role="switch" id="setShowCreatedAt" ${showCreatedAtMode ? 'checked' : ''}/><span>${showCreatedAtMode ? '已开启' : '已关闭'}</span></label>
        </div>
      </div>

      <!-- 查验单归档 -->
      <div class="settings-block">
        <div class="settings-block-title">查验单</div>
        <div class="settings-row">
          <div class="settings-row-copy">
            <b>额外归档目录</b>
            <span>用于手动另存的查验单；除下载、桌面和文档外，再监测一个保存位置</span>
            <code class="settings-inline-path" id="setVerificationWatchPath"
              data-tooltip-overflow="${esc(verificationPrefs.watch_directory || '')}">${esc(verificationPrefs.watch_directory || '未设置')}</code>
          </div>
          <div class="settings-row-controls">
            <button class="btn small ghost" id="setVerificationWatchPick">选择</button>
            <button class="btn small ghost" id="setVerificationWatchClear"
              ${verificationPrefs.watch_directory ? '' : 'disabled'}>清除</button>
          </div>
        </div>
        <div class="settings-row">
          <div class="settings-row-copy">
            <b>归档后清理原 PDF</b>
            <span>手动另存的 PDF 归档后，将外部原文件移到废纸篓或回收站；自动保存不受此项影响</span>
          </div>
          <label class="switch-line"><input type="checkbox" role="switch" id="setVerificationTrash"
            ${verificationPrefs.trash_source_after_archive ? 'checked' : ''}/><span>${verificationPrefs.trash_source_after_archive ? '已开启' : '已关闭'}</span></label>
        </div>
      </div>

      <!-- 数据位置 -->
      <div class="settings-block">
        <div class="settings-block-title">数据位置</div>
        <div class="settings-datapath">
          <code data-tooltip-overflow="${esc(paths.root)}">${esc(paths.root)}</code>
          <span class="settings-datapath-tag">${paths.is_default ? '系统默认位置' : '自定义位置'}</span>
        </div>
        <div class="settings-row-actions">
          <button class="btn small ghost" id="setOpenData">打开文件夹</button>
          <button class="btn small ghost" id="setOpenExports">打开导出目录</button>
          <button class="btn small ghost" id="setCleanup" disabled>正在统计临时文件…</button>
          <button class="btn small ghost" id="setCleanupBackups" hidden>清理旧备份</button>
        </div>
        <details class="settings-advanced">
          <summary>高级数据维护</summary>
          <div class="settings-row-actions">
            <button class="btn small" id="setMigrate">迁移到新位置…</button>
            ${paths.is_default ? '' : '<button class="btn small ghost" id="setResetData">恢复默认位置</button>'}
          </div>
        </details>
      </div>

      <!-- 可选组件与更新 -->
      <div class="settings-block">
        <div class="settings-block-title">组件与更新</div>
        <div class="settings-row is-actionable" id="setComponentsUpdate">
          <div class="settings-row-copy">
            <b>软件与组件 ${hasAvailableUpdate ? '<span class="settings-warn">有可用更新</span>' : ''}</b>
            <span>tidoc v${esc(appInfo.version)} · 打印导出组件 ${printBadge} · OCR 识别组件 ${ocrBadge}</span>
          </div>
          <button class="btn small ghost">管理</button>
        </div>
        <div class="settings-row">
          <div class="settings-row-copy">
            <b>启动后检查更新</b>
          </div>
          <label class="switch-line"><input type="checkbox" role="switch" id="setAutoUpdate" ${autoUpdateMode ? 'checked' : ''}/><span>${autoUpdateMode ? '已开启' : '已关闭'}</span></label>
        </div>
        <div class="settings-row">
          <div class="settings-row-copy">
            <b>接收测试版更新</b>
            <span>提前体验新功能，稳定性较低</span>
          </div>
          <label class="switch-line"><input type="checkbox" role="switch" id="setBetaChannel" ${betaChannel ? 'checked' : ''}/><span>${betaChannel ? '已开启' : '已关闭'}</span></label>
        </div>
      </div>

      <!-- 开发者选项：需要自备服务账号、按量计费或面向方案维护的功能 -->
      <details class="settings-block dev-options" id="setDevOptions">
        <summary class="settings-block-title">开发者选项<small>报账方案、付款截图 AI 识别、查验验证码 AI 识别、发票阿里云 OCR</small></summary>
        <section class="dev-subsection" aria-label="报账方案">
          <div class="settings-row">
            <div class="settings-row-copy">
              <b>报账方案</b>
              <span id="setSchemeSummary">当前使用「${esc(State.scheme?.name || '未选择')}」</span>
            </div>
            <button class="btn small" id="setAdapters">管理</button>
          </div>
        </section>
        ${PaymentAiUI.markup(paymentAi)}
        ${verificationPrefs.auto_captcha_supported ? `
        <section class="dev-subsection" aria-label="在线查验验证码 AI 识别">
          <div class="dev-subsection-title">在线查验验证码 AI 识别 <small>实验性</small></div>
          <div class="settings-row">
            <div class="settings-row-copy">
              <b>用 AI 自动填写验证码</b>
              <span>查验时由 AI 识别并提交验证码，使用上方服务商和 Key；验证码图片会上传到该服务商，按量计费${verificationPrefs.captcha_calls
                ? `；已识别 ${verificationPrefs.captcha_calls} 次${verificationPrefs.captcha_cost > 0 ? `，约 ${PaymentAiUI.money(verificationPrefs.captcha_cost)}` : ''}`
                : ''}</span>
            </div>
            <label class="switch-line"><input type="checkbox" role="switch" id="setVerificationAuto" aria-label="用 AI 自动填写验证码"
              ${verificationPrefs.auto_captcha ? 'checked' : ''}/><span>${verificationPrefs.auto_captcha ? '已开启' : '已关闭'}</span></label>
          </div>
        </section>` : ''}
        <section class="dev-subsection" aria-label="阿里云 OCR">
          <div class="dev-subsection-title">发票阿里云 OCR</div>
          <div class="settings-row is-actionable" id="setOcrManage">
            <div class="settings-row-copy">
              <b>识别组件 ${ocrBadge}</b>
              <span>补齐本地遗漏并提供云端结果比对；按量计费</span>
            </div>
            <button class="btn small ghost">管理</button>
          </div>
          <div class="settings-row ocr-key-row">
            <div class="settings-row-copy">
              <b>AccessKey</b>
              <span id="setOcrKeyHint">${ocrStatus.credentials_configured
                ? `已保存 ${esc(ocrStatus.access_key_id_masked)} · 本机累计调用 ${ocrStatus.total_calls} 次`
                : `未配置 · 建议使用只授权「文字识别 OCR」的 RAM 账号 Key`}</span>
            </div>
            <div class="ocr-key-controls">
              <input id="setOcrKeyId" placeholder="AccessKey ID" autocomplete="off"/>
              <input id="setOcrKeySecret" type="password" placeholder="AccessKey Secret" autocomplete="new-password"/>
              <button class="btn small" id="setOcrSaveKey">保存</button>
              <button class="btn small ghost" id="setOcrClearKey" ${ocrStatus.credentials_configured ? '' : 'disabled'}>清除</button>
            </div>
          </div>
          <div class="settings-note">密钥仅存本机，不随导出或绑定包外传；仅在点击「云识别」时调用。 <button class="link-btn" id="setOcrConsole">阿里云 OCR 控制台</button></div>
        </section>
      </details>

      <!-- 关于 -->
      <div class="settings-block about">
        <img src="assets/tidoc-logo-128.png" alt="" />
        <div class="settings-about-copy">
          <b>${esc(appInfo.name)}<small>v${esc(appInfo.version)}</small></b>
          <div class="settings-credit"><button class="link-btn" id="setBitfsae">BITFSAE</button><span>出品</span></div>
          <div class="settings-about-actions">
            <button class="link-btn with-icon" id="setRepo">${wrapSvg(I.github, 14)}<span>GitHub</span></button>
            <button class="link-btn with-icon" id="setDocsSite">${wrapSvg(I.globe, 14)}<span>文档站</span></button>
            <button class="link-btn with-icon" id="setBilibili">${wrapSvg(I.bilibili, 14)}<span>视频说明</span></button>
            <button class="link-btn with-icon" id="setDocGuide">${wrapSvg(I.doc, 14)}<span>说明文档</span></button>
            <button class="link-btn" id="setGuide">使用提示</button>
            <button class="link-btn" id="setShortcuts" title="也可以在主界面按 ? 打开">快捷键</button>
          </div>
        </div>
      </div>
    </div>`;

  // 开发者选项默认收起；展开过就保持展开，便于反复调试。
  const devOptions = body.querySelector('#setDevOptions');
  try { devOptions.open = localStorage.getItem('tidoc.settings.devOptionsOpen') === '1'; } catch (_) { /* 无存储时保持收起 */ }
  devOptions.ontoggle = () => { try { localStorage.setItem('tidoc.settings.devOptionsOpen', devOptions.open ? '1' : '0'); } catch (_) { /* 忽略 */ } };

  // 偏好回填
  const selectDefaultTitle = (select, value) => {
    // 保存的抬头已不在方案里时显示「全部」，不留空白选择。
    select.value = [...select.options].some((option) => option.value === value) ? value : '';
  };
  selectDefaultTitle(body.querySelector('#setDefaultTitle'), localStorage.getItem('tidoc.defaultTitle') || '');
  body.querySelector('#setDefaultDensity').value = localStorage.getItem('tidoc.defaultDensity') || 'comfortable';
  body.querySelector('#setDefaultTitle').onchange = (ev) => {
    localStorage.setItem('tidoc.defaultTitle', ev.target.value);
    State.activeTitle = ev.target.value;
    const titleSel = $('#filterTitle');
    if (titleSel) titleSel.value = State.activeTitle;
    State.selected.clear();
    refreshEntries();
    toast('已保存', 'ok');
  };
  body.querySelector('#setDefaultDensity').onchange = (ev) => {
    localStorage.setItem('tidoc.defaultDensity', ev.target.value);
    State.density = ev.target.value;
    $('#entryList').dataset.density = State.density;
    toast('已保存', 'ok');
  };
  const themeSelect = body.querySelector('#setThemeMode');
  themeSelect.value = themeMode;
  themeSelect.onchange = async () => {
    const nextMode = normalizeThemeMode(themeSelect.value);
    if (nextMode === State.themeMode) return;
    const previousMode = State.themeMode;
    themeSelect.disabled = true;
    await animateThemeChange(nextMode, themeSelect, { persist: true });
    try {
      await Api.setAppPreference(THEME_KEY, nextMode);
      toast('外观主题已保存', 'ok');
    } catch (e) {
      applyTheme(previousMode, { persist: true });
      themeSelect.value = previousMode;
      toast(e.message, 'err');
    } finally {
      themeSelect.disabled = false;
    }
  };
  body.querySelector('#setMultiClaimant').onchange = async (ev) => {
    const enabled = ev.target.checked;
    const value = enabled ? '1' : '0';
    const label = ev.target.nextElementSibling;
    ev.target.disabled = true;
    try {
      await Api.setAppPreference(MULTI_CLAIMANT_KEY, value);
      State.multiClaimantMode = enabled;
      localStorage.setItem(MULTI_CLAIMANT_KEY, value);
      label.textContent = enabled ? '已开启' : '已关闭';
      toast('已保存', 'ok');
    } catch (e) {
      ev.target.checked = !enabled;
      toast(e.message, 'err');
    } finally {
      ev.target.disabled = false;
    }
  };
  body.querySelector('#setShowCreatedAt').onchange = async (ev) => {
    const enabled = ev.target.checked;
    const label = ev.target.nextElementSibling;
    ev.target.disabled = true;
    try {
      await Api.setAppPreference(SHOW_CREATED_AT_KEY, enabled ? '1' : '0');
      State.showCreatedAt = enabled;
      label.textContent = enabled ? '已开启' : '已关闭';
      renderEntries();
      toast('已保存', 'ok');
    } catch (e) {
      ev.target.checked = !enabled;
      toast(e.message, 'err');
    } finally {
      ev.target.disabled = false;
    }
  };
  const renderVerificationWatchDirectory = (path) => {
    const pathNode = body.querySelector('#setVerificationWatchPath');
    const clearBtn = body.querySelector('#setVerificationWatchClear');
    pathNode.textContent = path || '未设置';
    pathNode.dataset.tooltipOverflow = path || '';
    clearBtn.disabled = !path;
  };
  body.querySelector('#setVerificationWatchPick').onclick = async (ev) => {
    ev.target.disabled = true;
    try {
      const picked = await Api.pickFolder();
      if (!picked.path) return;
      const result = await Api.setInvoiceVerificationPreferences({
        watch_directory: picked.path,
      });
      State.verificationWatchDirectory = result.watch_directory || '';
      renderVerificationWatchDirectory(State.verificationWatchDirectory);
      toast('查验单归档目录已保存', 'ok');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      ev.target.disabled = false;
    }
  };
  body.querySelector('#setVerificationWatchClear').onclick = async (ev) => {
    ev.target.disabled = true;
    try {
      const result = await Api.setInvoiceVerificationPreferences({
        watch_directory: '',
      });
      State.verificationWatchDirectory = result.watch_directory || '';
      renderVerificationWatchDirectory(State.verificationWatchDirectory);
      toast('已恢复默认监测目录', 'ok');
    } catch (e) {
      ev.target.disabled = false;
      toast(e.message, 'err');
    }
  };
  const autoCaptchaToggle = body.querySelector('#setVerificationAuto');
  if (autoCaptchaToggle) autoCaptchaToggle.onchange = async (ev) => {
    const enabled = ev.target.checked;
    const label = ev.target.nextElementSibling;
    ev.target.disabled = true;
    try {
      const result = await Api.setInvoiceVerificationPreferences({ auto_captcha: enabled });
      State.verificationAutoCaptcha = !!result.auto_captcha;
      label.textContent = State.verificationAutoCaptcha ? '已开启' : '已关闭';
      applyOcrUiVisibility();
      toast(
        State.verificationAutoCaptcha
          ? '在线查验时可以用 AI 自动填写验证码'
          : '已关闭，在线查验需要在官网手动填写验证码',
        'ok',
      );
    } catch (e) {
      ev.target.checked = !enabled;
      toast(e.message, 'err');
    } finally {
      ev.target.disabled = false;
    }
  };
  body.querySelector('#setVerificationTrash').onchange = async (ev) => {
    const enabled = ev.target.checked;
    const label = ev.target.nextElementSibling;
    ev.target.disabled = true;
    try {
      const result = await Api.setInvoiceVerificationPreferences({
        trash_source_after_archive: enabled,
      });
      State.verificationTrashSource = !!result.trash_source_after_archive;
      label.textContent = State.verificationTrashSource ? '已开启' : '已关闭';
      toast(
        State.verificationTrashSource
          ? '归档后会把原 PDF 移到废纸篓或回收站'
          : '归档后将保留原 PDF',
        'ok',
      );
    } catch (e) {
      ev.target.checked = !enabled;
      toast(e.message, 'err');
    } finally {
      ev.target.disabled = false;
    }
  };
  body.querySelector('#setBetaChannel').onchange = async (ev) => {
    const enabled = ev.target.checked;
    const label = ev.target.nextElementSibling;
    ev.target.disabled = true;
    try {
      await Api.setUpdateChannel(enabled ? 'beta' : 'stable');
      label.textContent = enabled ? '已开启' : '已关闭';
      setUpdateNotice(null);
      toast(enabled ? '已开启测试版更新' : '已改为只接收正式版', 'ok');
      // 立即按新通道检查一次（自动检查关闭时只等下次手动检查）。
      if (body.querySelector('#setAutoUpdate').checked) maybeAutoCheckUpdates(true);
    } catch (e) {
      ev.target.checked = !enabled;
      toast(e.message, 'err');
    } finally {
      ev.target.disabled = false;
    }
  };
  body.querySelector('#setAutoUpdate').onchange = async (ev) => {
    const enabled = ev.target.checked;
    const label = ev.target.nextElementSibling;
    ev.target.disabled = true;
    try {
      await Api.setAppPreference(AUTO_UPDATE_KEY, enabled ? '1' : '0');
      label.textContent = enabled ? '已开启' : '已关闭';
      if (enabled) {
        toast('已开启自动检查', 'ok');
        maybeAutoCheckUpdates(true);
      } else {
        setUpdateNotice(null);
        scheduleAutoUpdateCheck({ reason: 'disabled' });
        toast('已关闭自动检查', 'ok');
      }
    } catch (e) {
      ev.target.checked = !enabled;
      toast(e.message, 'err');
    } finally {
      ev.target.disabled = false;
    }
  };
  // 子页面叠在设置页上面；关闭后只刷新相关摘要，保留设置表单（见文末 _onResume）。
  body.querySelector('#setAdapters').onclick = () => AdapterUI.openSettings();
  const payeesButton = body.querySelector('#setPayees');
  if (payeesButton) payeesButton.onclick = () => AdapterUI.payees();
  body.querySelector('#setExportJobs').onclick = () => AdapterUI.jobs();
  body.querySelector('#setHubManage').onclick = () => HubUI.openSettings();
  body.querySelector('#setProfilesManage').onclick = () => openProfileManager(false);
  body.querySelector('#setComponentsUpdate').onclick = () => openUpdateDialog();
  PaymentAiUI.bind(body, paymentAi);
  body.querySelector('#setOcrManage').onclick = () => openUpdateDialog();
  body.querySelector('#setOcrConsole').onclick = () => Api.openExternalUrl(OCR_CONSOLE_URL).catch((e) => toast(e.message, 'err'));
  body.querySelector('#setOcrSaveKey').onclick = async (ev) => {
    const keyId = body.querySelector('#setOcrKeyId').value.trim();
    const secret = body.querySelector('#setOcrKeySecret').value.trim();
    if (!keyId || !secret) { toast('更换密钥需完整填写 AccessKey ID 和 Secret', 'err'); return; }
    ev.target.disabled = true;
    try {
      const r = await Api.saveOcrCredentials(keyId, secret);
      State.ocrStatus = await Api.ocrComponentStatus();
      body.querySelector('#setOcrKeyHint').innerHTML =
        `已配置 ${esc(r.access_key_id_masked)} · 本机累计调用 ${State.ocrStatus.total_calls} 次`;
      body.querySelector('#setOcrKeyId').value = '';
      body.querySelector('#setOcrKeySecret').value = '';
      body.querySelector('#setOcrClearKey').disabled = false;
      refreshOcrStatus();
      toast('阿里云密钥已保存', 'ok');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      ev.target.disabled = false;
    }
  };
  body.querySelector('#setOcrClearKey').onclick = async (ev) => {
    const ok = await confirmDialog({ title: '清除阿里云密钥？', message: '清除后云识别不可用，直到重新填写密钥。', confirmText: '清除密钥', danger: true });
    if (!ok) return;
    ev.target.disabled = true;
    try {
      await Api.clearOcrCredentials();
      State.ocrStatus = await Api.ocrComponentStatus();
      body.querySelector('#setOcrKeyHint').innerHTML =
        '未配置 · 建议使用只授权「文字识别 OCR」的 RAM 账号 Key';
      refreshOcrStatus();
      toast('已清除阿里云密钥', 'ok');
    } catch (e) {
      toast(e.message, 'err');
      ev.target.disabled = false;
    }
  };
  body.querySelector('#setGuide').onclick = () => openUsageGuide(false);
  body.querySelector('#setShortcuts').onclick = openShortcutHelp;
  body.querySelector('#setBitfsae').onclick = () => Api.openExternalUrl('https://www.bitfsae.com').catch((e) => toast(e.message, 'err'));
  body.querySelector('#setRepo').onclick = () => Api.openExternalUrl(appInfo.repository).catch((e) => toast(e.message, 'err'));
  body.querySelector('#setDocsSite').onclick = () => Api.openExternalUrl(DOCS_SITE_URL).catch((e) => toast(e.message, 'err'));
  body.querySelector('#setBilibili').onclick = () => Api.openExternalUrl(BILIBILI_GUIDE_URL).catch((e) => toast(e.message, 'err'));
  body.querySelector('#setDocGuide').onclick = () => Api.openExternalUrl(DOC_GUIDE_URL).catch((e) => toast(e.message, 'err'));
  body.querySelector('#setOpenData').onclick = () => Api.openPath(paths.root).catch((e) => toast(e.message, 'err'));
  body.querySelector('#setOpenExports').onclick = () => Api.openPath(paths.exports).catch((e) => toast(e.message, 'err'));
  body.querySelector('#setMigrate').onclick = async () => {
    const ok = await confirmDialog({ title: '迁移数据到新位置？', message: '接下来请选择一个空文件夹。迁移过程中请勿关闭软件。', confirmText: '选择文件夹' });
    if (!ok) return;
    try {
      const r = await Api.chooseAndMigrateDataRoot();
      if (r && r.changed) { m.close(); toast('数据已迁移到新位置', 'ok'); openSettings(); }
    } catch (e) { toast(e.message, 'err'); }
  };
  const resetBtn = body.querySelector('#setResetData');
  if (resetBtn) resetBtn.onclick = async () => {
    const ok = await confirmDialog({ title: '迁回系统默认位置？', message: '数据会从当前位置迁回系统默认位置。迁移过程中请勿关闭软件。', confirmText: '开始迁移' });
    if (!ok) return;
    try {
      const r = await Api.resetDataRootToDefault();
      if (r && r.changed) { m.close(); toast('已恢复默认位置', 'ok'); openSettings(); }
    } catch (e) { toast(e.message, 'err'); }
  };
  body.querySelector('#setCleanup').onclick = async (ev) => {
    ev.target.disabled = true;
    try {
      const r = await Api.cleanupAppCache();
      ev.target.textContent = '暂无可清理文件';
      toast(r.files ? `已释放 ${fmtBytes(r.size)}` : '暂无可清理文件', 'ok');
    } catch (e) {
      ev.target.disabled = false;
      toast(e.message, 'err');
    }
  };

  // 只有备份超过保留份数时才出现；删除较早的升级前数据库副本，需要确认。
  const cleanupBackups = body.querySelector('#setCleanupBackups');
  if (cleanupBackups) cleanupBackups.onclick = async () => {
    const ok = await confirmDialog({
      title: '清理旧备份？',
      message: `升级软件时会先保存一份数据库副本，需要回到升级前的状态时可以用它恢复。\n将删除较早的 ${maintenance.old_backups} 份（共 ${fmtBytes(maintenance.old_backups_size)}），保留最近 2 份。删除后不能恢复。`,
      confirmText: '清理旧备份',
      danger: true,
    });
    if (!ok) return;
    cleanupBackups.disabled = true;
    try {
      const r = await Api.cleanupOldBackups();
      cleanupBackups.remove();
      toast(r.count ? `已清理 ${r.count} 份备份，释放 ${fmtBytes(r.size)}` : '没有需要清理的备份', 'ok');
    } catch (e) {
      cleanupBackups.disabled = false;
      toast(e.message, 'err');
    }
  };

  const previous = options.replace || null;
  if (previous && !previous.mask.isConnected) return;   // 加载期间用户已经关掉了占位窗口
  const m = modal({
    title: '设置',
    body,
    wide: true,
    key: 'settings',
    replace: previous?.mask,
    footer: [mkBtn('关闭', 'ghost', () => m.close())],
  });
  m.mask._onResume = async (closed) => {
    if (closed.dataset.modalKey === 'scheme-page') {
      body.querySelector('#setSchemeSummary').textContent = `当前使用「${State.scheme?.name || '未选择'}」`;
      body.querySelector('#setPayeeRow').hidden = !AdapterUI.usesPayee();
      const title = body.querySelector('#setDefaultTitle'), value = title.value;
      title.innerHTML = '<option value="">全部</option>' + (State.titleOptions.length ? State.titleOptions : configuredTitleNames())
        .map((name) => `<option value="${esc(name)}">${esc(TITLE_SHORT[name] || name)}</option>`).join('');
      selectDefaultTitle(title, value);
    }
    if (closed.dataset.modalKey === 'hub-settings') {
      await HubUI.refreshState();
      const elHub = body.querySelector('#setHubSummary');
      const elHubBtn = body.querySelector('#setHubManage');
      if (elHub) elHub.textContent = HubUI.summaryText();
      if (elHubBtn) elHubBtn.textContent = HubUI.isConnected() ? '管理' : '配置';
    }
    if (closed.dataset.modalKey === 'profiles') {
      const profile = State.profiles.find((item) => item.is_default);
      body.querySelector('#setProfileSummary').textContent = `${State.profiles.length} 个${profile ? ' · 默认 ' + profile.name : ''}`;
      const multi = body.querySelector('#setMultiClaimant');
      multi.checked = State.multiClaimantMode;
      multi.nextElementSibling.textContent = multi.checked ? '已开启' : '已关闭';
    }
    if (closed.dataset.modalKey === 'update') {
      try {
        const [print, ocr] = await Promise.all([Api.printComponentStatus(), Api.ocrComponentStatus()]);
        if (!m.mask.isConnected) return;
        State.ocrStatus = ocr;
        applyOcrUiVisibility();
        updateOcrSuggestBar();
        const badge = (status) => `<span class="${status.available ? 'settings-ok' : 'settings-warn'}">${status.available ? '已安装' : '未安装'}</span>`;
        const copy = body.querySelector('#setComponentsUpdate .settings-row-copy');
        copy.querySelector('b').innerHTML = '软件与组件' + ((State.updateStatus?.updates || []).some((item) => item.available) ? ' <span class="settings-warn">有可用更新</span>' : '');
        copy.querySelector(':scope > span').innerHTML = `tidoc v${esc(appInfo.version)} · 打印导出组件 ${badge(print)} · OCR 识别组件 ${badge(ocr)}`;
        body.querySelector('#setOcrManage .settings-row-copy b').innerHTML = `识别组件 ${badge(ocr)}`;
      } catch (e) { if (m.mask.isConnected) toast(e.message, 'err'); }
    }
  };
  // 文件统计晚于窗口显示，结果只更新维护按钮，不重建设置表单。
  setTimeout(async () => {
    if (!m.mask.isConnected) return;
    try {
      const result = await Api.storageMaintenanceStatus();
      if (!m.mask.isConnected) return;
      maintenance = result;
      body.querySelector('#setOpenExports').textContent = '打开导出目录' + (result.exports_size ? ` · ${fmtBytes(result.exports_size)}` : '');
      const cleanup = body.querySelector('#setCleanup');
      cleanup.disabled = !result.files;
      cleanup.textContent = '清理临时文件' + (result.size ? ` · ${fmtBytes(result.size)}` : '');
      cleanupBackups.hidden = !result.old_backups;
      cleanupBackups.textContent = `清理旧备份 · ${result.old_backups} 份 · ${fmtBytes(result.old_backups_size)}`;
    } catch (e) {
      if (m.mask.isConnected) body.querySelector('#setCleanup').textContent = '临时文件统计失败';
    }
  }, 40);
  // previous 是 openOnce 的加载占位窗口，设置窗口已插在它上面。
  previous?.close();
}

// 更新对话框里的可选组件：安装/修复走同一套流程，只差名称与安装入口
const UPDATE_COMPONENTS = {
  print: {
    name: '打印导出组件',
    description: '负责材料 PDF 拼接、图片排版与编号，以及当前报账方案定义的 Word 文档。',
    busy: '正在下载、校验并安装打印导出组件…',
    install: () => Api.installPrintComponent(),
  },
  ocr: {
    name: 'OCR 识别组件',
    description: '负责调用阿里云发票识别，补齐本地遗漏并提供结果比对；需要在「设置 › 开发者选项」里填写密钥后使用；独立版本。',
    busy: '正在下载、校验并安装 OCR 识别组件…',
    install: () => Api.installOcrComponent(),
  },
};

function openUpdateDialog() { return openOnce('update', openUpdateDialogImpl, '软件更新', { wide: true }); }

async function openUpdateDialogImpl(pending) {
  const body = el('div', 'update-shell', `
    <div class="update-loading">
      <div class="update-progress"><span></span></div>
      <span>正在检查可用版本…</span>
    </div>`);
  let appInfo = { version: '', releases: 'https://github.com/totok22/tidoc/releases/latest' };
  try { appInfo = await Api.appInfo(); } catch (e) {}
  if (!pending.mask.isConnected) return;
  const m = modal({
    replace: pending.mask,
    title: '软件更新',
    key: 'update',
    body,
    wide: true,
    footer: [mkBtn('关闭', 'ghost', () => m.close())],
  });
  pending.close();
  const setBusy = (label) => {
    body.querySelectorAll('button').forEach((btn) => { btn.disabled = true; });
    const op = body.querySelector('#updateOperation');
    if (op) op.innerHTML = `<div class="update-progress"><span></span></div><div class="hint">${esc(label)}</div>`;
  };
  const openReleases = () => Api.openExternalUrl(appInfo.releases).catch((e) => toast(e.message, 'err'));
  // 上次检查的结果先显示出来，联网检查在后台进行；检查失败时保留这份结果并说明原因。
  let shownStatus = null;
  const renderError = (message) => {
    if (shownStatus) {
      show(shownStatus);
      body.querySelector('#updateOperation').innerHTML =
        `<div class="hint warn">暂时无法检查更新：${esc(message)}。下面是上次检查的结果。</div>`;
      return;
    }
    const html = `
      <div class="update-summary is-error">
        <span class="update-summary-icon">!</span>
        <div><b>暂时无法检查更新</b><span>${esc(message)}</span></div>
      </div>
      <div class="update-fallback"><button class="github-release-btn" data-open-release>${wrapSvg(I.github, 18)}<span>GitHub Releases</span></button></div>
      <div class="update-inline-actions"><button class="btn small" data-refresh-update>重新检查</button></div>`;
    morphModalHeight(m, () => { body.innerHTML = html; });
    body.querySelector('[data-open-release]').onclick = openReleases;
    body.querySelector('[data-refresh-update]').onclick = () => {
      setBusy('正在重新检查版本…');
      render().catch((e) => renderError(e.message));
    };
  };
  const render = async (message = '') => {
    const status = await Api.checkUpdates();
    if (!m.mask.isConnected) return;
    setUpdateNotice(status);
    try { State.coreUpdateRuntime = await Api.coreUpdateStatus(); } catch (e) {}
    show(status, message);
  };
  const show = (status, message = '', checking = false) => {
    shownStatus = status;
    const availableItems = (status.updates || []).filter((item) => item.available);
    const coreUpdate = availableItems.find((item) => item.component === 'core');
    const checkedAt = fmtCheckTime(status.checked_at);
    const installDoneHint = status.platform === 'macos'
      ? 'DMG 已打开。请将 tidoc 拖到“应用程序”，再退出并重新打开。'
      : '安装器已打开。完成安装后请退出并重新打开 tidoc。';
    const rows = (status.updates || []).map((u) => {
      const available = u.available;
      const assetSize = fmtBytes(u.asset?.size);
      const meta = [
        `当前 ${u.current_version ? 'v' + esc(u.current_version) : '未安装'}`,
        `最新 v${esc(u.latest_version || '未知')}`,
        assetSize,
      ].filter(Boolean).join(' · ');
      let state = u.manifest_missing
        ? '<span class="update-badge current">等待发布</span>'
        : available ? '<span class="update-badge available">可更新</span>' : '<span class="update-badge current">已是最新</span>';
      let action = '';
      const installable = u.manifest_missing ? null : UPDATE_COMPONENTS[u.component];
      if (installable) {
        const attr = `data-install-component="${esc(u.component)}"`;
        if (u.needs_repair) {
          state = '<span class="update-badge available">需要修复</span>';
          action = `<button class="btn small" ${attr}>修复组件</button>`;
        } else if (available) {
          state = `<span class="update-badge available">${u.current_version ? '可更新' : '可安装'}</span>`;
          action = `<button class="btn small" ${attr}>${u.current_version ? '更新组件' : '安装组件'}</button>`;
        } else {
          state = '<span class="update-badge current">已安装</span>';
          action = `<button class="btn small ghost" ${attr}>重新安装</button>`;
        }
      } else if (!available) {
        action = '';
      } else if (u.downloaded) {
        state = '<span class="update-badge pending">已下载</span>';
        action = '<button class="btn small" data-open-core>打开更新包</button>';
      } else {
        action = '<button class="btn small" data-download-core>下载并打开</button>';
      }
      const notes = Array.isArray(u.asset?.notes) ? u.asset.notes : (u.asset?.notes ? [u.asset.notes] : []);
      const responsibility = installable
        ? `<span class="update-component-description">${installable.description}</span>`
        : '';
      return `<div class="update-component"${u.component === 'core' ? ' data-core-update' : ''}>
        <div class="update-component-main">
          <div class="update-component-copy">
            <div class="update-component-title"><b>${esc(u.name || u.component)}</b>${u.component === 'core' ? `<span data-core-update-state>${state}</span>` : state}${available && isPrerelease(u.latest_version) ? '<span class="update-badge beta">测试版</span>' : ''}</div>
            <span>${meta}</span>
            ${responsibility}
          </div>
          <div class="update-component-action">${action}</div>
        </div>
        ${u.component === 'core' ? '<div data-core-update-progress></div>' : ''}
        ${available && notes.length ? `<ul class="update-notes">${notes.slice(0, 3).map((note) => `<li>${esc(note)}</li>`).join('')}</ul>` : ''}
      </div>`;
    }).join('');
    const html = `
      <div class="update-summary ${availableItems.length ? 'has-update' : 'is-current'}">
        <span class="update-summary-icon">${availableItems.length ? '↓' : '✓'}</span>
        <div>
          <b>${availableItems.length ? (coreUpdate ? `tidoc v${esc(coreUpdate.latest_version)} 可用` : '有可用组件更新') : '已经是最新版本'}</b>
          <span>${availableItems.length ? `${availableItems.length} 项可更新` : `v${esc(status.current_core_version || appInfo.version)}`}</span>
        </div>
        <button class="btn small ghost" data-refresh-update>重新检查</button>
      </div>
      <div class="update-section-head"><b>程序与组件</b>${checkedAt ? `<span>检查于 ${esc(checkedAt)}</span>` : ''}</div>
      <div class="update-components">
        ${rows || '<div class="hint warn">暂时没有适用于本机的更新包。</div>'}
      </div>
      <div id="updateOperation">${message ? `<div class="hint ok">${esc(message)}</div>` : ''}</div>
      <div class="update-fallback"><button class="github-release-btn" data-open-release>${wrapSvg(I.github, 18)}<span>GitHub Releases</span></button></div>`;
    // 检查结果替换加载动画时窗口高度平滑展开；之后的重新检查也一样。
    morphModalHeight(m, () => { body.innerHTML = html; });
    body.querySelector('[data-refresh-update]').onclick = async () => {
      setBusy('正在重新检查版本…');
      try { await render(); } catch (e) { renderError(e.message); }
    };
    body.querySelector('[data-open-release]').onclick = openReleases;
    const coreBtn = body.querySelector('[data-download-core]');
    if (coreBtn) coreBtn.onclick = async () => {
      setBusy('正在下载并校验更新包，完成后会自动打开…');
      let ok = false;
      try {
        const r = await Api.downloadCoreUpdate();
        toast('更新包已打开：' + baseName(r.file_path), 'ok');
        await render(installDoneHint);
        ok = true;
      } catch (e) { toast(e.message, 'err'); }
      finally { if (!ok) await render().catch((e) => renderError(e.message)); }
    };
    const openCoreBtn = body.querySelector('[data-open-core]');
    if (openCoreBtn) openCoreBtn.onclick = async () => {
      setBusy('正在打开已下载的更新包…');
      let ok = false;
      try {
        await Api.openDownloadedCoreUpdate();
        toast('更新包已打开', 'ok');
        await render(installDoneHint);
        ok = true;
      } catch (e) { toast(e.message, 'err'); }
      finally { if (!ok) await render().catch((e) => renderError(e.message)); }
    };
    body.querySelectorAll('[data-install-component]').forEach((btn) => {
      btn.onclick = async () => {
        const comp = UPDATE_COMPONENTS[btn.dataset.installComponent];
        if (!comp) return;
        setBusy(comp.busy);
        let ok = false;
        try {
          const r = await comp.install();
          if (btn.dataset.installComponent === 'ocr') await refreshOcrStatus();
          toast(`${comp.name}已安装：v${r.version}`, 'ok');
          await render(`${comp.name}已安装：v${r.version}`);
          ok = true;
        } catch (e) { toast(e.message, 'err'); }
        finally { if (!ok) await render().catch((e) => renderError(e.message)); }
      };
    });
    renderCoreUpdateAction(coreUpdate);
    // 显示的是上次的结果时，操作要等这次检查完成，避免按旧版本信息下载或安装。
    if (checking) setBusy('正在检查可用版本…');
  };
  try {
    const cached = await Api.cachedUpdateStatus();
    if (m.mask.isConnected && cached.checked_at && cached.updates?.length) {
      try { State.coreUpdateRuntime = await Api.coreUpdateStatus(); } catch (e) {}
      show(cached, '', true);
    }
  } catch (e) { /* 没有可用的上次结果时直接等待检查 */ }
  try {
    await render();
  } catch (e) {
    if (m.mask.isConnected) renderError(e.message);
  }
}

async function maybeShowFirstUseGuide() {
  if (!State.profiles.length || localStorage.getItem(USAGE_GUIDE_SEEN_KEY) || $('#modalRoot').lastChild) return;
  try {
    if (await Api.appPreference(USAGE_GUIDE_SEEN_KEY, '')) {
      localStorage.setItem(USAGE_GUIDE_SEEN_KEY, '1');
      return;
    }
  } catch (e) {}
  setTimeout(() => {
    if (!$('#modalRoot').lastChild && !localStorage.getItem(USAGE_GUIDE_SEEN_KEY)) openUsageGuide(true);
  }, 450);
}

function usageGuideStepsMarkup() {
  return `<div><b>1 · 导入发票</b><span>拖入或粘贴发票 PDF/XML；多张用“导入发票”。</span></div>
    <div><b>2 · 补齐材料</b><span>在卡片或详情补齐方案要求的材料；右键可打开已有文件。</span></div>
    <div><b>3 · 核对条目</b><span>从“待补充”或“识别提醒”进入详情，确认实付、明细和备注。</span></div>
    <div><b>4 · 组织批次</b><span>选中条目后移动到批次；点击批次右侧“⋯”可编辑批次、填写批次备注、归档，已归档批次可从“已归档”查看并恢复。</span></div>
    <div><b>5 · 导出打印</b><span>选中条目后导出绑定包、汇总或打印材料。</span></div>
    <div><b>6 · 后续查找</b><span>用抬头、报账人、状态、日期、金额或关键词筛选。</span></div>`;
}

function openUsageGuide(firstRun) {
  const body = el('div', 'guide-steps');
  body.innerHTML = usageGuideStepsMarkup();
  let m;
  const close = () => {
    if (firstRun) {
      localStorage.setItem(USAGE_GUIDE_SEEN_KEY, '1');
      Api.setAppPreference(USAGE_GUIDE_SEEN_KEY, '1').catch(() => {});
    }
    m.close();
  };
  m = modal({
    title: firstRun ? '开始使用' : '使用提示',
    transient: true,
    body,
    footer: [mkBtn('知道了', 'primary', close)],
    onClose: () => {
      if (firstRun && !localStorage.getItem(USAGE_GUIDE_SEEN_KEY)) {
        localStorage.setItem(USAGE_GUIDE_SEEN_KEY, '1');
        Api.setAppPreference(USAGE_GUIDE_SEEN_KEY, '1').catch(() => {});
      }
    },
  });
}

// 快捷键速查：主界面按 ?，或设置底部「快捷键」打开。只列常用的几项，完整说明在文档站。
function openShortcutHelp() {
  const rows = [
    ['/', '搜索；输入后按 ↓ 跳到结果'],
    ['N', '新建条目'],
    ['↑ ↓ / Tab', '在卡片之间移动'],
    ['空格', '选中当前卡片；加 Shift 连续选择'],
    ['Shift + 点击', '连续选择卡片'],
    [`${MOD_KEY}A`, '选择当前列表'],
    ['Enter', '打开当前卡片的详情'],
    ['← → / 鼠标侧键', '在详情弹窗切换上一条 / 下一条'],
    ['T', '给已选条目添加或移除标签'],
    ['右键 / Shift + F10', '打开条目菜单'],
    ['Esc', '关闭弹窗或菜单；取消选择'],
    [`${MOD_KEY}V`, '粘贴发票或材料；拖入文件也可以'],
    [`${MOD_KEY}Enter`, '在备注框里保存'],
  ];
  const body = el('div', 'shortcut-list');
  body.innerHTML = rows.map(([keys, label]) => `<div><kbd>${esc(keys)}</kbd><span>${esc(label)}</span></div>`).join('');
  let m;
  const docsBtn = mkBtn('完整说明', 'ghost', () => Api.openExternalUrl(`${DOCS_SITE_URL}/guide/keyboard.html`).catch((e) => toast(e.message, 'err')));
  docsBtn.title = '在浏览器打开文档站的键盘快捷键说明';
  m = modal({
    title: '快捷键',
    key: 'shortcut-help',
    compact: true,
    transient: true,
    body,
    footer: [docsBtn, mkBtn('知道了', 'primary', () => m.close())],
  });
}

// ------------------------------------------------------------------ 新建条目
// 新建条目弹窗里的材料卡：付款截图、实物图、查验单，按方案定义取舍和排序。
const ENTRY_ROLE_KEYS = { payment_screenshot: 'payment', physical_image: 'physical', inspection_pdf: 'inspection' };
const ENTRY_ROLE_HINTS = {
  payment_screenshot: (role) => `可多张 · ${(role.min_count || 0) > 0 ? '必需' : '浅色背景'}`,
  physical_image: (role) => `可多张 · ${(role.min_count || 0) > 0 ? '必需' : '可选'}`,
  inspection_pdf: (role) => (role.min_count || 0) > 0 ? '必需' : '可选',
};
const ENTRY_ROLE_DEFAULTS = [
  { id: 'payment_screenshot', label: '付款截图', order: 1 },
  { id: 'physical_image', label: '实物图', order: 3 },
  { id: 'inspection_pdf', label: '查验单 PDF', order: 4 },
];

function entryMaterialRoles(definition) {
  if (!definition) return ENTRY_ROLE_DEFAULTS;
  const declared = Array.isArray(definition.declared_materials) ? new Set(definition.declared_materials) : null;
  return (definition.materials || [])
    .filter((role) => ENTRY_ROLE_KEYS[role.id] && role.presentation !== 'hidden' && (!declared || declared.has(role.id) || (role.min_count || 0) > 0))
    .sort((a, b) => (a.order || 0) - (b.order || 0));
}

function openNewEntry() {
  if (!State.currentProfileId) { toast('请先创建报账人', 'err'); openProfileManager(true); return; }

  const picked = { xml: null, pdf: null, payments: [], physical: [], inspection: null };
  const body = el('div');
  const schemeDefinition = () => {
    const id = $('[data-import-scheme]', body)?.value;
    return (State.schemes || []).find((scheme) => scheme.id === id)?.definition || State.scheme?.definition || null;
  };

  function uploadTile(key, label, hint, ph, ico, attrs = '') {
    return `<button type="button" class="upload-tile" data-tile="${key}" data-pick="${key}"${attrs}>
      <div class="ut-head"><span class="ut-title">${ico} ${label}</span><span class="ut-action">${ph}</span></div>
      <div class="ut-hint">${hint}</div>
      <div class="ut-name" id="ne-${key}-name" hidden></div>
    </button>`;
  }
  const utIco = (svg) => wrapSvg(svg, 16);
  const materialTile = (role) => {
    const key = ENTRY_ROLE_KEYS[role.id];
    const single = key === 'inspection';
    return uploadTile(key, esc(role.label), ENTRY_ROLE_HINTS[role.id](role), single ? '选择文件' : '选择图片',
      utIco(single ? iconInspect() : iconImage()), ' data-material-tile');
  };

  body.innerHTML = `
    <div class="form-row">
      <label>抬头</label>
      <select id="neTitle">
        ${titleChoiceOptions(State.defaultEntryTitle)}
      </select>
    </div>
    ${claimantConfirmHtml()}
    <div class="upload-grid">
      ${uploadTile('pdf', '发票 PDF', '推荐上传', '选择文件', utIco(iconPdf()))}
      ${uploadTile('xml', '发票 XML', '识别更准', '选择文件', utIco(iconXml()))}
    </div>
    <div id="nePreview"></div>`;

  const roleFor = (key) => entryMaterialRoles(schemeDefinition()).find((item) => ENTRY_ROLE_KEYS[item.id] === key);
  const roleLabel = (key) => roleFor(key)?.label || { payment: '付款截图', physical: '实物图', inspection: '查验单' }[key];
  const showPickName = (key, paths) => {
    const tile = body.querySelector(`[data-tile="${key}"]`);
    const nameEl = body.querySelector(`#ne-${key}-name`);
    if (!tile || !nameEl) return;
    nameEl.textContent = ['pdf', 'xml', 'inspection'].includes(key) ? baseName(paths[0]) : `${paths.length} 张${roleLabel(key)}`;
    nameEl.hidden = false;
    tile.classList.add('has-file');
    const act = tile.querySelector('.ut-action');
    if (act) act.textContent = '已选';
  };
  const restorePicks = () => {
    if (picked.payments.length) showPickName('payment', picked.payments);
    if (picked.physical.length) showPickName('physical', picked.physical);
    if (picked.inspection) showPickName('inspection', [picked.inspection]);
  };

  function bindPick(btn) {
    btn.onclick = async () => {
      const key = btn.dataset.pick;
      try {
        const multiple = key === 'payment' || key === 'physical';
        const res = await Api.pickFiles(multiple);
        const paths = res.paths || [];
        if (!paths.length) return;
        if (key === 'payment') picked.payments = paths;
        else if (key === 'physical') picked.physical = paths;
        else if (key === 'inspection') picked.inspection = paths[0];
        else picked[key] = paths[0];
        showPickName(key, paths);
        if (key === 'xml' || key === 'pdf') await preview();
      } catch (e) { toast(e.message, 'err'); }
    };
  }

  // 换方案时只重建材料卡；发票文件仍按已选内容识别。
  const paintMaterialTiles = () => {
    const grid = body.querySelector('.upload-grid');
    grid.querySelectorAll('[data-material-tile]').forEach((tile) => tile.remove());
    grid.insertAdjacentHTML('beforeend', entryMaterialRoles(schemeDefinition()).map(materialTile).join(''));
    grid.querySelectorAll('[data-material-tile][data-pick], [data-material-tile] [data-pick]').forEach(bindPick);
  };

  body.querySelectorAll('[data-pick]').forEach(bindPick);

  async function preview() {
    if (!picked.xml && !picked.pdf) return;
    const progress = taskProgress('正在识别发票信息…');
    try {
      const r = await Api.parseFiles(picked.xml, picked.pdf, $('[data-import-scheme]',body)?.value || null);
      const p = r.parsed, c = r.check;
      const prev = body.querySelector('#nePreview');
      prev.innerHTML = `
        <div class="detail-section" style="margin-top:18px">
          <h3>识别结果 <span class="badge ${c.status}">${CHECK_LABEL[c.status]}</span></h3>
          <div class="kv">
            <span class="k">发票号码</span><span class="v-mono">${esc(p.invoice_no || '—')}</span>
            <span class="k">发票日期</span><span>${esc(p.invoice_date || '—')}</span>
            <span class="k">销售方</span><span>${esc(p.seller || '—')}</span>
            <span class="k">购买方抬头</span><span>${esc(p.buyer_name || '—')}</span>
            <span class="k">价税合计</span><span><b class="ne-preview-total">${fmtMoney(p.total)}</b></span>
            <span class="k">明细条数</span><span>${p.items.length}</span>
          </div>
          ${c.message ? `<ul class="hint warn compact-hint check-lines">${checkMessageLines(c.message).map((line) => `<li>${esc(line)}</li>`).join('')}</ul>` : ''}
        </div>`;
      const titleSel = body.querySelector('#neTitle');
      if (!titleSel.value && p.buyer_name) titleSel.value = p.buyer_name;
    } catch (e) { toast('识别失败：' + e.message, 'err'); }
    finally { progress.close(); }
  }

  let saveBtn = null;
  const create = async () => {
    const curBatchId = actualBatchId();
    const curBatchObj = curBatchId ? State.batches.find((b) => b.id === curBatchId) : null;
    const focusedReimbursed = !!(curBatchObj && isBatchReimbursed(curBatchObj));
    const targetBatchId = (curBatchId && !focusedReimbursed && !curBatchObj?.archived) ? curBatchId : null;
    window.TidocUI?.setBusy(saveBtn, true, '保存中…');
    const progress = taskProgress('正在保存条目并识别材料…');
    try {
      const paymentAiJobId = await PaymentAiUI.prepare(picked.payments, progress);
      const createdEntry = await Api.createEntry({
        profileId: selectedClaimantId(body),
        title: body.querySelector('#neTitle').value,
        xmlPath: picked.xml, pdfPath: picked.pdf,
        paymentPaths: picked.payments, physicalPaths: picked.physical,
        inspectionPath: picked.inspection,
        status: 'draft',
        schemeId: $('[data-import-scheme]',body)?.value || null,
        batchId: targetBatchId,
        paymentAiJobId,
      });
      m.close();
      const payments = (createdEntry.attachments || []).filter(att => att.type === 'payment_screenshot').map(att => ({
        paid_amount: att.recognized_value || '', payment_ai: {needs_review: att.recognition_status === 'review', reason: att.recognition_message || ''},
      }));
      if (payments.length) await settlePaymentAmountAfterAdd(createdEntry.id, payments);
      await refreshEntries();
      toast(focusedReimbursed ? '当前批次已报销封口，新导入条目已放入「未进批次」' : '已保存', 'ok');
    } catch (e) {
      window.TidocUI?.setBusy(saveBtn, false);
      toast(e.message, 'err');
    }
    finally { progress.close(); }
  };

  body.insertAdjacentHTML('afterbegin',AdapterUI.chooser());
  paintMaterialTiles();
  const schemePicker = $('[data-import-scheme]',body);
  if (schemePicker) schemePicker.onchange = () => {
    const visible = new Set(entryMaterialRoles(schemeDefinition()).map((role) => ENTRY_ROLE_KEYS[role.id]));
    if (!visible.has('payment')) picked.payments = [];
    if (!visible.has('physical')) picked.physical = [];
    if (!visible.has('inspection')) picked.inspection = null;
    paintMaterialTiles();
    restorePicks();
    preview();
  };
  saveBtn = mkBtn('保存', 'primary', () => create());
  const m = modal({
    title: '新建报账条目',
    subhead: '上传 PDF / XML 自动识别，材料不齐可先存草稿',
    wide: true, body,
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      saveBtn,
    ],
  });
}

// ------------------------------------------------------------------ 批量导入
async function openBatchImport() {
  if (!State.currentProfileId) { toast('请先创建报账人', 'err'); openProfileManager(true); return; }
  const body = el('div');
  body.innerHTML = `
    <div class="import-choice-grid">
      <button class="import-choice" id="biFolder">
        <b>选择文件夹</b>
        <span>扫描其中的发票 PDF 和 XML</span>
      </button>
      <button class="import-choice" id="biFiles">
        <b>多选发票文件</b>
        <span>选择几张 PDF，可同时选 XML</span>
      </button>
    </div>
    <div id="biQrTip"></div>`;
  mountQrTip(body.querySelector('#biQrTip'));
  const m = modal({
    title: '批量导入',
    body,
    footer: [mkBtn('取消', 'ghost', () => m.close())],
  });
  body.querySelector('#biFolder').onclick = () => { m.close(); openBatchImportFromFolder(); };
  body.querySelector('#biFiles').onclick = () => { m.close(); openBatchImportFromFiles(); };
}

async function openBatchImportFromFolder() {
  let picked;
  try { picked = await Api.pickFolder(); } catch (e) { toast(e.message, 'err'); return; }
  const folder = picked && picked.path;
  if (!folder) return;
  const progress = taskProgress('正在扫描文件夹中的发票和 XML…');
  try {
    const scan = await Api.scanFolder(folder);
    openBatchImportPreview(scan, folder);
  } catch (e) { toast('扫描失败：' + e.message, 'err'); }
  finally { progress.close(); }
}

async function openBatchImportFromFiles() {
  let picked;
  try { picked = await Api.pickFiles(true); } catch (e) { toast(e.message, 'err'); return; }
  const paths = (picked && picked.paths) || [];
  if (!paths.length) return;
  const progress = taskProgress(`正在扫描 ${paths.length} 个发票文件…`);
  try {
    const scan = await Api.scanFiles(paths);
    openBatchImportPreview(scan, `${paths.length} 个文件`);
  } catch (e) { toast('扫描失败：' + e.message, 'err'); }
  finally { progress.close(); }
}

function openBatchImportPreview(scan, sourceLabel, options = {}) {
  const groups = scan.groups.map((g) => ({
    key: g.key,
    label: g.label,
    selected: g.selected !== false,
    created: false,
    error: '',
    warnings: g.warnings || [],
    files: g.files.map((f) => ({ ...f })),
  }));
  const ungrouped = scan.ungrouped || [];
  const ignored = scan.ignored || [];
  const pendingMaterialInfos = options.pendingMaterialInfos || [];
  const activeBatches = State.batches.filter((batch) => !batch.archived && !isBatchReimbursed(batch));
  const currentBatchId = actualBatchId();
  const currentBatchObj = currentBatchId ? State.batches.find((batch) => batch.id === currentBatchId) : null;
  const focusedReimbursed = !!(currentBatchObj && isBatchReimbursed(currentBatchObj));
  let selectedImportProfileId = State.currentProfileId || State.profiles[0]?.id || '';
  let selectedImportBatchId = activeBatches.some((batch) => batch.id === currentBatchId) ? currentBatchId : '';
  if (focusedReimbursed) {
    toast('当前批次已报销封口，新导入条目已放入「未进批次」');
  }
  let newImportBatchName = '';
  const NEW_IMPORT_BATCH = '__new_batch__';

  const body = el('div');
  // 二维码取票的结果（取回几张、哪些没成功）放在窗口里；「在浏览器中打开」只需绑定一次，重绘不影响。
  if (options.qrReport) bindQrReport(body, options.qrReport);
  const render = () => {
    const groupRows = groups.map((g, gi) => `
      <div class="bi-group${g.selected ? '' : ' off'}${g.error ? ' failed' : ''}${g.created ? ' created' : ''}">
        <div class="bi-group-head">
          <label class="bi-ignore"><input type="checkbox" data-bi-group="${gi}" ${g.selected ? 'checked' : ''} ${g.created ? 'disabled' : ''}/> ${g.created ? '已创建' : '导入'}</label>
          <b>组 ${esc(g.label)}</b>
          <span class="bi-count">${batchGroupSummary(g)}</span>
        </div>
        ${g.files.map((f) => `
          <div class="bi-file">
            <span class="attach-type">${esc(f.type_label || attachTypeLabel(f.type))}</span>
            <span class="bi-name" data-tooltip-overflow="${esc(f.name)}">${esc(f.name)}</span>
            ${f.warning ? `<span class="bi-warning">${esc(f.warning)}</span>` : ''}
          </div>`).join('')}
        ${(g.warnings || []).length ? `<div class="bi-warning">${g.warnings.map(esc).join('；')}</div>` : ''}
        ${g.error ? `<div class="bi-error"><b>未创建：</b>${esc(g.error)}${g.existingBatchReimbursed && g.existingBatchReimbDate && !String(g.error).includes(g.existingBatchReimbDate) ? `（报销日期：${esc(g.existingBatchReimbDate)}）` : ''}${g.existingEntryId ? ` <button type="button" class="link-btn" data-bi-existing="${esc(g.existingEntryId)}">查看已有条目</button>` : ''}</div>` : ''}
      </div>`).join('') || '<div class="hint">没有找到可导入的发票 PDF 或有效 XML。可以先导入 XML，打印票面前补充 PDF。</div>';

    const ungroupedRows = ungrouped.length ? `
      <div class="detail-section" style="margin-top:16px">
        <h3>未匹配 XML<span class="h3-line"></span></h3>
        <div class="hint" style="margin-bottom:10px">这些 XML 暂未识别到发票号，请检查文件后重试。有发票号的 XML 可先导入，打印票面前再补 PDF。</div>
        <div class="bi-muted-list">${ungrouped.map((f) => `
          <div class="bi-file">
            <span class="attach-type">${esc(f.type_label || 'XML')}</span>
            <span class="bi-name" data-tooltip-overflow="${esc(f.name)}">${esc(f.name)}</span>
            <span class="bi-warning">${esc(f.warning || '')}</span>
          </div>`).join('')}</div>
      </div>` : '';

    const pendingRows = pendingMaterialInfos.length ? `
      <div class="detail-section" style="margin-top:16px">
        <h3>可自动绑定材料<span class="h3-line"></span></h3>
        <div class="bi-muted-list">${pendingMaterialInfos.map((f) => `
          <div class="bi-file">
            <span class="attach-type">${esc(f.type_label || attachTypeLabel(f.type))}</span>
            <span class="bi-name" data-tooltip-overflow="${esc(f.name)}">${esc(f.name)}</span>
            ${f.invoice_no ? `<span class="bi-warning">发票号 ${esc(f.invoice_no)}</span>` : ''}
            ${f.warning ? `<span class="bi-warning">${esc(f.warning)}</span>` : ''}
          </div>`).join('')}</div>
      </div>` : '';

    const ignoredRows = ignored.length ? `
      <div class="detail-section" style="margin-top:16px">
        <h3>未参与批量<span class="h3-line"></span></h3>
        <div class="bindle-inline-note" style="margin-bottom:8px">拖到主界面或条目详情中绑定到具体条目</div>
        <div class="bi-muted-list">${ignored.map((f) => `
          <div class="bi-file">
            <span class="attach-type">${esc(f.type_label || '跳过')}</span>
            <span class="bi-name" data-tooltip-overflow="${esc(f.name)}">${esc(f.name)}</span>
            <span class="bi-warning">${esc(f.warning || '')}</span>
          </div>`).join('')}</div>
      </div>` : '';

    const countText = `共 ${scan.total_files} 个文件`;
    const sourceText = sourceLabel && sourceLabel !== `${scan.total_files} 个文件` ? `${esc(sourceLabel)} · ${countText}` : countText;
    body.innerHTML = `
      ${AdapterUI.chooser()}
      <div class="batch-import-summary">
        <div><span>条目</span><b>${scan.invoice_pdf_count || groups.length}</b></div>
        <div><span>XML</span><b>${scan.matched_xml_count || 0}</b></div>
        <div><span>跳过</span><b>${ignored.length + ungrouped.length}</b></div>
      </div>
      <div class="bindle-inline-note" style="margin-top:10px">${sourceText}（按发票 PDF 建条并带入同组 XML）</div>
      ${qrReportHtml(options.qrReport)}
      <div class="import-assignment-grid">
        ${claimantConfirmHtml(selectedImportProfileId)}
        <div class="form-row claimant-row">
          <label for="biBatchSelect">报账批次</label>
          <select id="biBatchSelect">
            <option value=""${selectedImportBatchId ? '' : ' selected'}>未进批次</option>
            ${activeBatches.map((batch) => `<option value="${esc(batch.id)}"${batch.id === selectedImportBatchId ? ' selected' : ''}>${esc(batch.name)}${batchSharedInfo(batch) ? '（共享）' : ''} · ${batch.stats?.count || 0} 条</option>`).join('')}
            <option value="${NEW_IMPORT_BATCH}"${selectedImportBatchId === NEW_IMPORT_BATCH ? ' selected' : ''}>＋ 新建批次…</option>
          </select>
          <input id="biNewBatchName" class="${selectedImportBatchId === NEW_IMPORT_BATCH ? '' : 'hidden'}" value="${esc(newImportBatchName)}" placeholder="输入新批次名称" aria-label="新批次名称"/>
        </div>
      </div>
      <div class="bi-groups" style="margin-top:14px">${groupRows}</div>
      ${pendingRows}
      ${ungroupedRows}
      ${ignoredRows}`;

    const claimantSelect = body.querySelector('[data-claimant-select]');
    if (claimantSelect) claimantSelect.onchange = () => { selectedImportProfileId = claimantSelect.value; };
    const batchSelect = body.querySelector('#biBatchSelect');
    const newBatchInput = body.querySelector('#biNewBatchName');
    batchSelect.onchange = () => {
      selectedImportBatchId = batchSelect.value;
      newBatchInput.classList.toggle('hidden', selectedImportBatchId !== NEW_IMPORT_BATCH);
      if (selectedImportBatchId === NEW_IMPORT_BATCH) newBatchInput.focus();
    };
    newBatchInput.oninput = () => { newImportBatchName = newBatchInput.value; };
    body.querySelectorAll('[data-bi-existing]').forEach(button => {
      button.onclick = () => openEntryDetail(button.dataset.biExisting).catch(e => toast(e.message, 'err'));
    });

    body.querySelectorAll('[data-bi-group]').forEach((cb) => {
      cb.onchange = () => {
        const group = groups[+cb.dataset.biGroup];
        group.selected = cb.checked;
        group.error = '';
        render();
      };
    });
    enhanceNativeSelects(body);
    setupInlineProfileCreation(body);
  };
  render();

  const selectedImportPaths = () => groups
    .filter((g) => g.selected)
    .flatMap((g) => g.files.map((f) => f.path));
  const allPreviewPaths = () => options.cleanupPaths || [
    ...groups.flatMap((g) => g.files.map((f) => f.path)),
    ...ungrouped.map((f) => f.path),
    ...ignored.map((f) => f.path),
    ...pendingMaterialInfos.map((f) => f.path),
  ];
  let cleanupOnClose = allPreviewPaths;
  const createdEntries = [];
  let resolvedBatchId = '';
  let resolvedBatchName = '';
  let m;
  const assignCreatedEntriesToBatch = async (progress) => {
    const ids = createdEntries.map((entry) => entry.entry_id || entry.id).filter(Boolean);
    if (!ids.length || !selectedImportBatchId) return;
    if (selectedImportBatchId === NEW_IMPORT_BATCH && !newImportBatchName.trim()) {
      throw new Error('请填写新批次名称');
    }
    progress.update('正在设置报账批次…');
    if (selectedImportBatchId === NEW_IMPORT_BATCH) {
      if (!resolvedBatchId) {
        const batch = await Api.createBatch(newImportBatchName.trim(), '', ids);
        resolvedBatchId = batch.id;
        resolvedBatchName = batch.name;
      } else {
        await Api.setEntriesBatch(ids, resolvedBatchId);
      }
      return;
    }
    await Api.setEntriesBatch(ids, selectedImportBatchId);
    resolvedBatchId = selectedImportBatchId;
    resolvedBatchName = activeBatches.find((batch) => batch.id === selectedImportBatchId)?.name || '';
  };
  const finishCreatedEntries = async (progress) => {
    await assignCreatedEntriesToBatch(progress);
    if (pendingMaterialInfos.length) progress.update('正在识别并匹配随附材料…');
    const bind = pendingMaterialInfos.length && createdEntries.length
      ? await autoBindMaterialInfos(pendingMaterialInfos, createdEntries)
      : { auto: [], manual: [] };
    const manualPaths = new Set((bind.manual || []).map((f) => f.path));
    const cleanupNow = allPreviewPaths().filter((p) => !manualPaths.has(p));
    cleanupOnClose = () => [];
    await cleanupDroppedPaths(cleanupNow);
    await refreshEntries();
    m.close();
    if (bind.auto && bind.auto.length) {
      toast(`已创建 ${createdEntries.length} 条${resolvedBatchName ? `到「${resolvedBatchName}」` : ''}，并绑定 ${bind.auto.length} 份材料`, 'ok');
    } else {
      toast(`已创建 ${createdEntries.length} 条${resolvedBatchName ? `到「${resolvedBatchName}」` : ''}`, 'ok');
    }
  };
  let submitting = false;
  m = modal({
    title: '确认导入',
    guard: () => !submitting,
    wide: true, body,
    onClose: () => cleanupDroppedPaths(cleanupOnClose()),
    footer: [
      mkBtn('取消', 'ghost', async () => {
        if (submitting) return;
        await cleanupDroppedPaths(allPreviewPaths());
        m.close();
      }),
      mkBtn('创建选中条目', 'primary', async () => {
        if (submitting) return;
        submitting = true;
        const submit = m.foot.querySelector('.btn.primary');
        submit.disabled = true;
        try {
          if (selectedImportBatchId === NEW_IMPORT_BATCH && !newImportBatchName.trim()) {
            toast('请填写新批次名称', 'err');
            body.querySelector('#biNewBatchName')?.focus();
            return;
          }
          const payload = groups
            .filter((g) => g.selected && !g.created)
            .map((g) => ({ key: g.key, label: g.label, files: g.files.map((f) => ({ path: f.path, type: f.type })) }));
          body.inert = true;
          if (!payload.length) {
            if (!createdEntries.length) { toast('没有可创建的分组', 'err'); return; }
            const progress = taskProgress('正在完成已创建条目的材料处理…');
            try { await finishCreatedEntries(progress); }
            catch (e) { toast(e.message, 'err'); }
            finally { progress.close(); }
            return;
          }
          const progress = taskProgress(`正在创建 ${payload.length} 个报账条目…`);
          try {
            const r = await Api.batchCreateEntries(selectedClaimantId(body), payload, '', $('[data-import-scheme]',body)?.value || null, selectedImportBatchId === NEW_IMPORT_BATCH ? null : selectedImportBatchId || null);
            createdEntries.push(...(r.created_entries || []));
            const failedByKey = new Map((r.failed || []).map((item) => [item.key || item.group, item]));
            const createdKeys = new Set((r.created_entries || []).map((item) => item.group));
            groups.forEach((group) => {
              const failure = failedByKey.get(group.key) || failedByKey.get(group.label);
              if (failure) {
                group.error = failure.error || '导入失败';
                group.existingEntryId = failure.existing_entry_id || '';
                group.existingBatchReimbursed = !!failure.existing_batch_reimbursed;
                group.existingBatchReimbDate = failure.existing_batch_reimbursement_date || '';
                group.selected = false;
              } else if (createdKeys.has(group.key) || payload.some((item) => item.key === group.key)) {
                group.created = true;
                group.selected = false;
                group.error = '';
              }
            });
            await refreshEntries();
            if (r.failed && r.failed.length) {
              render();
              if (createdEntries.length) {
                const primary = m.foot.querySelector('.btn.primary');
                if (primary) primary.textContent = '完成已创建条目';
              }
              const detail = r.failed.length === 1
                ? `${r.created ? `已创建 ${r.created} 条；` : ''}未创建：${r.failed[0].error}`
                : `有 ${r.failed.length} 组未创建，请查看标红原因`;
              toast(detail, 'err');
              return;
            }
            await finishCreatedEntries(progress);
          } catch (e) { toast(e.message, 'err'); }
          finally { progress.close(); }
        } finally {
          submitting = false;
          submit.disabled = false;
          body.inert = false;
        }
      }),
    ],
  });
}

function batchGroupSummary(g) {
  const count = (type) => g.files.filter((f) => f.type === type).length;
  return count('invoice_xml') ? `${g.files.length} 个文件 · 含 XML` : `${g.files.length} 个文件`;
}

// ------------------------------------------------------------------ 条目详情
let detailOpenSequence = 0;

function detailEntryIds() {
  const cards = typeof entryCards === 'function' ? entryCards() : [];
  const ids = cards.map((card) => card?.dataset?.entryId).filter(Boolean);
  if (ids.length) return ids;
  return (State.entries || []).map((entry) => entry?.id).filter(Boolean);
}

function buildDetailNav(entryId, onStep) {
  const ids = detailEntryIds();
  const index = ids.indexOf(entryId);
  if (ids.length <= 1 || index < 0) return null;
  const wrap = el('div', 'detail-nav');
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', '切换条目');
  const prevIcon = uiIcon('chevronLeft', 15) || '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
  const nextIcon = uiIcon('chevronRight', 15) || '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';
  const makeBtn = (dir, label, icon, disabled) => {
    const btn = el('button', 'modal-head-action', icon);
    btn.type = 'button';
    btn.dataset.detailNav = dir;
    btn.setAttribute('aria-label', label);
    btn.dataset.tooltip = label;
    btn.disabled = disabled;
    btn.onclick = () => onStep(dir === 'prev' ? -1 : 1, true);
    return btn;
  };
  const pos = el('span', 'detail-nav-pos', `${index + 1} / ${ids.length}`);
  pos.setAttribute('aria-live', 'polite');
  wrap.append(
    makeBtn('prev', '上一条（←）', prevIcon, index <= 0),
    pos,
    makeBtn('next', '下一条（→）', nextIcon, index >= ids.length - 1),
  );
  return wrap;
}

async function openEntryDetail(entryId, currentDetail = null, navOptions = {}) {
  const seq = ++detailOpenSequence;
  let e;
  try { e = currentDetail || await Api.getEntry(entryId); } catch (err) { toast(err.message, 'err'); return; }
  if (seq !== detailOpenSequence) return;
  if (navOptions.replaceModal && !navOptions.replaceModal.mask?.isConnected) return;
  if (!e) { toast('条目不存在', 'err'); return; }

  const body = el('div');
  const f = e.fields || {};
  const owner = State.profileById[e.profile_id];
  const railway = typeof RailwayUI !== 'undefined' && RailwayUI.isRailway(e);
  const reimbBatch = entryReimbursedBatch(e);
  const reimbLocked = !!reimbBatch;

  const itemsRows = (e.items || []).map((it) => {
    const cols = [
      { f: 'actual_name', v: it.actual_name || it.name, cls: '' },
      { f: 'unit', v: it.unit, cls: '' },
      { f: 'quantity', v: it.quantity, cls: 'num' },
      { f: 'unit_price', v: it.unit_price, cls: 'num' },
      { f: 'total', v: it.total, cls: 'num' },
    ];
    return `<tr data-item-id="${it.id}">${cols.map((c) =>
      `<td class="${c.cls}"><span class="cell-val">${c.f === 'quantity' ? fmtQuantity(c.v) : (c.f === 'total' || c.f === 'unit_price' ? fmtMoney(c.v) : esc(c.v || '\u2014'))}</span>${reimbLocked ? '' : `<input class="cell-input${c.cls === 'num' ? ' num' : ''}" data-item-field="${c.f}" value="${esc(c.v || '')}"/>`}</td>`
    ).join('')}<td class="act">${reimbLocked ? '' : `<button class="del-row" data-del-item="${it.id}" title="删除此行">${CLOSE_ICON}</button>`}</td></tr>`;
  }).join('') || `<tr><td colspan="6" style="color:var(--ink-soft)">无明细</td></tr>`;

  // 附件按条目方案里的材料角色分组展示（发票 / 付款截图 / 查验单 / 自定义材料…）；缺的角色显式提示。
  // 旧数据没有方案时回退到内置四类。
  const atts = e.attachments || [];
  const roles = (e.material_roles || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0));
  const requiredRoleIds = new Set(roles.filter((role) => typeof role.required === 'boolean' ? role.required : (role.min_count || 0) > 0).map((role) => role.id));
  (e.diagnostics || []).forEach((d) => {
    if (['MATERIAL_REQUIRED', 'RULE_MATERIAL_REQUIRED'].includes(d.code)) requiredRoleIds.add(d.target);
  });
  const isLiveAttachment = (a) => !a.role_definition_revision_id || a.role_definition_revision_id === e.scheme_revision_id;
  const reclassifiableRoles = roles.filter((role) => role.id !== 'invoice' && role.reclassifiable !== false);
  const attRow = (a, byRole) => `
      <div class="attach-item">
        <span class="attach-name" data-tooltip-overflow="${esc(a.original_name)}">${esc(a.original_name)}${a.type === 'payment_screenshot' ? paymentAttachmentBadge(a) : ''}${a.type === 'payment_screenshot' && a.recognition_message ? `<small class="attachment-ai-hint">${esc(a.recognition_message)}</small>` : ''}${a.type === 'inspection_pdf' ? inspectionAttachmentHint(a, e.invoice_no) : ''}</span>
        <div class="attach-actions">
          ${byRole
            ? `<select class="attach-type-select" data-att-role="${a.id}" aria-label="调整材料角色"${reimbLocked ? ' disabled' : ''}>
                <option value="">调整材料角色</option>
                ${reclassifiableRoles.map((role) => `<option value="${esc(role.id)}"${role.id === attachmentRoleId(a) && isLiveAttachment(a) ? ' selected' : ''}>${esc(role.label)}</option>`).join('')}
              </select>`
            : `<select class="attach-type-select" data-att-type="${a.id}"${reimbLocked ? ' disabled' : ''}>
                ${ATTACHMENT_TYPE_OPTS.map(([v, l]) => `<option value="${v}"${v === a.type ? ' selected' : ''}>${l}</option>`).join('')}
              </select>`}
          <input class="attach-note" data-att-note="${a.id}" value="${esc(a.note || '')}" placeholder="材料备注"/>
          <button class="btn small ghost" data-open-att="${a.id}">打开</button>
          <button class="btn small ghost" data-reveal-att="${a.id}">位置</button>
          ${reimbLocked ? '' : `<button class="btn small ghost" data-replace-att="${a.id}">替换</button><button class="btn small danger" data-del-att="${a.id}">删除</button>`}
        </div>
      </div>`;
  // spec: { key, label, list, required, hint, addType, roleId, online }
  const attGroup = (spec) => {
    const { list } = spec;
    const has = list.length > 0;
    const rows = list.map((a) => attRow(a, !!spec.roleId && spec.roleId.startsWith('custom:'))).join('');
    return `
      <div class="att-group${has ? ' has' : ' missing'}" data-att-group="${esc(spec.key)}" data-att-required="${spec.required ? '1' : '0'}" data-att-hint="${esc(spec.hint)}">
        <div class="att-group-head">
          <span class="att-group-dot"></span>
          <span class="att-group-title">${esc(spec.label)}</span>
          <span class="att-group-required">${spec.required ? '必需' : '可选'}</span>
          <span class="att-group-status">${has ? `已上传 ${list.length}` : '未上传'}</span>
          ${reimbLocked ? '' : `<span class="att-group-actions">
            ${spec.online ? `<button class="btn small att-group-add verify-online" data-online-verification>${has ? '重新查验' : '在线查验'}</button>` : ''}
            <button class="btn small att-group-add" ${spec.roleId ? `data-add-att-role="${esc(spec.roleId)}"` : `data-add-att-type="${esc(spec.addType)}"`}>＋ ${spec.online ? '上传' : '添加'}</button>
          </span>`}
        </div>
        ${has ? `<div class="attach-list">${rows}</div>` : `<div class="att-group-hint">${esc(spec.hint)}</div>`}
      </div>`;
  };
  const BUILTIN_ROLE_HINTS = {
    invoice: '上传发票 PDF 或 XML，用于识别发票信息。',
    payment_screenshot: '上传付款截图，作为实付凭证。',
    physical_image: '上传实物照片，作为物资凭证。',
    inspection_pdf: '上传发票查验单 PDF。',
    other: '',
  };
  const verifyOnline = verificationVisible(e) && !railway;
  let attachSection = '';
  if (roles.length) {
    const shownIds = new Set();
    attachSection = roles.map((role) => {
      const list = atts.filter((a) => isLiveAttachment(a) && attachmentRoleId(a) === role.id);
      const required = requiredRoleIds.has(role.id);
      // 隐藏的角色只在已有材料时出现；实物图与"其他材料"沿用"必需或已有才显示"，方案自定义的材料总是显示以便添加。
      if (role.presentation === 'hidden' && !list.length) return '';
      if (['physical_image', 'other'].includes(role.id) && !list.length && !required && !role.quick_action) return '';
      shownIds.add(role.id);
      const custom = role.id.startsWith('custom:');
      return attGroup({
        key: role.id,
        label: role.label,
        list,
        required,
        hint: BUILTIN_ROLE_HINTS[role.id] ?? `上传${role.label}${role.extensions?.length ? `（${role.extensions.join(' ')}）` : ''}。`,
        addType: role.id === 'invoice' ? 'invoice_pdf' : custom ? 'other' : role.id,
        roleId: custom ? role.id : '',
        online: role.id === 'inspection_pdf' && verifyOnline,
      });
    }).join('');
    // 来自其他方案版本或外部方案、本方案没有对应角色的材料：保留展示，可手动对应到本方案角色。
    const loose = atts.filter((a) => !(isLiveAttachment(a) && shownIds.has(attachmentRoleId(a))));
    if (loose.length) {
      attachSection += `
      <details class="att-group has att-group-loose" data-att-required="0" data-att-hint="">
        <summary class="att-group-head"><span class="att-group-dot"></span><span class="att-group-title">已有材料／外部材料</span><span class="att-group-status">${loose.length} 份</span></summary>
        <div class="attach-list">${loose.map((a) => attRow(a, true)).join('')}</div>
      </details>`;
    }
  } else {
    const legacyGroup = (key, label, types, hint) => attGroup({
      key, label, list: atts.filter((a) => types.includes(a.type)),
      required: key in State.materialRequirements ? State.materialRequirements[key] !== false : false,
      hint, addType: types[0], online: key === 'inspection_pdf',
    });
    attachSection = [
      legacyGroup('invoice', '发票', ['invoice_pdf', 'invoice_xml'], BUILTIN_ROLE_HINTS.invoice),
      legacyGroup('payment_screenshot', '付款截图', ['payment_screenshot'], BUILTIN_ROLE_HINTS.payment_screenshot),
      (State.materialRequirements.physical_image || atts.some((a) => a.type === 'physical_image')
        ? legacyGroup('physical_image', '实物图', ['physical_image'], BUILTIN_ROLE_HINTS.physical_image) : ''),
      legacyGroup('inspection_pdf', '查验单', ['inspection_pdf'], BUILTIN_ROLE_HINTS.inspection_pdf),
      (atts.some((a) => a.type === 'other') ? legacyGroup('other', '其他', ['other'], '') : ''),
    ].join('');
  }

  const history = (e.history || []).map((h) => `
    <div class="hitem">
      <span class="h-time">${esc(h.changed_at)}</span>
      <span class="h-field">${esc(historyFieldLabel(h.field))}</span>
      <span class="h-val">「${esc(historyValue(h.field, h.old_value))}」→「${esc(historyValue(h.field, h.new_value))}」</span>
    </div>`).join('')
    || '<div class="attach-item" style="color:var(--ink-soft)">暂无修改记录</div>';

  const completenessLine = (detail) => {
    const state = detail.completeness || { ready: false, missing: [] };
    // 缺哪些材料由「报账材料」分组逐项标注，这里只在齐全时给一句确认，避免重复。
    if (!state.ready) return '';
    const detailPaidRequired = typeof detail.paid_required === 'boolean'
      ? detail.paid_required
      : (detail.diagnostics || []).some((d) => d.code === 'RULE_FIELD_REQUIRED' && ['entry.paid_amount', 'invoice.paid_amount'].includes(d.target));
    const hasPaid = !!(detail.fields?.paid_amount?.current || '').trim();
    const showPaid = (detailPaidRequired || hasPaid) && (!(typeof RailwayUI !== 'undefined' && RailwayUI.isRailway(detail)) || detailPaidRequired);
    // 识别提醒不影响材料齐备，但此时发票内容还没核对完，不能写「校验通过」。
    const text = detail.check_status === 'warning' && (detail.check_open || []).length
      ? `材料齐全${showPaid ? '、实付已填' : ''}；识别提醒还需要核对。`
      : `材料齐全${showPaid ? '、实付已填、' : '，'}校验通过。`;
    return `<p style="margin-top:10px;color:var(--ink-soft)">${text}</p>`;
  };
  const compLine = completenessLine(e);

  const reimbNoticeHtml = reimbLocked
    ? `<p class="reimb-detail-lock-notice">所属批次「${esc(reimbBatch.name)}」已${reimbBatch.reimbursement_date ? `于 ${esc(reimbBatch.reimbursement_date)} ` : ''}报销封口，仅可修改备注和标签。</p>`
    : '';
  body.innerHTML = `
    ${reimbNoticeHtml}
    ${HubUI.detailBannerHtml(e)}
    ${railway ? RailwayUI.detailSummary(e, lockedKV(RailwayUI.facts(e).business_type === 'refund' ? '手续费金额' : '票价', 'total', e.total, true, true)) : ''}
    <div class="detail-top-grid">
      <div class="detail-section">
        <h3>${railway ? '发票信息' : '关键信息'} <span data-detail-check-badge>${detailCheckBadge(e)}</span><span class="h3-line"></span></h3>
        <div class="kv compact">
          ${lockedKV('发票号码', 'invoice_no', e.invoice_no, true)}
          ${lockedKV(railway ? '开票日期' : '发票日期', 'invoice_date', e.invoice_date)}
          ${!railway || e.seller ? lockedKV('销售方', 'seller', e.seller) : ''}
          ${railway ? '' : lockedKV('价税合计', 'total', e.total, true, true)}
          ${lockedKV('购买方', 'buyer_name', e.buyer_name)}
          ${railway ? lockedKV('购买方税号', 'buyer_tax_id', e.buyer_tax_id, true) + `<span class="k">电子客票号</span><span class="railway-number">${esc(RailwayUI.facts(e).ticket_number || '未识别')}</span>` : ''}
          ${!railway ? `<span class="k">报账人</span>
          <span class="profile-picker-row compact">
            <select class="detail-profile-select" id="deProfile"${reimbLocked ? ' disabled' : ''}>${profileOptionsHtml(e.profile_id)}</select>
            ${reimbLocked ? '' : '<button type="button" class="btn small ghost profile-create-btn" data-create-profile data-profile-target="#deProfile">新建</button>'}
          </span>` : ''}
        </div>
        <div data-check-block>${checkLinesHtml(e)}</div>
      </div>

      <div class="detail-section">
        <h3>${railway ? '报账信息' : '需要手动确认'}<span class="h3-line"></span></h3>
        ${railway ? `<div class="kv compact railway-owner">          <span class="k">报账人</span>
          <span class="profile-picker-row compact">
            <select class="detail-profile-select" id="deProfile"${reimbLocked ? ' disabled' : ''}>${profileOptionsHtml(e.profile_id)}</select>
            ${reimbLocked ? '' : '<button type="button" class="btn small ghost profile-create-btn" data-create-profile data-profile-target="#deProfile">新建</button>'}
          </span></div>` : ''}
        <div class="form-grid compact">
          ${editRow('实付金额', 'paid_amount', f.paid_amount)}
          ${editRow(railway ? '报销用途' : '实际物资名称', 'actual_item_name', f.actual_item_name)}
        </div>
        ${editRow('条目备注', 'notes', f.notes, true)}
        <div data-detail-completeness>${compLine}</div>
      </div>
    </div>

    <div class="detail-section">
      <h3>报账材料<span class="h3-line"></span></h3>
      ${reimbLocked ? '' : `<div class="material-drop" id="materialDrop">
        ${uiIcon('upload', 14)}
        <b>拖拽或粘贴材料到此</b>
        <span>粘贴图片直接作为付款截图</span>
      </div>`}
      <div class="att-groups">${attachSection}</div>
    </div>

    <details class="detail-section minor-section">
      <summary>物品明细</summary>
      <table class="items-table${reimbLocked ? ' is-reimb-locked' : ''}">
        <thead><tr><th>名称</th><th>单位</th><th style="text-align:right">数量</th><th style="text-align:right">单价</th><th style="text-align:right">金额</th><th style="width:32px"></th></tr></thead>
        <tbody>${itemsRows}</tbody>
      </table>
      ${reimbLocked ? '' : '<div class="items-add-row"><button class="btn small" id="deAddItem">＋ 添加明细行</button></div>'}
    </details>

    ${(e.ocr_recognized || (!railway && State.ocrStatus?.available)) ? `<details class="detail-section minor-section${e.ocr_pending ? ' ocr-has-pending' : ''}" id="deOcrSection">
      <summary>阿里云识别${e.ocr_pending ? ' <span class="badge warning">待确认</span>' : ''}</summary>
      <div class="ocr-detail-body" id="deOcrBody"><div class="hint">正在读取识别结果…</div></div>
    </details>` : ''}

    ${paymentAiSectionHtml(e)}
    <details class="detail-section minor-section">
      <summary>修改记录</summary>
      <div class="history-list">${history}</div>
    </details>`;

  function lockedKV(label, field, val, mono, money) {
    const display = money ? fmtMoney(val) : esc(val || '\u2014');
    return `<span class="k field-locked-label">${label}<span class="lock-icon">${wrapSvg(I.lock, 11)}</span></span>
      <span data-locked="${field}" class="${mono ? 'v-mono' : ''}${reimbLocked ? ' is-reimb-locked' : ''}">
        <span class="locked-val"${reimbLocked ? '' : ' title="点击修改"'}>${display}</span>
        ${reimbLocked ? '' : `<input class="locked-input${mono ? ' v-mono' : ''}" value="${esc(val || '')}"/>`}
      </span>`;
  }

  function editRow(label, field, fv, full) {
    const modified = field !== 'notes' && fv && fv.modified;
    const val = fv ? fv.current : '';
    if (field === 'notes') {
      return `<div class="form-row"${full ? ' style="grid-column:1/-1"' : ''}>
        <label>${label}${modified ? '<span class="field-modified-mark">' + iconPencil(11) + '已人工修改</span>' : ''}</label>
        <textarea data-edit="${field}" rows="3">${esc(val)}</textarea>
      </div>`;
    }
    return `<div class="form-row"${full ? ' style="grid-column:1/-1"' : ''}>
      <label>${label}${modified ? '<span class="field-modified-mark">' + iconPencil(11) + '已人工修改</span>' : ''}</label>
      <input data-edit="${field}" value="${esc(val)}"${reimbLocked ? ' disabled' : ''}/>
    </div>`;
  }

  const pendingDetailSaves = new Set();
  const trackDetailSave = (fn) => {
    const p = Promise.resolve().then(fn);
    pendingDetailSaves.add(p);
    const cleanup = () => pendingDetailSaves.delete(p);
    p.then(cleanup, cleanup);
    return p;
  };
  const flushDetailSaves = async () => {
    const activeEl = document.activeElement;
    if (activeEl instanceof HTMLElement && body.contains(activeEl)
        && activeEl.matches('[data-edit], .locked-input, .cell-input')) {
      activeEl.blur();
    }
    while (pendingDetailSaves.size) {
      const results = await Promise.all([...pendingDetailSaves]);
      if (results.some((ok) => ok === false)) return false;
    }
    return State.activeDetailEntryId === entryId;
  };

  if (!reimbLocked) {
    setupMaterialDrop(body.querySelector('#materialDrop'), entryId, async () => {
      toast('材料已添加', 'ok');
      await reopenEntryDetail(mm, entryId, { affectsStatus: true });
    });
  }
  HubUI.bindDetailBanner(body, e, async () => {
    await reopenEntryDetail(mm, entryId, { affectsStatus: true });
  }, { beforeAction: flushDetailSaves });

  // ---- 报账人
  const profileSel = body.querySelector('#deProfile');
  if (profileSel && !reimbLocked) {
    profileSel.onchange = (ev) => trackDetailSave(async () => {
      try {
        await Api.updateEntryProfile(entryId, ev.target.value, State.currentProfileId);
        toast('报账人已更新', 'ok');
        await reopenEntryDetail(mm, entryId, { relist: true });
        return true;
      } catch (err) { toast(err.message, 'err'); return false; }
    });
  }

  // ---- editable fields (paid_amount, actual_item_name, notes)
  body.querySelectorAll('[data-edit]').forEach((inp) => {
    if (reimbLocked && inp.dataset.edit !== 'notes') return;
    inp.onchange = () => trackDetailSave(async () => {
      try {
        const field = inp.dataset.edit;
        await Api.updateField(entryId, field, inp.value, State.currentProfileId);
        toast('已保存', 'ok');
        await syncEntryAfterChange(entryId, {
          searchable: field === 'actual_item_name' || field === 'notes',
          notes: field === 'notes',
          affectsStatus: field === 'paid_amount',
        });
        return true;
      } catch (err) { toast(err.message, 'err'); return false; }
    });
  });

  // ---- locked fields: click-to-edit inline
  if (!reimbLocked) {
    body.querySelectorAll('[data-locked]').forEach((wrap) => {
      const field = wrap.dataset.locked;
      const valSpan = wrap.querySelector('.locked-val');
      const inp = wrap.querySelector('.locked-input');
      if (!valSpan || !inp) return;
      valSpan.onclick = () => {
        wrap.classList.add('locked-editing');
        inp.focus();
        inp.select();
      };
      const commit = () => trackDetailSave(async () => {
        wrap.classList.remove('locked-editing');
        const nv = inp.value.trim();
        const ov = e[field] || '';
        if (nv === ov) return true;
        try {
          await Api.correctLocked(entryId, field, nv, State.currentProfileId);
          toast('已修改并记下', 'ok');
          await reopenEntryDetail(mm, entryId, { relist: true });
          return true;
        } catch (err) { toast(err.message, 'err'); return false; }
      });
      inp.onblur = commit;
      inp.onkeydown = (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); inp.blur(); }
        if (ev.key === 'Escape' && wrap.classList.contains('locked-editing')) {
          ev.preventDefault(); ev.stopPropagation();
          inp.value = e[field] || '';
          wrap.classList.remove('locked-editing');
        }
      };
    });

    // ---- items: click-to-edit inline cells
    body.querySelectorAll('.items-table td .cell-val').forEach((valSpan) => {
      valSpan.onclick = () => {
        const td = valSpan.parentElement;
        td.classList.add('editing');
        const inp = td.querySelector('.cell-input');
        inp.focus();
        inp.select();
      };
    });
    body.querySelectorAll('.items-table .cell-input').forEach((inp) => {
      const td = inp.parentElement;
      const tr = td.closest('tr');
      const itemId = parseInt(tr.dataset.itemId, 10);
      const field = inp.dataset.itemField;
      let origVal = inp.value;
      const commit = () => trackDetailSave(async () => {
        td.classList.remove('editing');
        const nv = inp.value.trim();
        if (nv === origVal) return true;
        try {
          await Api.updateItem(itemId, { [field]: nv });
          origVal = nv;
          td.querySelector('.cell-val').textContent = nv || '\u2014';
          toast('已保存', 'ok');
          await syncEntryAfterChange(entryId, { searchable: true });
          return true;
        } catch (err) { toast(err.message, 'err'); return false; }
      });
      inp.onblur = commit;
      inp.onkeydown = (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); inp.blur(); }
        if (ev.key === 'Escape' && td.classList.contains('editing')) {
          ev.preventDefault(); ev.stopPropagation();
          inp.value = origVal;
          td.classList.remove('editing');
        }
        if (ev.key === 'Tab') {
          ev.preventDefault();
          inp.blur();
          // move to next/prev editable cell
          const allInputs = [...body.querySelectorAll('.items-table .cell-input')];
          const idx = allInputs.indexOf(inp);
          const next = allInputs[ev.shiftKey ? idx - 1 : idx + 1];
          if (next) {
            const nextTd = next.parentElement;
            nextTd.classList.add('editing');
            next.focus();
            next.select();
          }
        }
      };
    });

    // ---- items: delete row
    body.querySelectorAll('[data-del-item]').forEach((btn) => {
      btn.onclick = async () => {
        try {
          await Api.deleteItem(parseInt(btn.dataset.delItem, 10));
          const row = btn.closest('tr');
          const tbody = row?.parentElement;
          row?.remove();
          if (tbody && !tbody.querySelector('tr[data-item-id]')) {
            tbody.innerHTML = '<tr><td colspan="6" style="color:var(--ink-soft)">无明细</td></tr>';
          }
          await syncEntryAfterChange(entryId, { searchable: true });
          toast('已删除', 'ok');
        } catch (err) { toast(err.message, 'err'); }
      };
    });

    // ---- items: add row
    const addItemBtn = body.querySelector('#deAddItem');
    if (addItemBtn) {
      addItemBtn.onclick = async () => {
        try {
          await Api.addItem(entryId, { name: '', actual_name: '', unit: '', quantity: '', unit_price: '', total: '' });
          toast('已添加', 'ok');
          await reopenEntryDetail(mm, entryId, { searchable: true });
        } catch (err) { toast(err.message, 'err'); }
      };
    }
  }

  // ---- 报账材料：按类别添加（预选类型）
  body.querySelectorAll('[data-add-att-type]').forEach((btn) => {
    btn.onclick = () => addAttachmentFlow(entryId, mm, btn.dataset.addAttType);
  });
  body.querySelectorAll('[data-add-att-role]').forEach((btn) => {
    btn.onclick = () => {
      const role = (e.material_roles || []).find((item) => item.id === btn.dataset.addAttRole);
      if (role) AdapterUI.attachRole(e, role, () => reopenEntryDetail(mm, entryId, { affectsStatus: true }));
    };
  });
  body.querySelectorAll('[data-att-role]').forEach((sel) => {
    sel.onchange = async () => {
      if (!sel.value) return;
      try {
        const selected = atts.find(a => a.id === sel.dataset.attRole);
        const jobId = sel.value === 'payment_screenshot' && selected ? await PaymentAiUI.prepare([selected.abs_path]) : null;
        await Api.reclassifyAttachment(sel.dataset.attRole, sel.value, jobId);
        toast('材料角色已更新', 'ok');
        await reopenEntryDetail(mm, entryId, { affectsStatus: true });
      } catch (err) { toast(err.message, 'err'); }
    };
  });
  body.querySelectorAll('[data-online-verification]').forEach((btn) => {
    btn.onclick = () => {
      mm.close();
      onlineVerificationFlow(entryId);
    };
  });
  body.querySelectorAll('[data-open-att]').forEach((b) => {
    b.onclick = async () => {
      try { await Api.openAttachment(b.dataset.openAtt); }
      catch (err) { toast(err.message, 'err'); }
    };
  });
  body.querySelectorAll('[data-reveal-att]').forEach((b) => {
    b.onclick = async () => {
      try { await Api.revealAttachment(b.dataset.revealAtt); }
      catch (err) { toast(err.message, 'err'); }
    };
  });
  body.querySelectorAll('[data-replace-att]').forEach((b) => {
    b.onclick = async () => {
      const att = atts.find((a) => a.id === b.dataset.replaceAtt);
      if (!att) return;
      try {
        const type = att.type;
        const res = await Api.pickFiles(false);
        const path = (res.paths || [])[0];
        if (!path) return;
        const jobId = type === 'payment_screenshot' ? await PaymentAiUI.prepare([path]) : null;
        const result = await Api.updateAttachment(att.id, { src_path: path, type, payment_ai_job_id: jobId });
        toast(result.cleanup_warning || '材料已替换', result.cleanup_warning ? 'err' : 'ok');
        await reopenEntryDetail(mm, entryId, { affectsStatus: true });
      } catch (err) { toast(err.message, 'err'); }
    };
  });
  body.querySelectorAll('[data-att-type]').forEach((sel) => {
    sel.onchange = async () => {
      try {
        const selected = atts.find(a => a.id === sel.dataset.attType);
        const jobId = sel.value === 'payment_screenshot' && selected ? await PaymentAiUI.prepare([selected.abs_path]) : null;
        const result = await Api.updateAttachment(sel.dataset.attType, { type: sel.value, payment_ai_job_id: jobId });
        const reset = result.paid_amount_reset;
        toast(
          reset?.reset ? `材料类型已更新，实付已恢复为 ${fmtMoney(reset.value)}` : '材料类型已更新',
          'ok',
        );
        await reopenEntryDetail(mm, entryId, { affectsStatus: true });
      } catch (err) { toast(err.message, 'err'); }
    };
  });
  body.querySelectorAll('[data-att-note]').forEach((inp) => {
    inp.onchange = async () => {
      try { await Api.updateAttachment(inp.dataset.attNote, { note: inp.value }); toast('材料备注已保存', 'ok'); }
      catch (err) { toast(err.message, 'err'); }
    };
  });
  body.querySelectorAll('[data-del-att]').forEach((b) => {
    b.onclick = async () => {
      try {
        const result = await Api.deleteAttachment(b.dataset.delAtt);
        await reopenEntryDetail(mm, entryId, { affectsStatus: true });
        const reset = result.paid_amount_reset;
        const message = reset?.reset
          ? `已删除最后一张付款截图，实付已恢复为 ${fmtMoney(reset.value)}`
          : '已删除';
        toast(
          result.cleanup_warning ? `${message}；${result.cleanup_warning}` : message,
          result.cleanup_warning ? 'err' : 'ok',
        );
      }
      catch (err) { toast(err.message, 'err'); }
    };
  });

  let mm;
  const stepDetail = (delta, fromButton = false) => {
    const ids = detailEntryIds();
    const pos = ids.indexOf(entryId);
    if (pos < 0) return false;
    const targetId = ids[pos + delta];
    if (!targetId) return false;
    const activeEl = document.activeElement;
    if (activeEl instanceof HTMLElement && mm?.mask?.contains(activeEl)
        && activeEl.matches('[data-edit], .locked-input, .cell-input')) {
      activeEl.blur();
    }
    const focusNav = fromButton ? (delta < 0 ? 'prev' : 'next') : '';
    openEntryDetail(targetId, null, { replaceModal: mm, focusNav });
    return true;
  };
  const navControl = buildDetailNav(entryId, stepDetail);
  const hubAction = typeof HubUI !== 'undefined' && typeof HubUI.detailHeaderAction === 'function'
    ? HubUI.detailHeaderAction(e, async () => { await reopenEntryDetail(mm, entryId, { relist: true }); })
    : null;
  const prevMask = navOptions.replaceModal?.mask || null;
  mm = modal({
    title: railway ? `铁路电子客票${RailwayUI.facts(e).business_type === 'refund' ? ' · 退票费' : ''}` : e.seller || (e.invoice_no ? '发票 ' + e.invoice_no : '报账条目'),
    headerActions: [navControl, hubAction].filter(Boolean),
    replace: prevMask,
    wide: true, body,
    onClose: () => {
      if (State.activeDetailModal === mm) {
        State.activeDetailEntryId = null;
        State.activeDetailModal = null;
        restoreEntryDetailFocus(entryId);
      }
    },
    footer: [
      ...(reimbLocked ? [] : [mkBtn('删除条目', 'danger', async () => {
        if (!confirm('确认删除该条目及其材料？此操作不可撤销。')) return;
        try {
          const result = await Api.deleteEntry(entryId);
          State.selected.delete(entryId);
          if (State.lastSelectedId === entryId) State.lastSelectedId = null;
          mm.close();
          await refreshEntries();
          toast(result.cleanup_warning || '已删除', result.cleanup_warning ? 'err' : 'ok');
        }
        catch (err) { toast(err.message, 'err'); }
      })]),
      mkBtn('关闭', 'ghost', () => mm.close()),
    ],
  });
  State.activeDetailEntryId = entryId;
  State.activeDetailModal = mm;
  if (navOptions.replaceModal) {
    const targetCard = entryCardNodes.get(entryId);
    if (targetCard) {
      mm.mask._opener = targetCard;
      syncEntryCardFocus(targetCard);
      targetCard.scrollIntoView?.({ block: 'nearest' });
    }
    navOptions.replaceModal.close();
  }
  if (navOptions.focusNav && navControl) {
    const preferred = navControl.querySelector(`[data-detail-nav="${navOptions.focusNav}"]:not(:disabled)`)
      || navControl.querySelector('[data-detail-nav]:not(:disabled)');
    preferred?.focus({ preventScroll: true });
  }
  const canStepDetail = () => {
    const modalRoot = $('#modalRoot');
    if (modalRoot && modalRoot.lastChild !== mm.mask) return false;
    const selectMenu = document.getElementById('selectMenu');
    if (selectMenu && !selectMenu.hidden) return false;
    return !document.querySelector?.('.entry-context-menu');
  };
  mm.mask.addEventListener('keydown', (ev) => {
    if (ev.defaultPrevented || ev.isComposing || ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey) return;
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    if (!canStepDetail()) return;
    const target = ev.target;
    if (target?.isContentEditable || target?.matches?.('input, textarea, select')
        || target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    ev.preventDefault();
    stepDetail(ev.key === 'ArrowLeft' ? -1 : 1, false);
  });
  const blockSideNav = (ev) => {
    if (ev.button === 3 || ev.button === 4) ev.preventDefault();
  };
  mm.mask.addEventListener('mousedown', blockSideNav);
  mm.mask.addEventListener('auxclick', blockSideNav);
  mm.mask.addEventListener('mouseup', (ev) => {
    if (ev.button !== 3 && ev.button !== 4) return;
    if (ev.defaultPrevented) return;
    ev.preventDefault();
    if (!canStepDetail()) return;
    stepDetail(ev.button === 3 ? -1 : 1, false);
  });
  if (!reimbLocked) bindCheckLineActions(body, entryId, e.check_lines || []);
  AdapterUI.decorateEntry(body,e,() => reopenEntryDetail(mm,entryId,{affectsStatus:true}));
  if (reimbLocked) {
    body.querySelectorAll('.adapter-entry button').forEach((btn) => {
      btn.disabled = true;
      btn.title = '所属批次已报销封口，不可修改';
    });
  }

  // ---- 阿里云识别结果（有差异时默认展开）：必须在 modal 创建后再加载，
  // loadOcrDetail 的回调会引用 mm，提前调用会触发 TDZ 错误。
  const ocrSection = body.querySelector('#deOcrSection');
  if (ocrSection) {
    if (e.ocr_pending) ocrSection.open = true;
    loadOcrDetail(body.querySelector('#deOcrBody'), mm, entryId, e.items || [], { readonly: reimbLocked });
  }
  const payAiBody = body.querySelector('#dePayAiBody');
  if (payAiBody) loadPaymentAiDetail(payAiBody, mm, entryId, { readonly: reimbLocked });
}

// ---- 付款截图识别：逐张结果、识别合计与实付比对；有提醒时默认展开
function paymentAiSectionHtml(e) {
  const payments = (e.attachments || []).filter((a) => a.type === 'payment_screenshot');
  if (!payments.length || !(State.paymentAiAvailable || payments.some((a) => a.recognition_status))) return '';
  const flagged = (e.check_lines || []).some((line) => line.category === 'payment' && !line.reviewed);
  return `<details class="detail-section minor-section" id="dePayAiSection"${flagged ? ' open' : ''}>
      <summary>付款截图识别${flagged ? ' <span class="badge warning">需核对</span>' : ''}</summary>
      <div class="ocr-detail-body" id="dePayAiBody"><div class="hint">正在读取识别结果…</div></div>
    </details>`;
}

function paymentAttachmentBadge(a) {
  if (!a.recognition_status) return '';
  const warn = a.recognition_status !== 'recognized';
  const text = a.recognized_value ? fmtMoney(a.recognized_value) : PAY_AI_STATUS[a.recognition_status] || '';
  const tip = `付款截图 AI 识别：${PAY_AI_STATUS[a.recognition_status] || a.recognition_status}${a.recognized_value ? ` ${fmtMoney(a.recognized_value)}` : ''}`;
  return `<span class="attachment-ai-amount${warn ? ' warn' : ''}" data-tooltip="${esc(tip)}">${text}${warn && a.recognized_value ? ' · 需核对' : ''}</span>`;
}

// 查验单正文里的次数写在文件名下面：第 2 次或以后、读不出次数、号码与条目不同都用提醒色。
function inspectionAttachmentHint(a, entryInvoiceNo) {
  const info = a.inspection;
  if (!info) return '';
  const mismatch = !!(info.invoice_no && entryInvoiceNo && info.invoice_no !== entryInvoiceNo);
  const parts = [inspectionCountText(info)];
  if (!info.count) parts.push('请打开核对是否为第 1 次查验');
  if (mismatch) parts.push(`正文发票号码 ${info.invoice_no} 与条目不一致`);
  const warn = mismatch || !info.count || info.count > 1;
  return `<small class="attachment-ai-hint attachment-inspection-hint${warn ? ' warn' : ''}">${esc(parts.join(' · '))}</small>`;
}

const PAY_AI_STATUS = {
  recognized: '已识别', review: '需核对', unrecognized: '未识别到金额', error: '识别失败', pending: '未识别',
};

async function loadPaymentAiDetail(container, mm, entryId, { readonly = false } = {}) {
  let view;
  try { view = await Api.paymentAiResult(entryId); } catch (e) {
    container.innerHTML = `<div class="hint warn">${esc(e.message)}</div>`;
    return;
  }
  const items = view.items || [];
  const rows = items.map((item, index) => `<tr>
      <td class="num">${index + 1}</td>
      <td class="pay-ai-name" data-tooltip-overflow="${esc(item.name)}">${esc(item.name)}</td>
      <td class="num">${item.amount ? fmtMoney(item.amount) : '—'}</td>
      <td><span class="pay-ai-status ${esc(item.status)}">${PAY_AI_STATUS[item.status] || esc(item.status)}</span></td>
      <td>${esc(item.message || '')}</td>
    </tr>`).join('');
  const target = view.compare_to === 'paid' ? '实付' : '发票金额';
  const compare = view.recognized_total != null ? `<div class="pay-ai-compare">
      <span>识别合计 <b>${fmtMoney(view.recognized_total)}</b></span>
      <span>实付 <b>${view.paid ? fmtMoney(view.paid) : '未填'}</b></span>
      <span>发票金额 <b>${view.invoice_total ? fmtMoney(view.invoice_total) : '—'}</b></span>
      ${view.mismatch ? `<span class="mismatch">识别合计与${target}不一致</span>` : '<span>与' + target + '一致</span>'}
    </div>` : '';
  const unsettled = items.some((item) => ['pending', 'error', 'unrecognized'].includes(item.status));
  const canAdopt = !readonly && view.settled && !sameMoney(view.paid || '', view.recognized_total || '');
  const canRun = !readonly && view.available && unsettled;
  container.innerHTML = `
    ${items.length > 1 ? '<div class="hint">多张付款截图按金额累加后与实付比对。</div>' : ''}
    <table class="ocr-diff-table pay-ai-table">
      <thead><tr><th class="num">#</th><th>截图</th><th class="num">识别金额</th><th>状态</th><th>说明</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${compare}
    ${canAdopt || canRun ? `<div class="ocr-detail-actions">
      ${canAdopt ? '<button class="btn small" id="dePayAiAdopt">用识别合计作实付</button>' : ''}
      ${canRun ? '<button class="btn small ghost" id="dePayAiRun">识别付款截图</button>' : ''}
    </div>` : ''}`;
  container.querySelector('#dePayAiAdopt')?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    btn.disabled = true;
    try {
      await Api.applyPaymentAiTotal(entryId);
      toast(`实付已改为 ${fmtMoney(view.recognized_total)}，已记入修改记录`, 'ok');
      await reopenEntryDetail(mm, entryId, { relist: true });
    } catch (e) { toast(e.message, 'err'); btn.disabled = false; }
  });
  container.querySelector('#dePayAiRun')?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    btn.disabled = true;
    try {
      const job = await PaymentAiUI.run({ entryIds: [entryId] });
      const row = job.entries?.[0];
      toast(row?.applied ? `已识别，实付填为 ${fmtMoney(row.applied)}` : row?.notes?.length ? '已识别，有需要核对的地方' : '已识别', row?.notes?.length ? '' : 'ok');
      await reopenEntryDetail(mm, entryId, { relist: true });
    } catch (e) { toast(e.message, 'err'); btn.disabled = false; }
  });
}

const ATTACHMENT_TYPE_OPTS = [
  ['payment_screenshot', '付款截图'],
  ['physical_image', '实物图'],
  ['invoice_pdf', '发票 PDF'],
  ['invoice_xml', '发票 XML'],
  ['inspection_pdf', '查验单 PDF'],
  ['other', '其他'],
];

function classifyAttachmentByName(name) {
  const n = String(name || '').toLowerCase();
  if (n.endsWith('.tidoc-preset')) return 'adapter_package';
  if (n.endsWith('.tidoc')) return 'bindle_package';
  if (n.endsWith('.xml')) return 'invoice_xml';
  if (/\.(jpg|jpeg|png|webp|bmp|gif)$/i.test(n)) return 'payment_screenshot';
  if (n.endsWith('.pdf') && (name.includes('查验') || name.includes('验真'))) return 'inspection_pdf';
  if (n.endsWith('.pdf')) return 'invoice_pdf';
  return 'other';
}

function dragFilePath(file) {
  return file.path || file.webkitRelativePath || '';
}

function isInvoiceImportInfo(info) {
  return info && (info.type === 'invoice_pdf' || info.type === 'invoice_xml');
}

function isBindlePackageInfo(info) {
  return info && info.type === 'bindle_package';
}

function isLooseMaterialInfo(info) {
  return info && ['payment_screenshot', 'physical_image', 'inspection_pdf', 'other'].includes(info.type);
}

async function materialInfosForPaths(paths, progress = null) {
  const infos = await Api.classifyMaterialFiles(paths || []);
  return PaymentAiUI.enrich((infos || []).map((info) => ({
    ...info,
    type: String(info.path || info.name || '').toLowerCase().endsWith('.tidoc-preset') ? 'adapter_package' : info.type || classifyAttachmentByName(info.path || info.name),
  })), progress);
}

async function openInboundBindle(infos, cleanupPaths, progress = null) {
  const adapters = (infos || []).filter(info => info.type === 'adapter_package');
  if (adapters.length) {
    if (adapters.length !== 1 || infos.length !== 1) throw new Error('请单独拖入一个报账方案包。');
    try { await AdapterUI.importPackage(adapters[0].path); } finally { await cleanupDroppedPaths(cleanupPaths || []); }
    return true;
  }
  const packages = (infos || []).filter(isBindlePackageInfo);
  if (!packages.length) return false;
  if (packages.length !== infos.length) {
    throw new Error('请将绑定包与发票、材料分开导入。多个 .tidoc 文件可以一起导入。');
  }
  if (!State.currentProfileId) throw new Error('请先创建报账人，再导入绑定包。');
  const activeBatch = window.ActiveBindleBatch;
  if (activeBatch && $('#modalRoot')?.lastChild === activeBatch.mask) {
    if (activeBatch.isBusy()) {
      throw new Error('正在导入绑定包，请等待当前操作结束后再添加。');
    }
    activeBatch.addPaths(packages.map(info => info.path), cleanupPaths || []);
    return true;
  }
  if (packages.length > 1) {
    openBindleBatch(packages.map(info => info.path), {
      cleanupPaths: cleanupPaths || [],
    });
    return true;
  }
  progress?.update('正在检查绑定包完整性…');
  const info = packages[0];
  const insp = await Api.inspectBindle(info.path, State.scheme?.id);
  await openBindleImportPreview(info.path, insp, {
    onClose: () => cleanupDroppedPaths(cleanupPaths || [info.path]),
  });
  return true;
}

async function addDroppedMaterialFiles(entryId, files, progress = null) {
  if (!files.length) return false;
  progress?.update('正在读取拖入材料…');
  const paths = await droppedFilesToPaths(files, { dropped: true });
  let cleanupDeferred = false, added = false;
  try {
    progress?.update(State.paymentAiEnabled ? '正在识别文件类型和付款金额…' : '正在识别文件类型…');
    const infos = await materialInfosForPaths(paths, progress);
    if (await openInboundBindle(infos, paths, progress)) {
      cleanupDeferred = true;
      return false;
    }
    progress?.update('正在校验并添加到当前条目…');
    const result = await addMaterialInfosToEntry(entryId, infos);
    // 全部在确认框里取消时没有新增材料，调用方不应再提示“已添加”。
    added = result.added_paths ? result.added_paths.length > 0 : true;
  } finally {
    if (!cleanupDeferred) await cleanupDroppedPaths(paths);
  }
  return added;
}

async function addMaterialInfosToEntry(entryId, infos) {
  await validateDroppedMaterialsForEntry(entryId, infos);
  const paymentInfos = [];
  const addedPaths = [];
  for (const info of infos) {
    const options = info.type === 'payment_screenshot'
      ? {
          apply_payment_ai: false,
          payment_ai_job_id: info.payment_ai_job_id,
        }
      : {};
    if(info.role_id)options.role_id=info.role_id;
    const att = await addAttachmentWithInspectionConfirmation(entryId, info.path, info.type, '', options);
    if (!att) continue;
    addedPaths.push(info.path);
    if (info.type === 'payment_screenshot') {
      paymentInfos.push({
        ...info,
        paid_amount: info.paid_amount || att.payment_ai?.paid_amount || '',
      });
    }
  }
  const message = await settlePaymentAmountAfterAdd(entryId, paymentInfos);
  return { message: message || (addedPaths.length ? '' : '未添加材料，已有查验单保持不变。'), added_paths: addedPaths };
}

async function validateDroppedMaterialsForEntry(entryId, infos) {
  const entry = await Api.getEntry(entryId);
  if (isEntryReimbursed(entry)) {
    throw new Error('该条目所属批次已报销封口，如需补充材料请先撤回已报销');
  }
  const wrongInvoices = [];
  const unconfirmedInvoices = [];
  for (const info of infos) {
    const path = info.path;
    const type = info.type || classifyAttachmentByName(path);
    if (type !== 'invoice_pdf' && type !== 'invoice_xml') continue;
    try {
      const result = type === 'invoice_xml'
        ? await Api.parseFiles(path, null)
        : await Api.parseFiles(null, path);
      const invoiceNo = result.parsed?.invoice_no || '';
      if (entry.invoice_no && invoiceNo && invoiceNo !== entry.invoice_no) {
        wrongInvoices.push(baseName(path));
      } else if (entry.invoice_no && !invoiceNo) {
        unconfirmedInvoices.push(baseName(path));
      }
    } catch (_) {
      if (entry.invoice_no || entry.has_invoice) unconfirmedInvoices.push(baseName(path));
    }
  }
  if (wrongInvoices.length) {
    throw new Error(`这张发票不属于当前条目：${wrongInvoices.join('、')}。发票 PDF/XML 请拖到主界面批量导入。`);
  }
  if (unconfirmedInvoices.length) {
    throw new Error(`无法确认发票是否属于当前条目：${unconfirmedInvoices.join('、')}。请用“替换”或从主界面导入。`);
  }
}

async function autoBindMaterialInfos(infos, extraEntries = [], options = {}) {
  const candidates = (extraEntries || []).map((entry) => entry.entry_id || entry.id || entry).filter(Boolean);
  const planned = await Api.suggestMaterialBindings(infos, candidates);
  const auto = [];
  const manual = [];

  for (const info of planned) {
    if (info.suggested_entry_id) auto.push({ info, entryId: info.suggested_entry_id });
    else manual.push(info);
  }

  const grouped = new Map();
  for (const item of auto) {
    if (!grouped.has(item.entryId)) grouped.set(item.entryId, []);
    grouped.get(item.entryId).push(item.info);
  }
  const added = [];
  for (const [entryId, group] of grouped) {
    const result = await addMaterialInfosToEntry(entryId, group);
    added.push(...group.filter((info) => !result?.added_paths || result.added_paths.includes(info.path)));
  }
  if (manual.length) openAttachDroppedFiles(manual.map((info) => info.path), {
    infos: manual,
    cleanupPaths: options.cleanupPaths,
  });
  return { auto: added, manual, skipped: auto.length - added.length };
}

async function handleLooseMaterialInfos(infos, cleanupPaths) {
  if (!infos.length) return false;
  // 独立拖入或粘贴的材料应按全库匹配，含已归档条目。只有与一批发票同时导入的
  // 材料才由 openBatchImportPreview 显式限定到本次新建条目。
  const bind = await autoBindMaterialInfos(infos, [], { cleanupPaths });
  const manualPaths = new Set(bind.manual.map((info) => info.path));
  await cleanupDroppedPaths((cleanupPaths || infos.map((info) => info.path)).filter((p) => !manualPaths.has(p)));
  if (bind.auto.length) {
    await refreshEntries();
    toast(`已自动绑定 ${bind.auto.length} 份材料`, 'ok');
  } else if (bind.skipped) {
    toast('未添加材料，已有查验单保持不变。', 'ok');
  }
  return true;
}

function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    // 微信等应用的缓存文件受系统保护，WebKit 读不到时只会报英文的 "The I/O read operation failed."。
    reader.onerror = () => reject(new Error(
      `无法读取「${file.name || '拖入的文件'}」：文件可能在受系统保护的位置（如微信的缓存），请先另存到桌面或「下载」文件夹再拖入。`));
    reader.readAsDataURL(file);
  });
}

// 拖入时原生层已经知道文件的真实位置，后端直接从磁盘复制到中转区，不把文件内容读进页面再回传。
// 粘贴的文件没有磁盘位置，只能读取内容；拿不到原生路径时（返回 null）也退回读取内容。
async function nativeDroppedPaths(list) {
  const result = await Api.takeDroppedPaths(list.map((file) => ({ name: file.name, size: file.size })));
  return result?.paths?.length === list.length ? result.paths : null;
}

// 截图粘贴有时没有文件名，或名字不带扩展名；按图片类型补上，后面按扩展名识别图片时才认得出来。
const IMAGE_MIME_EXTENSIONS = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/bmp': '.bmp', 'image/gif': '.gif' };
function droppedFileName(file) {
  const name = file.name || 'dropped-file';
  const extension = IMAGE_MIME_EXTENSIONS[String(file.type || '').toLowerCase()];
  return extension && !/\.[A-Za-z0-9]{1,5}$/.test(name) ? name + extension : name;
}

async function droppedFilesToPaths(files, { dropped = false } = {}) {
  const list = [...(files || [])];
  if (!list.length) return [];
  const directPaths = list.map(dragFilePath).filter(Boolean);
  if (directPaths.length === list.length) return directPaths;
  if (dropped) {
    const nativePaths = await nativeDroppedPaths(list);
    if (nativePaths) return nativePaths;
  }
  const payload = [];
  for (const file of list) {
    payload.push({ name: droppedFileName(file), data_url: await readFileAsDataURL(file) });
  }
  const saved = await Api.saveDroppedFiles(payload);
  return saved.paths || [];
}

async function cleanupDroppedPaths(paths) {
  if (!paths || !paths.length) return;
  try { await Api.cleanupDroppedFiles(paths); }
  catch (_) { /* 清理失败不影响用户当前操作 */ }
}

function setupMaterialDrop(zone, entryId, onDone) {
  if (!zone) return;
  zone.ondragover = (ev) => {
    ev.preventDefault();
    zone.classList.add('dragging');
  };
  zone.ondragleave = () => zone.classList.remove('dragging');
  zone.ondrop = async (ev) => {
    ev.preventDefault();
    zone.classList.remove('dragging');
    const files = [...(ev.dataTransfer?.files || [])];
    const progress = taskProgress('正在读取拖入材料…');
    try {
      const added = await addDroppedMaterialFiles(entryId, files, progress);
      progress.close();
      if (added) await onDone();
    } catch (err) { toast(err.message, 'err'); }
    finally { progress.close(); }
  };
}

function setupGlobalDrop() {
  let hideTimer = null;
  const hasFiles = (dt) => dt && Array.from(dt.types || []).includes('Files');
  const keepOverlayVisible = (ev) => {
    showDragOverlay();
    updateDragHint(ev.target instanceof Element && !!ev.target.closest('.entry-card'), dragItemsAreImages(ev.dataTransfer));
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hideDragOverlay, 220);
  };
  document.addEventListener('dragenter', (ev) => {
    if (!hasFiles(ev.dataTransfer)) return;
    keepOverlayVisible(ev);
  });
  document.addEventListener('dragleave', (ev) => {
    if (ev.clientX <= 0 || ev.clientY <= 0 ||
        ev.clientX >= window.innerWidth || ev.clientY >= window.innerHeight) {
      clearTimeout(hideTimer);
      hideDragOverlay();
    }
  });
  document.addEventListener('dragover', (ev) => {
    if (!hasFiles(ev.dataTransfer)) return;
    ev.preventDefault();
    keepOverlayVisible(ev);
  });
  document.addEventListener('drop', async (ev) => {
    if (!ev.dataTransfer?.files?.length) return;
    ev.preventDefault();
    clearTimeout(hideTimer);
    hideDragOverlay();
    if (ev.target instanceof Element && ev.target.closest('.entry-card, .material-drop, .modal-mask')) return;
    const progress = taskProgress('正在读取拖入文件…');
    let paths = [];
    let cleanupDeferred = false;
    try {
      paths = await droppedFilesToPaths([...ev.dataTransfer.files], { dropped: true });
      // 空白处拖入的图片可能是商家给的取票二维码：先换成从税务平台取回的发票文件，其余照旧。
      const qr = await expandQrTicketImages(paths, progress);
      paths = qr.paths;
      if (!paths.length) { reportQrOutcome(qr); return; }
      progress.update('正在识别文件类型和材料信息…');
      const infos = await materialInfosForPaths(paths, progress);
      if (await openInboundBindle(infos, paths, progress)) {
        cleanupDeferred = true;
        reportQrOutcome(qr);
        return;
      }
      const activeBatch = window.ActiveBindleBatch;
      if (activeBatch && $('#modalRoot')?.lastChild === activeBatch.mask) {
        await cleanupDroppedPaths(paths);
        toast('批量导入窗口仅支持添加 .tidoc 绑定包', 'err');
        return;
      }
      const invoiceInfos = infos.filter(isInvoiceImportInfo);
      const materialInfos = infos.filter(isLooseMaterialInfo);
      if (invoiceInfos.length) {
        progress.update('正在扫描发票并整理导入分组…');
        const scan = await Api.scanFiles(invoiceInfos.map((info) => info.path));
        openBatchImportPreview(scan, qrSourceLabel(`${invoiceInfos.length} 个拖入文件`, qr, invoiceInfos.length), {
          pendingMaterialInfos: materialInfos,
          cleanupPaths: paths,
          qrReport: qr.report,
        });
        return;
      }
      if (materialInfos.length) {
        progress.update(State.paymentAiEnabled ? '正在识别金额并匹配对应条目…' : '正在准备手动绑定付款截图…');
        await handleLooseMaterialInfos(materialInfos, paths);
        reportQrOutcome(qr);
        return;
      }
      await cleanupDroppedPaths(paths);
      if (qr.report?.failed?.length) reportQrOutcome(qr);
      else toast('请拖入发票 PDF、XML 或方案要求的材料', 'err');
    } catch (e) {
      if (!cleanupDeferred) await cleanupDroppedPaths(paths);
      toast(e.message || '处理拖入文件失败', 'err');
    } finally {
      progress.close();
    }
  });
  document.addEventListener('dragend', () => {
    clearTimeout(hideTimer);
    hideDragOverlay();
  });
  window.addEventListener('blur', () => {
    clearTimeout(hideTimer);
    hideDragOverlay();
  });
}

function filesFromClipboard(ev) {
  const dt = ev.clipboardData;
  if (!dt) return [];
  const out = [...(dt.files || [])];
  const keyOf = file => JSON.stringify([file.name, file.size, file.type]);
  const listed = new Map();
  for (const file of out) listed.set(keyOf(file), (listed.get(keyOf(file)) || 0) + 1);
  for (const item of [...(dt.items || [])]) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (!file) continue;
    const key = keyOf(file);
    if (listed.get(key)) listed.set(key, listed.get(key) - 1);
    else out.push(file);
  }
  return out;
}

function setupClipboardUpload() {
  document.addEventListener('paste', async (ev) => {
    const files = filesFromClipboard(ev);
    if (!files.length) return;
    ev.preventDefault();
    const activeEntryId = State.activeDetailEntryId;
    const progress = taskProgress('正在读取剪切板材料…');
    let paths = [];
    let cleanupDeferred = false;
    let qr = null;
    try {
      paths = await droppedFilesToPaths(files);
      // 在条目详情里粘贴的图片是该条目的材料，不判断二维码；其他情况下先看是不是取票二维码。
      if (!activeEntryId) {
        qr = await expandQrTicketImages(paths, progress);
        paths = qr.paths;
        if (!paths.length) { reportQrOutcome(qr); return; }
      }
      progress.update('正在识别文件类型和材料信息…');
      const infos = await materialInfosForPaths(paths, progress);
      if (await openInboundBindle(infos, paths, progress)) {
        cleanupDeferred = true;
        reportQrOutcome(qr);
        return;
      }
      const activeBatch = window.ActiveBindleBatch;
      if (activeBatch && $('#modalRoot')?.lastChild === activeBatch.mask) {
        await cleanupDroppedPaths(paths);
        toast('批量导入窗口仅支持添加 .tidoc 绑定包', 'err');
        return;
      }
      if (activeEntryId) {
        const activeEntry = (State.entries || []).find((item) => item.id === activeEntryId);
        if (activeEntry && isEntryReimbursed(activeEntry)) {
          await cleanupDroppedPaths(paths);
          toast('该条目所属批次已报销封口，如需补充材料请先撤回已报销', 'err');
          return;
        }
        progress.update(State.paymentAiEnabled ? '正在添加材料并识别付款金额…' : '正在添加材料…');
        const result = await addMaterialInfosToEntry(activeEntryId, infos);
        await cleanupDroppedPaths(paths);
        const detailModal = State.activeDetailModal;
        if (detailModal?.mask?.isConnected && $('#modalRoot').lastChild === detailModal.mask) {
          progress.update('正在刷新材料状态和校验结果…');
          await reopenEntryDetail(detailModal, activeEntryId, { affectsStatus: true });
        } else {
          await refreshEntries();
        }
        toast(result.message || `已添加 ${result.added_paths?.length ?? infos.length} 份材料到当前条目`, 'ok');
        return;
      }
      const invoiceInfos = infos.filter(isInvoiceImportInfo);
      const materialInfos = infos.filter(isLooseMaterialInfo);
      if (invoiceInfos.length) {
        progress.update('正在扫描发票并整理导入分组…');
        const scan = await Api.scanFiles(invoiceInfos.map((info) => info.path));
        openBatchImportPreview(scan, qrSourceLabel(`剪切板 ${invoiceInfos.length} 个文件`, qr, invoiceInfos.length), {
          pendingMaterialInfos: materialInfos,
          cleanupPaths: paths,
          qrReport: qr?.report,
        });
      } else if (materialInfos.length) {
        progress.update(State.paymentAiEnabled ? '正在识别金额并匹配对应条目…' : '正在准备手动绑定付款截图…');
        await handleLooseMaterialInfos(materialInfos, paths);
        reportQrOutcome(qr);
      } else {
        await cleanupDroppedPaths(paths);
        if (qr?.report?.failed?.length) reportQrOutcome(qr);
        else toast('剪切板里没有可导入的发票或材料', 'err');
      }
    } catch (e) {
      if (!cleanupDeferred) await cleanupDroppedPaths(paths);
      toast(e.message || '读取剪切板失败', 'err');
    } finally {
      progress.close();
    }
  });
}

// 拖入文件时只留一条提示：空白区（虚线框）导入，悬停的条目卡片（高亮）绑定材料。
const DRAG_HINT_IMPORT = '松开导入：发票 PDF / XML 或 .tidoc 绑定包';

function showDragOverlay() {
  // 弹窗里没有「空白区导入」，页面级提示会误导；弹窗内的材料拖放区自带高亮。
  if ($('#modalRoot')?.lastChild) return;
  document.body.classList.add('dragging-files');
  if ($('.drag-overlay')) return;
  document.body.appendChild(el('div', 'drag-overlay', '<div class="drag-hint"></div>'));
  updateDragHint(false);
}

// 拖动过程中浏览器只告诉我们每一项的类型，不告诉文件名；类型拿不到时按默认提示。
function dragItemsAreImages(dt) {
  const files = Array.from(dt?.items || []).filter((item) => item.kind === 'file');
  return files.length > 0 && files.every((item) => String(item.type || '').startsWith('image/'));
}

// 拖入图片时浏览器只给类型，不给文件名；落点决定是导入还是加入当前条目。
function dragHintText(onCard, images = false) {
  if (onCard) return '松开添加材料到此条目';
  if (!images) return DRAG_HINT_IMPORT;
  return '松开导入：取票二维码图片，或添加为材料';
}

function updateDragHint(onCard, images = false) {
  document.body.classList.toggle('drag-over-card', onCard);
  const hint = $('.drag-hint');
  const text = dragHintText(onCard, images);
  if (hint && hint.textContent !== text) hint.textContent = text;
}

function hideDragOverlay() {
  document.body.classList.remove('dragging-files', 'drag-over-card');
  $$('.entry-card.card-dragging').forEach((card) => card.classList.remove('card-dragging'));
  const ov = $('.drag-overlay');
  if (ov) ov.remove();
}

async function openAttachDroppedFiles(paths, options = {}) {
  const infos = options.infos || paths.map((path) => ({
    path,
    name: baseName(path),
    type: classifyAttachmentByName(path),
    type_label: attachTypeLabel(classifyAttachmentByName(path)),
  }));
  const cleanupPaths = options.cleanupPaths || paths;
  if (!State.currentProfileId) {
    await cleanupDroppedPaths(cleanupPaths);
    toast('请先创建报账人', 'err');
    return;
  }
  let entries = [];
  try { entries = (await Api.listEntries({})).filter((entry) => !isEntryReimbursed(entry)); }
  catch (e) {
    await cleanupDroppedPaths(cleanupPaths);
    toast(e.message, 'err');
    return;
  }
  if (!entries.length) {
    await cleanupDroppedPaths(cleanupPaths);
    toast('还没有可绑定的在办条目', 'err');
    return;
  }

  const entryOptions = '<option value="">请选择条目</option>' +
    entries.map((e) => `<option value="${e.id}">${esc(dropEntryLabel(e))}</option>`).join('');
  const body = el('div');
  const rows = infos.map((info, idx) => `
    <div class="drop-bind-row">
      <div class="drop-bind-file">
        <span class="attach-name" title="${esc(info.path)}">${esc(info.name || baseName(info.path))}${info.invoice_no ? ` · ${esc(info.invoice_no)}` : ''}</span>
        ${info.binding_reason ? `<small>${esc(info.binding_reason)}</small>` : ''}
      </div>
      <select data-drop-entry="${idx}" aria-label="绑定到条目">${entryOptions}</select>
      <select data-drop-type="${idx}">
        ${ATTACHMENT_TYPE_OPTS.filter(([v]) => ['payment_screenshot', 'physical_image', 'inspection_pdf', 'other'].includes(v))
          .map(([v, l]) => `<option value="${v}"${v === info.type ? ' selected' : ''}>${l}</option>`).join('')}
      </select>
      <select data-drop-role="${idx}" aria-label="方案材料角色" class="hidden"></select>
    </div>`).join('');
  body.innerHTML = `
    <div class="hint">这些材料无法唯一匹配，请逐份确认要绑定的条目。</div>
    <div class="drop-bind-list">${rows}</div>`;
  for(const [index,info] of infos.entries()){
    const entryInput=$(`[data-drop-entry="${index}"]`,body);const typeInput=$(`[data-drop-type="${index}"]`,body);const roleInput=$(`[data-drop-role="${index}"]`,body);
    entryInput.onchange=()=>{const entry=entries.find(e=>e.id===entryInput.value);const custom=(entry?.material_roles||[]).filter(r=>r.id.startsWith('custom:'));roleInput.classList.toggle('hidden',!custom.length);roleInput.innerHTML='<option value="">按材料类型添加</option>'+custom.map(r=>`<option value="${esc(r.id)}">${esc(r.label)}</option>`).join('');};
    roleInput.onchange=()=>{if(roleInput.value)typeInput.value='other';};typeInput.onchange=()=>{if(typeInput.value!=='other')roleInput.value='';};
  }
  let submitting = false;
  const m = modal({
    title: '绑定材料',
    guard: () => !submitting,
    body, wide: true,
    onClose: () => cleanupDroppedPaths(cleanupPaths),
    footer: [
      mkBtn('取消', 'ghost', async () => {
        if (submitting) return;
        await cleanupDroppedPaths(cleanupPaths);
        m.close();
      }),
      mkBtn('确认绑定', 'primary', async () => {
        if (submitting) return;
        submitting = true;
        const submit = m.foot.querySelector('.btn.primary');
        submit.disabled = true;
        body.inert = true;
        try {
          let progress = null;
          try {
            const selectedInfos = infos.map((info, idx) => ({
              ...info,
              entryId: body.querySelector(`[data-drop-entry="${idx}"]`).value,
              type: body.querySelector(`[data-drop-type="${idx}"]`).value,
              role_id: body.querySelector(`[data-drop-role="${idx}"]`).value||null,
            }));
            if (selectedInfos.some((info) => !info.entryId)) {
              toast('请为每份材料选择条目', 'err');
              return;
            }
            progress = taskProgress(`正在绑定 ${selectedInfos.length} 份材料…`);
            const grouped = new Map();
            selectedInfos.forEach((info) => {
              if (!grouped.has(info.entryId)) grouped.set(info.entryId, []);
              grouped.get(info.entryId).push(info);
            });
            const messages = [];
            let addedCount = 0;
            for (const [entryId, group] of grouped) {
              const result = await addMaterialInfosToEntry(entryId, group);
              if (result.message) messages.push(result.message);
              addedCount += result.added_paths?.length ?? group.length;
            }
            await cleanupDroppedPaths(cleanupPaths);
            m.close();
            await refreshEntries();
            toast(messages.join('；') || `已绑定 ${addedCount} 份材料`, 'ok');
          } catch (e) { toast(e.message, 'err'); }
          finally { progress?.close(); }
        } finally {
          submitting = false;
          submit.disabled = false;
          body.inert = false;
        }
      }),
    ],
  });
}

function dropEntryLabel(e) {
  const item = (e.fields?.actual_item_name?.current) || (e.items?.[0]?.actual_name) || e.seller || '未命名条目';
  return `${item} · ${e.invoice_no || '无发票号'} · ${fmtMoney(e.total)}`;
}

function attachTypeLabel(t) {
  return ATTACHMENT_TYPE_OPTS.find(([value]) => value === t)?.[1] || t;
}
async function addAttachmentFlow(entryId, parentModal, presetType) {
  const body = el('div');
  body.innerHTML = `
    <div class="form-row"><label>材料类型</label>
      <select id="atType">
        ${ATTACHMENT_TYPE_OPTS.map(([v, l]) => `<option value="${v}"${v === presetType ? ' selected' : ''}>${l}</option>`).join('')}
      </select>
    </div>`;
  const m = modal({
    title: '添加材料', body,
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      mkBtn('选择文件并添加', 'primary', async () => {
        let progress = null;
        try {
          const type = body.querySelector('#atType').value;
          const res = await Api.pickFiles(type === 'payment_screenshot' || type === 'physical_image');
          const paths = res.paths || [];
          if (!paths.length) return;
          progress = taskProgress(type === 'payment_screenshot'
            ? (State.paymentAiEnabled ? '正在识别付款截图金额…' : '正在添加付款截图…')
            : '正在校验并添加材料…');
          if (type === 'payment_screenshot') {
            const infos = (await materialInfosForPaths(paths, progress)).map((info) => ({ ...info, type }));
            progress.update('正在添加截图并处理实付金额…');
            const result = await addMaterialInfosToEntry(entryId, infos);
            m.close(); await reopenEntryDetail(parentModal, entryId, { affectsStatus: true });
            toast(result.message || '材料已添加', 'ok');
          } else {
            let added = 0;
            for (const p of paths) if (await addAttachmentWithInspectionConfirmation(entryId, p, type)) added++;
            if (!added) return;
            m.close(); await reopenEntryDetail(parentModal, entryId, { affectsStatus: true });
            toast('材料已添加', 'ok');
          }
        } catch (err) { toast(err.message, 'err'); }
        finally { progress?.close(); }
      }),
    ],
  });
}

// ------------------------------------------------------------------ 汇总 / 绑定包 / 批量
async function exportSummary(ids) {
  const list = ids || (State.selected.size ? [...State.selected] : State.entries.map((e) => e.id));
  if (!list.length) { toast('没有可汇总的条目', 'err'); return; }
  try {
    const s = await Api.buildSummary(list);
    const byTitle = Object.entries(s.by_title || {}).map(([t, n]) => `${TITLE_SHORT[t] || t}：${n} 条`).join('　·　');
    const rows = (s.entries || []).slice(0, 12).map((e, i) => `
      <tr>
        <td>${i + 1}</td><td>${esc(e.invoice_no || '未识别')}</td><td>${esc(e.seller || '未识别')}</td>
        <td class="num">${fmtMoney(e.total)}</td><td>${esc(e.status || '')}</td>
      </tr>`).join('');
    const m = modal({
      title: '汇总信息',
      wide: true,
      body: `<div class="summary-strip">
          <div><span>条目</span><b>${s.count}</b></div>
          <div><span>合计</span><b>${fmtMoney(s.total)}</b></div>
          <div><span>抬头</span><b>${esc(byTitle || '未分组')}</b></div>
        </div>
        <table class="items-table summary-table" style="margin-top:14px">
          <thead><tr><th>#</th><th>发票号</th><th>销售方</th><th style="text-align:right">金额</th><th>状态</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="5" style="color:var(--ink-soft)">没有可显示的条目</td></tr>'}</tbody>
        </table>
        ${(s.entries || []).length > 12 ? '<div class="hint" style="margin-top:10px">这里只预览前 12 条；需要完整表格请使用导出里的“总览 Excel”。</div>' : ''}`,
      footer: [mkBtn('关闭', 'ghost', () => m.close())],
    });
  } catch (e) { toast(e.message, 'err'); }
}

async function doExport(ids) {
  if (!ids || !ids.length) { toast('请先选择要导出的条目', 'err'); return; }
  try {
    return await openOnce('export', pending => buildExportDialog([...ids], pending), '导出', { wide: true });
  } catch (e) { toast(e.message, 'err'); }
}

async function buildExportDialog(ids, pending) {
  const transferPreview = await Api.previewBindleTransfer(ids);
  if (!pending.mask.isConnected) return;
  const body = el('div');
  const defaultName = exportDefaultName(ids);
  const formats = [
    {id: 'bindle', label: '绑定包', suffix: '.tidoc', tail: '-绑定包', help: '包含条目、材料和报账人；备注与标签按设置导出。'},
    {id: 'excel', label: '总览 Excel', suffix: '.xlsx', tail: '-总览', help: '核对条数、金额、材料状态和备注。'},
    {id: 'archive', label: '规范命名附件包', suffix: '.zip', tail: '-附件', help: '按条目分文件夹整理材料并压缩。'},
  ];
  body.innerHTML = `
    <div class="export-options">
      ${formats.map(format => `<div class="export-choice">
        <label class="export-option">
          <input type="checkbox" data-export="${format.id}" ${format.id === 'bindle' ? 'checked' : ''}/>
          <span><b>${format.label}</b><small>${format.help}</small></span>
        </label>
        <label class="export-filename-row" ${format.id === 'bindle' ? '' : 'hidden'}><span>文件名</span><input data-export-name="${format.id}" aria-label="${format.label}文件名" value="${esc(defaultName + format.tail)}" ${format.id === 'bindle' ? '' : 'disabled'}/><span>${format.suffix}</span></label>
      </div>`).join('')}
    </div>
    ${(transferPreview.ask_fields||[]).map(field=>`<label class="chk"><input type="checkbox" data-transfer-field="${esc(field.key||field.field_key)}"/>包含 ${esc(field.label)}（${field.record_count||field.count||0} 条）</label>`).join('')}
    <p class="export-note">共 <b>${ids.length}</b> 条，导出到设置中的「导出目录」；新版绑定包需接收方使用新版软件。</p>`;
  // 文件名只在勾选后出现，未勾选的格式保持一行高。
  const syncNameRow = id => {
    const input = body.querySelector(`[data-export-name="${id}"]`);
    input.disabled = !body.querySelector(`[data-export="${id}"]`).checked;
    input.closest('.export-filename-row').hidden = input.disabled;
  };
  let submitting = false;
  const m = modal({
    title: '导出',
    key: 'export', replace: pending.mask,
    guard: () => !submitting,
    wide: true,
    body,
    footer: [
      mkBtn('取消', 'ghost', () => { if (!submitting) m.close(); }),
      mkBtn('开始导出', 'primary', async () => {
        if (submitting) return;
        submitting = true;
        const submit = m.foot.querySelector('.btn.primary');
        submit.disabled = true;
        try {
          const chosen = [...body.querySelectorAll('[data-export]:checked')].map((x) => x.dataset.export);
          if (!chosen.length) { toast('请选择至少一种导出内容', 'err'); return; }
          for (const id of chosen) {
            const input = body.querySelector(`[data-export-name="${id}"]`);
            if (!input.value.trim()) { toast('请填写文件名', 'err'); input.focus(); return; }
          }
          body.inert = true;
          const progress = taskProgress(`正在准备 ${ids.length} 个条目的报账数据…`);
          const outputs = [];
          try {
            if (chosen.includes('bindle')) {
              progress.update('正在生成绑定包…');
              outputs.push(await Api.exportBindle(ids, body.querySelector('[data-export-name="bindle"]').value.trim(),{include_ask_fields:$$('[data-transfer-field]:checked',body).map(input=>input.dataset.transferField)}));
            }
            if (chosen.includes('excel')) {
              progress.update('正在生成总览 Excel…');
              outputs.push(await Api.exportOverviewExcel(ids, body.querySelector('[data-export-name="excel"]').value.trim()));
            }
            if (chosen.includes('archive')) {
              progress.update('正在整理并压缩材料…');
              outputs.push(await Api.exportAttachmentArchive(ids, body.querySelector('[data-export-name="archive"]').value.trim()));
            }
            m.close();
            showExportResult(outputs);
            toast(`已导出 ${outputs.length} 个文件`, 'ok');
          } catch (e) {
            // A later output can fail (including a name conflict); keep completed files accessible.
            for (const id of chosen.slice(0, outputs.length)) {
              body.querySelector(`[data-export="${id}"]`).checked = false;
              syncNameRow(id);
            }
            if (outputs.length) showExportResult(outputs);
            toast(e.message, 'err');
          }
          finally { progress.close(); }
        } finally {
          submitting = false;
          submit.disabled = false;
          body.inert = false;
        }
      }),
    ],
  });
  body.querySelectorAll('[data-export]').forEach(checkbox => {
    checkbox.onchange = () => {
      syncNameRow(checkbox.dataset.export);
      if (checkbox.checked) body.querySelector(`[data-export-name="${checkbox.dataset.export}"]`).focus({preventScroll: true});
    };
  });
  const nameInput = body.querySelector('[data-export-name="bindle"]');
  nameInput.focus(); nameInput.select();
}

function showExportResult(outputs) {
  const body = el('div');
  const rows = outputs.map((o) => `
    <div class="attach-item">
      <span class="attach-name" title="${esc(o.path)}">${esc(baseName(o.path))}</span>
      <button class="btn small ghost" data-open-export="${esc(o.path)}">打开</button>
      <button class="btn small ghost" data-open-export-dir="${esc(dirName(o.path))}">文件夹</button>
    </div>`).join('');
  body.innerHTML = `<div class="attach-list">${rows}</div>`;
  body.querySelectorAll('[data-open-export]').forEach((btn) => {
    btn.onclick = async () => {
      try { await Api.openPath(btn.dataset.openExport); }
      catch (e) { toast(e.message, 'err'); }
    };
  });
  body.querySelectorAll('[data-open-export-dir]').forEach((btn) => {
    btn.onclick = async () => {
      try { await Api.openPath(btn.dataset.openExportDir); }
      catch (e) { toast(e.message, 'err'); }
    };
  });
  const m = modal({
    title: '导出完成',
    body,
    footer: [mkBtn('关闭', 'ghost', () => m.close())],
  });
}

async function doImport() {
  if (!State.currentProfileId) { toast('请先创建报账人', 'err'); return; }
  try {
    const res = await Api.pickFiles(true, ['绑定包 (*.tidoc)']);
    const paths = res.paths || [];
    if (!paths.length) return;
    if (paths.length === 1) await importBindleFlow(paths[0]);
    else openBindleBatch(paths);
  } catch (e) { toast(e.message, 'err'); }
}

// ------------------------------------------------------------------ 打印导出组件
async function openPrintDialog(ids) {
  return AdapterUI.print(ids);
}

// ------------------------------------------------------------------ 阿里云 OCR
function updateOcrSuggestBar() {
  const bar = $('#ocrSuggestBar');
  if (!bar) return;
  const applicable = State.quickView === 'warning'
    ? State.entries.filter((entry) =>
        entry.invoice_type !== 'railway' && entry.attachment_types?.invoice_pdf && !entry.attachment_types?.invoice_xml && !entry.ocr_recognized && !isEntryReimbursed(entry))
    : [];
  if (!applicable.length || !ocrReady()) {
    bar.classList.add('hidden');
    bar.innerHTML = '';
    return;
  }
  bar.classList.remove('hidden');
  bar.innerHTML = `
    <span class="ocr-suggest-text">当前视图有 ${applicable.length} 张发票尚未用阿里云识别</span>
    <button class="btn small" id="ocrSuggestRun">识别全部</button>`;
  bar.querySelector('#ocrSuggestRun').onclick = () => {
    const ids = applicable.map((entry) => entry.id);
    State.selected = new Set(ids);
    State.lastSelectedId = null;
    renderEntries();
    openOcrDialog(ids);
  };
}

async function openOcrDialog(ids) {
  if (!ids?.length) { toast('请先选择条目', 'err'); return; }
  if (selectionHasReimbursed(ids)) {
    toast('所选条目包含已报销封口条目，不可云识别修改；如需调整请先撤回已报销', 'err');
    return;
  }
  let status, preview, recognition, paymentAi;
  try { [status, preview, recognition, paymentAi] = await Promise.all([
    Api.ocrComponentStatus(), Api.ocrPreview(ids), Api.recognitionPreview(ids), Api.paymentAiSettings(),
  ]); } catch (error) { toast(error.message, 'err'); return; }
  State.ocrStatus = status;
  const invoiceAllowed = AdapterUI.settings()['assist.cloud_ocr_visible'] !== false;
  const invoiceReady = status.available && status.credentials_configured && invoiceAllowed;
  const paymentReady = paymentAi.available;
  const payment = recognition.payment || {};
  const entries = preview.entries || [];
  const railwayCount = entries.filter(it => it.is_railway).length;
  const withPdf = entries.filter((it) => it.has_invoice_pdf && !it.is_railway);
  const xmlCount = withPdf.filter((it) => it.has_invoice_xml).length;
  const existingCount = withPdf.filter((it) => it.existing_current_result).length;
  const canSkipExisting = ids.length > 1 && existingCount > 0;
  const noPdfCount = entries.filter(it => !it.has_invoice_pdf).length;
  // 只剩已识别过的发票时默认不勾，避免顺手点「开始识别」重复计费。
  const invoiceFresh = withPdf.length - existingCount;
  const invoiceNote = invoiceReady
    ? (!withPdf.length ? '所选条目没有发票 PDF'
      : !invoiceFresh ? `${withPdf.length} 张都已识别过，再识别会重复计费`
      : `${invoiceFresh} 张未识别${existingCount ? ` · ${existingCount} 张已识别过` : ''}`)
    : !invoiceAllowed ? '方案未开启发票云识别'
    : !status.available ? `${status.needs_repair ? 'OCR 识别组件需要修复' : '需先安装 OCR 识别组件'} <button class="link-btn" type="button" id="cloudInstallOcr">${status.needs_repair ? '修复组件' : '安装组件'}</button>`
    : '未填写阿里云 AccessKey';
  const paymentNote = !paymentReady ? '未填写 AI 识别 Key'
    : !payment.total ? '所选条目没有付款截图'
    : payment.pending ? `${payment.pending} 张待识别${payment.current ? ` · ${payment.current} 张已识别` : ''}`
    : `${payment.current} 张都已识别`;
  const railwaySkipNote = railwayCount ? ` · ${railwayCount} 张铁路客票无需发票云识别` : '';
  const invoiceDefault = invoiceReady && invoiceFresh > 0 && !(paymentReady && payment.pending);

  const body = el('div');
  body.innerHTML = `
    <div class="recognition-choice-list">
      <label class="recognition-choice${invoiceReady && withPdf.length ? '' : ' disabled'}"><input type="checkbox" id="cloudInvoice" ${invoiceDefault ? 'checked' : ''} ${invoiceReady && withPdf.length ? '' : 'disabled'}/><span><b>发票 · 阿里云 OCR</b><small>${invoiceNote}${railwaySkipNote}</small></span></label>
      <label class="recognition-choice${paymentReady && payment.pending ? '' : ' disabled'}"><input type="checkbox" id="cloudPayment" ${paymentReady && payment.pending ? 'checked' : ''} ${paymentReady && payment.pending ? '' : 'disabled'}/><span><b>付款截图 · AI</b><small>${paymentNote}</small></span></label>
    </div>
    <div class="cloud-estimate" id="cloudInvoiceOptions" hidden>
      <div>发票：识别 <b id="ocrInvoiceCount">0</b> 张，调用 <b id="ocrCallCount">0</b> 次 · 阿里云每月有免费额度，超出按量计费 <button class="link-btn" id="ocrQuotaLink">查看额度</button></div>
      ${canSkipExisting ? `<label class="chk"><input type="checkbox" id="ocrSkipExisting" checked/> 跳过已识别过的 ${existingCount} 条</label>` : ''}
      ${xmlCount ? `<label class="chk"><input type="checkbox" id="ocrIncludeXml"/> 包含已有 XML 的 ${xmlCount} 条（仅作比对，同样计费）</label>` : ''}
      ${noPdfCount ? `<div class="bindle-inline-note">${noPdfCount} 条无发票 PDF，将自动跳过</div>` : ''}
    </div>
    <div class="cloud-estimate" id="cloudPaymentEstimate" hidden></div>
    <div class="cloud-settings-line">Key 和费用在「设置 › 开发者选项」 <button class="link-btn" id="cloudSettings">打开设置</button></div>`;

  const cloudInvoice = body.querySelector('#cloudInvoice');
  const cloudPayment = body.querySelector('#cloudPayment');
  body.querySelector('#cloudSettings').onclick = () => {
    // 从这里进设置就是为了改 Key 或费用，直接展开开发者选项。
    try { localStorage.setItem('tidoc.settings.devOptionsOpen', '1'); } catch (_) { /* 忽略 */ }
    m.close(); openSettings();
  };
  body.querySelector('#cloudInstallOcr')?.addEventListener('click', (event) => {
    event.preventDefault(); m.close(); openUpdateDialog();
  });
  const countEl = body.querySelector('#ocrCallCount');
  const invoiceCountEl = body.querySelector('#ocrInvoiceCount');
  body.querySelector('#ocrQuotaLink')?.addEventListener('click', () => {
    Api.openExternalUrl(OCR_CONSOLE_URL).catch((e) => toast(e.message, 'err'));
  });
  const chk = body.querySelector('#ocrIncludeXml');
  const skipChk = body.querySelector('#ocrSkipExisting');
  const eligibleEntries = () => {
    const includeXml = !!(chk && chk.checked);
    const skipExisting = !!(skipChk && skipChk.checked);
    return withPdf.filter((it) =>
      (includeXml || !it.has_invoice_xml)
      && (!skipExisting || !it.existing_current_result)
    );
  };
  const renderCount = () => {
    const eligible = eligibleEntries();
    body.querySelector('#cloudInvoiceOptions').hidden = !cloudInvoice.checked;
    const estimate = body.querySelector('#cloudPaymentEstimate');
    estimate.hidden = !cloudPayment.checked;
    estimate.textContent = `付款截图：识别 ${payment.pending || 0} 张 · ${paymentAi.pricing.period}时段预计 ${PaymentAiUI.money(paymentAi.estimated_per_100 == null ? null : paymentAi.estimated_per_100 * (payment.pending || 0) / 100)} · 能确定的金额会直接填入实付`;
    if (runBtn) runBtn.disabled = !cloudInvoice.checked && !cloudPayment.checked;
    invoiceCountEl.textContent = String(eligible.length);
    countEl.textContent = String(eligible.reduce((sum, item) => sum + Math.max(1, Number(item.page_count) || 1), 0));
  };
  cloudInvoice.onchange = renderCount;
  cloudPayment.onchange = renderCount;
  if (chk) chk.onchange = renderCount;
  if (skipChk) skipChk.onchange = renderCount;
  let runBtn = null;
  renderCount();

  runBtn = mkBtn('开始识别', 'primary', async () => {
    runBtn.disabled = true;
    runBtn.textContent = '识别中…';
    const includeXml = !!(chk && chk.checked);
    const skipExisting = !!(skipChk && skipChk.checked);
    const targets = cloudInvoice.checked ? eligibleEntries().map((it) => it.entry_id) : [];
    if (!targets.length && !cloudPayment.checked) { toast('请选择可识别的材料', 'err'); runBtn.disabled = false; runBtn.textContent = '开始识别'; return; }

    const progress = taskProgress(targets.length ? `阿里云 OCR 识别发票 0/${targets.length} 张…` : '付款截图 AI 识别：准备中…');
    const rows = [];
    const skipped = [];
    let done = 0;
    let apiCalls = 0;
    for (const entryId of targets) {
      try {
        const r = await Api.runOcrRecognition(
          [entryId], { include_xml: includeXml, skip_existing: skipExisting }
        );
        apiCalls += Number(r.called || 0);
        const row = (r.results || [])[0];
        if (row) rows.push(row);
        else (r.skipped || []).forEach((s) => skipped.push(s));
      } catch (e) {
        rows.push({ entry_id: entryId, ok: false, error: e.message });
      }
      done += 1;
      progress.update(`阿里云 OCR 识别发票 ${done}/${targets.length} 张…`);
    }
    let paymentJob = null;
    if (cloudPayment.checked) {
      try {
        paymentJob = await PaymentAiUI.run({entryIds: ids}, progress);
      } catch (error) { toast(error.message, 'err'); }
    }
    progress.close();
    m.close();
    State.selected.clear();
    await refreshEntries();
    refreshOcrStatus();
    if (targets.length || paymentJob?.entries?.length) showOcrSummary(targets.length ? rows : null, skipped, apiCalls, paymentJob);
  });

  const m = modal({
    title: '云识别',
    body,
    footer: [mkBtn('取消', 'ghost', () => m.close()), runBtn],
  });
  renderCount();
}

function showOcrSummary(rows, skipped, total, paymentJob = null) {
  const labelFor = (entryId) => {
    const entry = State.entries.find((it) => it.id === entryId);
    if (!entry) return '条目';
    return entry.invoice_no ? `发票 ${entry.invoice_no}` : (entry.seller || '未识别销售方');
  };
  const okCount = (rows || []).filter((r) => r.ok).length;
  const pendingCount = (rows || []).filter((r) => r.ok && r.pending_count).length;
  const failedCount = (rows || []).filter((r) => !r.ok).length;
  const rowHtml = (rows || []).map((r) => {
    if (!r.ok) {
      return `<div class="ocr-summary-row err">
        <span class="ocr-summary-icon">✗</span>
        <span class="ocr-summary-label">${esc(labelFor(r.entry_id))}</span>
        <span class="ocr-summary-note">${esc(r.error || '识别失败')}</span>
      </div>`;
    }
    const bits = [];
    if (r.applied_fields?.length) bits.push(`已补齐 ${r.applied_fields.map((f) => OCR_FIELD_LABEL[f] || f).join('、')}`);
    if (r.items_replaced) bits.push('明细已按识别结果修复');
    if (r.local_preferred_fields?.length) bits.push(
      `已保留软件识别的 ${r.local_preferred_fields.map((f) => OCR_FIELD_LABEL[f] || f).join('、')}`
    );
    if (r.pending_count) bits.push(`${r.pending_count} 项差异待确认`);
    if (!bits.length) bits.push('与当前数据一致');
    return `<button class="ocr-summary-row${r.pending_count ? ' warn' : ' ok'}" data-ocr-goto="${esc(r.entry_id)}">
      <span class="ocr-summary-icon">${r.pending_count ? '!' : '✓'}</span>
      <span class="ocr-summary-label">${esc(labelFor(r.entry_id))}</span>
      <span class="ocr-summary-note">${esc(bits.join(' · '))}</span>
    </button>`;
  }).join('');
  const skippedHtml = (skipped || []).map((s) => `
    <div class="ocr-summary-row muted">
      <span class="ocr-summary-icon">–</span>
      <span class="ocr-summary-label">${esc(labelFor(s.entry_id))}</span>
      <span class="ocr-summary-note">${esc(s.reason || '跳过')}</span>
    </div>`).join('');
  const heads = [];
  if (rows) heads.push(`发票调用 ${total} 次 · 成功 ${okCount}${pendingCount ? ` · 待确认 ${pendingCount}` : ''}${failedCount ? ` · 失败 ${failedCount}` : ''}`);
  const paymentRows = PaymentAiUI.summaryRows(paymentJob);
  if (paymentJob) {
    const filled = (paymentJob.entries || []).filter((row) => row.applied).length;
    const flagged = (paymentJob.entries || []).filter((row) => row.notes?.length).length;
    heads.push(`付款截图识别 ${paymentJob.recognized} 张${filled ? ` · 填入实付 ${filled} 条` : ''}${flagged ? ` · 需核对 ${flagged} 条` : ''}${paymentJob.failed ? ` · 失败 ${paymentJob.failed} 张` : ''}`);
  }
  const section = (title, html) => `<div class="cloud-summary-title">${title}</div>${html}`;
  const invoiceHtml = rows ? `<div class="ocr-summary-list">${rowHtml || '<div class="hint">没有识别结果。</div>'}</div>${skippedHtml ? `<div class="ocr-summary-list muted-list">${skippedHtml}</div>` : ''}` : '';
  const paymentHtml = paymentRows ? `<div class="ocr-summary-list">${paymentRows}</div>` : '';
  const both = invoiceHtml && paymentHtml;
  const m = modal({
    title: '云识别完成',
    subhead: heads.join('；'),
    wide: true,
    body: both ? section('发票', invoiceHtml) + section('付款截图', paymentHtml) : invoiceHtml || paymentHtml,
    footer: [mkBtn('完成', 'primary', () => m.close())],
  });
  m.body.querySelectorAll('[data-ocr-goto]').forEach((btn) => {
    btn.onclick = () => { m.close(); openEntryDetail(btn.dataset.ocrGoto); };
  });
}

async function runOcrFromDetail(mm, entryId) {
  const entry = State.entries.find((it) => it.id === entryId);
  const xmlNote = entry?.attachment_types?.invoice_xml
    ? '该条目已有 XML 权威数据，本次结果仅作比对。' : '';
  let pageCount = 1;
  try {
    const preview = await Api.ocrPreview([entryId]);
    pageCount = Math.max(1, Number(preview.entries?.[0]?.page_count) || 1);
  } catch (_) { /* 识别调用会返回实际错误 */ }
  const pageNote = pageCount > 1 ? `这张发票共 ${pageCount} 页，将调用 ${pageCount} 次。` : '将调用 1 次。';
  if (!confirm(`${pageNote}${xmlNote}按量计费，继续？`)) return;
  const progress = taskProgress('阿里云 OCR 正在识别这张发票…');
  try {
    const r = await Api.runOcrRecognition([entryId], { include_xml: true });
    progress.close();
    const row = (r.results || [])[0];
    const skip = (r.skipped || [])[0];
    if (row && row.ok) {
      toast(row.pending_count ? `识别完成，${row.pending_count} 项差异待确认` : '识别完成', row.pending_count ? '' : 'ok');
      await reopenEntryDetail(mm, entryId, { relist: true });
    } else {
      toast((row && row.error) || (skip && skip.reason) || '识别失败', 'err');
    }
  } catch (e) {
    progress.close();
    toast(e.message, 'err');
  }
}

function ocrItemValueSame(field, left, right) {
  if (field === 'spec') return true;
  const a = String(left ?? '').trim();
  const b = String(right ?? '').trim();
  if (!b) return true; // 另一侧没认出来的单元格不构成差异，不标黄
  if (field === 'quantity' || field === 'total') {
    const na = Number(a);
    const nb = Number(b);
    if (a !== '' && b !== '' && Number.isFinite(na) && Number.isFinite(nb)) return Math.abs(na - nb) < 0.000001;
  }
  return a.normalize('NFKC').replace(/\s/g, '') === b.normalize('NFKC').replace(/\s/g, '');
}

function ocrItemCell(value, field, other) {
  const different = other !== undefined && !ocrItemValueSame(field, value, other);
  const shown = field === 'total' ? fmtMoney(value) : esc(value || '—');
  return `<td class="${field === 'quantity' || field === 'total' ? 'num ' : ''}${different ? 'ocr-cell-diff' : ''}"${different ? ' title="与另一侧识别结果不同"' : ''}>${shown}</td>`;
}

function ocrItemsMiniTable(items, compareItems) {
  const comparing = Array.isArray(compareItems);
  const rows = (items || []).map((it, index) => {
    const other = comparing ? (compareItems[index] || {}) : null;
    return `
    <tr>
      ${ocrItemCell(it.actual_name || it.name, 'name', comparing ? (other.actual_name || other.name || '') : undefined)}
      ${ocrItemCell(it.spec, 'spec', comparing ? (other.spec ?? '') : undefined)}
      ${ocrItemCell(it.unit, 'unit', comparing ? (other.unit ?? '') : undefined)}
      ${ocrItemCell(it.quantity, 'quantity', comparing ? (other.quantity ?? '') : undefined)}
      ${ocrItemCell(it.total, 'total', comparing ? (other.total ?? '') : undefined)}
    </tr>`;
  }).join('');
  return `<div class="ocr-items-scroll"><table class="ocr-items-table">
    <colgroup><col class="ocr-item-name"><col class="ocr-item-spec"><col class="ocr-item-unit"><col class="ocr-item-qty"><col class="ocr-item-money"></colgroup>
    <thead><tr>
    <th>名称</th><th>规格</th><th>单位</th><th style="text-align:right">数量</th><th style="text-align:right">金额</th>
  </tr></thead><tbody>${rows || '<tr><td colspan="5" style="color:var(--ink-soft)">无明细</td></tr>'}</tbody></table></div>`;
}

function ocrAppliedChangesHtml(changes) {
  const fields = changes?.fields || [];
  const itemChange = changes?.items || null;
  if (!fields.length && !itemChange) return '';
  const historicalCorrection = !!changes.inferred_from_legacy || fields.some((row) => row.action === 'autofix');
  const beforeLabel = historicalCorrection ? '变动前' : '补齐前';
  const afterLabel = historicalCorrection ? '变动后' : '补齐后';
  const fieldRows = fields.map((row) => {
    const moneyField = row.field === 'total';
    const before = row.before === '' ? '—' : (moneyField ? fmtMoney(row.before) : esc(row.before));
    const after = row.after === '' ? '—' : (moneyField ? fmtMoney(row.after) : esc(row.after));
    return `<tr><td>${esc(row.label || OCR_FIELD_LABEL[row.field] || row.field)}</td><td>${before}</td><td class="ocr-ocr-col">${after}</td></tr>`;
  }).join('');
  const fieldBlock = fieldRows ? `<table class="ocr-diff-table"><thead><tr>
    <th>字段</th><th>${beforeLabel}</th><th>${afterLabel}</th>
  </tr></thead><tbody>${fieldRows}</tbody></table>` : '';
  const itemsBlock = itemChange ? `<div class="ocr-compare">
    <div><div class="ocr-compare-title">${beforeLabel}明细</div>${ocrItemsMiniTable(itemChange.before)}</div>
    <div><div class="ocr-compare-title">${afterLabel}明细</div>${ocrItemsMiniTable(itemChange.after)}</div>
  </div>` : '';
  const count = fields.length + (itemChange ? 1 : 0);
  const legacyNote = changes.inferred_from_legacy
    ? '<div class="hint">早期识别记录未直接保存变动前明细，以下原值由原发票重新读取。</div>' : '';
  return `<details class="ocr-applied-log" open>
    <summary>${historicalCorrection ? '历史自动改动' : '本次自动补齐'} ${count} 项</summary>
    <div class="ocr-applied-log-body">${legacyNote}${fieldBlock}${itemsBlock}</div>
  </details>`;
}

const OCR_ACTION_LABEL = {
  same: '一致', ocr_empty: '阿里云为空', fill: '可补齐', autofix: '可修复',
  local_preferred: '保留软件值', pending: '有差异',
};

async function loadOcrDetail(container, mm, entryId, currentItems, { readonly = false } = {}) {
  let view;
  try { view = await Api.getOcrResult(entryId); } catch (e) {
    container.innerHTML = `<div class="hint warn">${esc(e.message)}</div>`;
    return;
  }
  const plan = view.plan;
  const latest = view.latest;
  if (!latest || !plan) {
    const failed = view.latest_failed;
    container.innerHTML = `
      ${failed ? `<div class="hint warn">上次识别失败：${esc(failed.error || '')}</div>` : ''}
      <div class="hint">尚未进行阿里云识别。</div>
      ${readonly ? '' : `<div class="ocr-detail-actions"><button class="btn small" id="deOcrRun">${failed ? '重新识别' : '识别此发票'}</button></div>`}`;
    const runBtn = container.querySelector('#deOcrRun');
    if (runBtn) runBtn.onclick = () => runOcrFromDetail(mm, entryId);
    return;
  }

  const closure = plan.closure_pass
    ? '<span class="settings-ok">通过</span>'
    : '<span class="settings-warn">未通过</span>';
  const fieldRows = (plan.field_rows || []).map((row) => {
    const isMoney = row.field === 'total';
    const local = row.local === '' ? '—' : (isMoney ? fmtMoney(row.local) : esc(row.local));
    const ocr = row.ocr === '' ? '—' : (isMoney ? fmtMoney(row.ocr) : esc(row.ocr));
    const adoptable = !readonly && ['fill', 'autofix', 'local_preferred', 'pending'].includes(row.action);
    return `<tr class="ocr-field-row ${row.action}">
      <td>${esc(row.label)}</td>
      <td class="ocr-field-value">${local}</td>
      <td class="ocr-ocr-col">${ocr}</td>
      <td><div class="ocr-field-decision"><span class="ocr-status ${row.action}">${OCR_ACTION_LABEL[row.action] || row.action}</span>${adoptable ? `<button class="btn small ghost" data-adopt-field="${esc(row.field)}" ${row.ocr === '' ? 'disabled' : ''}>采用</button>` : ''}</div></td>
    </tr>`;
  }).join('');

  const ocrHasNoItems = !(view.ocr_items || []).length && (currentItems || []).length > 0;
  const itemsBlock = !plan.items_differ
    ? (ocrHasNoItems
        ? '<div class="hint">阿里云未返回明细，已保留软件识别结果，无需处理。</div>'
        : '<div class="hint ok-hint">明细与当前一致。</div>')
    : `
      <div class="ocr-compare">
        <div><div class="ocr-compare-title">当前明细</div>${ocrItemsMiniTable(currentItems, view.ocr_items)}</div>
        <div><div class="ocr-compare-title">阿里云明细</div>${ocrItemsMiniTable(view.ocr_items, currentItems)}</div>
      </div>
      ${plan.items_action === 'pending' ? '<div class="hint warn">明细存在差异，已保留软件识别结果，请核对后决定是否采用阿里云明细。</div>' : ''}
      ${plan.closure_pass ? '' : '<div class="hint warn">阿里云明细未通过金额闭合校验，采用前请逐行核对。</div>'}
      ${readonly ? '' : '<div class="ocr-detail-actions"><button class="btn small" id="deOcrAdoptItems">采用阿里云明细</button></div>'}`;

  container.innerHTML = `
    <div class="ocr-detail-meta">
      <span>识别于 ${esc(latest.created_at)}</span>
      ${latest.file_name ? `<span class="sep">·</span><span data-tooltip-overflow="${esc(latest.file_name)}">${esc(latest.file_name)}</span>` : ''}
      <span class="sep">·</span><span>金额闭合 ${closure}</span>
      ${Number(latest.api_calls || 1) > 1 ? `<span class="sep">·</span><span>本次调用 ${Number(latest.api_calls)} 次</span>` : ''}
      <span class="sep">·</span><span>本机累计调用 ${view.call_count} 次</span>
    </div>
    ${view.stale ? '<div class="hint warn">发票文件在识别后被替换过，以下结果对应旧文件，建议重新识别。</div>' : ''}
    ${view.page_coverage_stale ? `<div class="hint warn">这份发票共 ${Number(view.page_count)} 页，当前结果只识别了 ${Number(latest.api_calls || 1)} 页，请重新识别以补齐全部页面。</div>` : ''}
    ${ocrAppliedChangesHtml(view.applied_changes)}
    ${plan.pending?.length ? `<div class="hint">待确认：${plan.pending.map((f) => OCR_FIELD_LABEL[f] || f).map(esc).join('、')}。</div>` : ''}
    <table class="ocr-diff-table ocr-field-table">
      <colgroup><col class="ocr-field-name"><col class="ocr-field-current"><col class="ocr-field-cloud"><col class="ocr-field-action"></colgroup>
      <thead><tr>
      <th>字段</th><th>当前值</th><th>阿里云值</th><th>处理</th>
    </tr></thead><tbody>${fieldRows}</tbody></table>
    ${itemsBlock}
    ${readonly ? '' : '<div class="ocr-detail-actions"><button class="btn small ghost" id="deOcrRerun">重新识别</button></div>'}`;

  const rerunBtn = container.querySelector('#deOcrRerun');
  if (rerunBtn) rerunBtn.onclick = () => runOcrFromDetail(mm, entryId);
  container.querySelectorAll('[data-adopt-field]').forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        const r = await Api.applyOcrField(entryId, btn.dataset.adoptField);
        toast(r.pending?.length ? `已采用；剩余待确认 ${r.pending.length} 项` : '已采用并记录', 'ok');
        await reopenEntryDetail(mm, entryId, { relist: true });
      } catch (e) {
        toast(e.message, 'err');
        btn.disabled = false;
      }
    };
  });
  const adoptItemsBtn = container.querySelector('#deOcrAdoptItems');
  if (adoptItemsBtn) adoptItemsBtn.onclick = async () => {
    if (!confirm('用阿里云明细替换当前明细？明细表内的手动修改会被覆盖；人工修改过的「实际物资名称」会保留。')) return;
    adoptItemsBtn.disabled = true;
    try {
      await Api.applyOcrItems(entryId);
      toast('明细已采用', 'ok');
      await reopenEntryDetail(mm, entryId, { relist: true });
    } catch (e) {
      toast(e.message, 'err');
      adoptItemsBtn.disabled = false;
    }
  };
}

async function batchDelete() {
  const ids = [...State.selected];
  if (!ids.length) return;
  if (selectionHasReimbursed(ids)) {
    toast('所选条目包含已报销封口条目，不可删除；如需删除请先撤回已报销', 'err');
    return;
  }
  if (!confirm(`确认删除所选 ${ids.length} 条？此操作不可撤销。`)) return;
  try {
    const result = await Api.deleteEntries(ids);
    State.selected.clear();
    await refreshEntries();
    toast(result.cleanup_warning || '已删除', result.cleanup_warning ? 'err' : 'ok');
  } catch (e) { toast(e.message, 'err'); }
}

// 「重新识别」只在本机重新读发票文件，不联网、不计费；付款截图 AI 识别在「云识别」里。
function openReparseFailures(failures, labels) {
  const body = el('div', '', `
    <p class="bindle-inline-note" style="margin-bottom:10px">核对原发票材料后可重试。</p>
    <div class="diagnostic-section is-blocked" role="alert">
      <b class="diagnostic-title">${failures.length} 张发票识别失败</b>
      <ul class="diagnostic-list">${failures.map((row, index) => `
        <li><b>${esc(labels.get(row.entry_id) || `第 ${index + 1} 个条目`)}</b>
          <div>${esc(row.error || '未返回失败原因，请重试。')}</div>
          <button type="button" class="link-btn" data-reparse-failure="${index}">打开详情</button>
        </li>`).join('')}</ul>
    </div>`);
  body.querySelectorAll('[data-reparse-failure]').forEach((button) => {
    button.onclick = () => openEntryDetail(failures[Number(button.dataset.reparseFailure)].entry_id);
  });
  const m = modal({
    title: '重新识别失败明细', body,
    footer: [
      mkBtn('关闭', 'ghost', () => m.close()),
      mkBtn('重试失败条目', 'primary', () => {
        m.close();
        return batchReparse(failures.map((row) => row.entry_id));
      }),
    ],
  });
}

async function batchReparse(entryIds, fromNotice = false) {
  const explicitIds = Array.isArray(entryIds);
  const ids = explicitIds ? [...entryIds] : [...State.selected];
  if (!ids.length) return;
  if (selectionHasReimbursed(ids)) {
    toast('所选条目包含已报销封口条目，不可重新识别；如需调整请先撤回已报销', 'err');
    return;
  }
  // 刷新后条目可能被当前筛选移走，先保留可辨认的名称供失败明细使用。
  const labels = new Map(State.entries.map((entry) => [entry.id,
    entry.invoice_no ? `发票 ${entry.invoice_no}` : (entry.seller || '')]));
  let preview;
  try { preview = await Api.recognitionPreview(ids); }
  catch (e) { toast(e.message, 'err'); return; }

  const invoice = preview.invoice || {};
  const payment = preview.payment || {};
  const newer = Number(invoice.newer || 0);
  const pending = Array.isArray(invoice.pending_ids) ? invoice.pending_ids.length : Number(invoice.pending || 0);
  const body = el('div');
  body.innerHTML = `
    <div class="recognition-choice-list">
      <label class="recognition-choice${invoice.total ? '' : ' disabled'}">
        <input type="checkbox" id="recognizeInvoice" ${pending || newer ? 'checked' : ''} ${invoice.total ? '' : 'disabled'}/>
        <span><b>发票</b><small>${invoice.total ? `${pending} 张待识别${invoice.current ? `，${invoice.current} 张已处理` : ''}${newer ? `，${newer} 张由更新方法处理，默认跳过` : ''}` : '所选条目没有发票文件'}</small></span>
      </label>
    </div>
    ${newer ? `<p class="hint">部分结果来自更新的识别方法，建议先检查软件更新。</p>
      <label class="recognition-choice"><input type="checkbox" id="recognizeNewer"/><span>仍用本机方法重新识别这 ${newer} 张发票</span></label>` : ''}
    <div class="cloud-settings-line">在本机重新读取发票文件，不联网、不计费。${payment.total && cloudRecognitionVisible() ? '付款截图请用「云识别」识别。' : ''}</div>`;

  const runBtn = mkBtn('开始识别', 'primary', async () => {
    if (!body.querySelector('#recognizeInvoice')?.checked) { toast('没有需要重新识别的发票', 'err'); return; }
    runBtn.disabled = true;
    runBtn.textContent = '识别中…';
    const progress = taskProgress(`本机重新识别发票 0/${ids.length} 条`);
    try {
      const result = { processed: 0, resolved: 0, remaining: 0, failed: [], results: [], skipped_current: 0, skipped_newer: 0 };
      const forceNewer = !!body.querySelector('#recognizeNewer')?.checked;
      for (let index = 0; index < ids.length; index++) {
        progress.update(`本机重新识别发票 ${index + 1}/${ids.length} 条`);
        await new Promise((resolve) => setTimeout(resolve, 0));
        const part = await Api.rerecognizeMaterials([ids[index]], ['invoice'], forceNewer);
        if (part.invoice) {
          ['processed', 'resolved', 'remaining', 'skipped_current', 'skipped_newer'].forEach((key) => {
            result[key] += Number(part.invoice[key] || 0);
          });
          result.failed.push(...(part.invoice.failed || []));
          result.results.push(...(part.invoice.results || []));
        }
      }
      m.close();
      if (!explicitIds) State.selected.clear();
      await refreshEntries();
      const parts = [];
      const succeeded = Math.max(0, result.processed - result.failed.length);
      if (succeeded) parts.push(`成功 ${succeeded} 张`);
      if (result.skipped_current) parts.push(`跳过 ${result.skipped_current} 张已是最新`);
      if (result.skipped_newer) parts.push(`保留 ${result.skipped_newer} 张更新方法的结果`);
      if (result.failed.length) parts.push(`${result.failed.length} 张失败`);
      toast(parts.join('，') || '当前规则已处理，无需重复识别', result.failed.length ? 'err' : 'ok');
      if (result.failed.length) openReparseFailures(result.failed, labels);
    } catch (e) {
      toast(e.message, 'err');
      runBtn.disabled = false;
      runBtn.textContent = '开始识别';
    } finally {
      progress.close();
    }
  });
  const m = modal({
    title: '重新识别发票',
    subhead: fromNotice ? `当前列表中 ${ids.length} 张发票可更新` : `已选择 ${ids.length} 张发票`,
    body,
    footer: [mkBtn('取消', 'ghost', () => m.close()), runBtn],
  });
}

window.addEventListener('error', (e) => {
  const msg = e.error ? e.error.message : e.message;
  if (msg && !/TSMMenuKey|NSSoftLinking/i.test(msg)) toast('JS 错误：' + msg, 'err');
});
window.addEventListener('unhandledrejection', (e) => {
  const msg = e.reason && (e.reason.message || String(e.reason));
  if (msg) toast(msg, 'err');
});

// ------------------------------------------------------------------ 启动
window.addEventListener('DOMContentLoaded', init);
