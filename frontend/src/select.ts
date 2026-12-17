/* ---------------------------------------------------------------------------
 * tidoc 自绘下拉（把原生 <select> 的弹出列表换成应用自己的浮层）
 *
 * 为什么需要：原生 select 关着的时候可以用 appearance:none 画成自己的风格，
 * 但展开后的列表由 WebView2 / WKWebView 用系统控件绘制，CSS 控不了圆角、阴影、
 * 间距、悬浮态和勾选态。这里保留原生 select 提供数据与 API，另画一层触发器 +
 * 浮层列表（渲染层由 Vue SFC 声明式驱动，原生适配与监听留在本模块）。
 *
 * 设计要点：
 * - 原生 select 留在 DOM 里（在 .select-field 内绝对定位、透明、不可点），因此
 *   既有代码里的 sel.value = x / .value 读取 / .disabled = true / innerHTML 重建
 *   option 全部照旧可用，不需要改动调用点。
 * - 选项列表每次打开时从 select 实时读取，所以重建 option 之后不需要调用方做任何同步；
 *   触发器上显示的文字由两条路径保持最新：给 select.value 赋值走原型访问器同步，
 *   直接改 option 的 selected 属性由 select 自身的 MutationObserver 兜底。
 * - 只监听 select 自身的 class / disabled / 子树变化刷新触发器外观，不用全局
 *   MutationObserver，避免观察者回调里改 DOM 触发自激循环。
 * - display:none 藏起来的下拉保持原生，不做包装。
 * - Vue 组件可直接使用 SelectField（v-model）并共享同一套浮层列表与快捷键控制器。
 * ------------------------------------------------------------------------- */
import type { SelectOption, SelectRecord, TidocSelectApi } from './primitives';
import SelectField from './select/SelectField.vue';
import {
  closeIfSessionActive,
  closeMenu,
  disposeMenuIfIdle,
  handleTriggerKeydown,
  isMenuOpen,
  openMenuSession,
  refreshOpenSession,
  repositionOpenMenu,
} from './select/controller';
import { mountTrigger } from './select/renderer';
import type { SelectMenuSession, SelectRuntime } from './select/types';

const records: SelectRecord[] = []; // 已增强的下拉记录
const bySelect = new WeakMap<HTMLSelectElement, SelectRecord>();
const runtimes = new WeakMap<SelectRecord, SelectRuntime>();
let decodeHolder: HTMLTextAreaElement | null = null;

const decode = (text: string): string => {
  if (!decodeHolder) decodeHolder = document.createElement('textarea');
  decodeHolder.innerHTML = text;
  return decodeHolder.value;
};

// ------------------------------------------------------------------ 原生适配层
function optionsOf(select: HTMLSelectElement): SelectOption[] {
  return [...select.options]
    .filter((option) => !option.hidden && !option.disabled)
    .map((option) => ({
      value: option.value,
      // option.textContent 对 HTML 实体（如 &amp;）不解码，和原生显示不一致
      label: decode(option.innerHTML).replace(/\s+/g, ' ').trim(),
    }));
}

function currentLabelOf(select: HTMLSelectElement, options: readonly SelectOption[]): string {
  const option = select.selectedIndex >= 0 ? select.options[select.selectedIndex] : null;
  if (!option || option.hidden) {
    return options[0] ? options[0].label : '—';
  }
  return decode(option.innerHTML).replace(/\s+/g, ' ').trim() || '—';
}

function selectAlignStyle(select: HTMLSelectElement): string | undefined {
  const selectStyle = select.style as CSSStyleDeclaration & { textAlignLast?: string };
  let justify = selectStyle.textAlign || '';
  if (selectStyle.textAlignLast && selectStyle.textAlignLast !== 'auto') {
    justify = selectStyle.textAlignLast;
  }
  return justify || undefined;
}

function triggerMaxWidth(styles: Pick<CSSStyleDeclaration, 'maxWidth'>): string | undefined {
  return styles.maxWidth && styles.maxWidth !== 'none' && !styles.maxWidth.endsWith('%')
    ? styles.maxWidth
    : undefined;
}

function syncRecord(record: SelectRecord): void {
  if (record.destroyed) return;
  const runtime = runtimes.get(record);
  if (!runtime) return;
  record.options = optionsOf(record.select);
  const hidden = record.select.classList.contains('hidden') || record.select.hidden;
  record.field.classList.toggle('hidden', hidden);
  record.field.classList.toggle('is-disabled', record.select.disabled);
  if (hidden) closeIfSessionActive(runtime.session);
  const label = currentLabelOf(record.select, record.options);
  const full = record.options.find((item) => item.value === record.select.value);
  runtime.triggerHandle.update({
    label,
    disabled: record.select.disabled,
    ariaLabel: full ? full.label : (record.select.getAttribute('aria-label') ?? undefined),
  });
  if (isMenuOpen(runtime.session)) {
    renderMenu(record);
  }
}

// 包装盒只负责盒子，不负责画
function resetFieldPaint(field: HTMLElement): void {
  field.style.border = '0';
  field.style.outline = '0';
  field.style.padding = '0';
  field.style.margin = '0';
  field.style.background = 'none';
  field.style.boxShadow = 'none';
  field.style.color = 'inherit';
  field.style.font = 'inherit';
  field.style.overflow = 'visible';
}

// 只负责「宽度对齐」和方向性样式：宽度要跟随原生控件的 max-width（如工具条 chip 的
// 124px 截断阈值），其余一律交给样式表。
//
// 高度和内边距坚决不复制，理由（都是实测踩出来的）：
//   - 包装后原生控件是 absolute，盒子由包装盒决定；折叠面板里还会被 flex 拉到 80~100px，
//     照抄就会把假高度写死进触发器，再反过来撑高整行（自我强化的反馈环）。
//   - 高度本来就该由上下文 CSS 决定：工具条 chip 30px、高级筛选 34px、设置行 36px。
// 颜色同理，全部走 CSS 语义变量，避免留下一份过期的主题快照。
function measureTrigger(record: SelectRecord, styles: Pick<CSSStyleDeclaration, 'maxWidth'> = getComputedStyle(record.select)): void {
  if (record.destroyed) return;
  const runtime = runtimes.get(record);
  if (!runtime) return;
  const isBlock = record.display !== 'inline-block' && record.display !== 'inline-flex';
  runtime.triggerHandle.update({
    isBlock,
    maxWidth: triggerMaxWidth(styles),
  });
}

function enhance(select: HTMLSelectElement, styles: Pick<CSSStyleDeclaration, 'display' | 'maxWidth'>): SelectRecord | null {
  if (!select || select.tagName !== 'SELECT' || select.multiple) return null;
  if (bySelect.get(select) || select.closest('.select-field')) return null; // 已经接管过
  const display = styles.display;
  if (display === 'none') return null; // 用 display:none 藏起来的下拉保持原生
  const parent = select.parentNode;
  if (!parent) return null;

  const field = document.createElement('span');
  field.className = 'select-field';
  parent.insertBefore(field, select);
  field.appendChild(select);

  // 包装盒只负责「占位」：display 跟随原生控件，拆包后外层布局与原来一致，
  // 宽度一律不设（设了也会被 flex-grow 拉满，或在行内上下文里塌成内容宽度）。
  // 触发器负责真正的盒子：块级上下文撑满包装盒，行内上下文收缩到内容宽度。
  if (display === 'block') {
    field.classList.add('is-block');
    field.style.display = 'block';
  } else if (display === 'inline-flex' || display === 'flex') {
    field.style.display = 'inline-flex';
  } else {
    field.style.display = 'inline-block';
  }
  // 上下文类（.attach-type-select / .settings-select 一类）交给包装盒，
  // 让既有的「.容器 > select」布局规则继续生效。
  // 但这些类里往往同时写着边框、底色、内边距，包装盒必须把它们清干净，
  // 否则包装盒自己会变成一个大号控件盒，和触发器叠成两层边框。
  select.classList.forEach((name) => {
    if (name !== 'hidden') field.classList.add(name);
  });
  resetFieldPaint(field);

  const initialOptions = optionsOf(select);
  const hidden = select.classList.contains('hidden') || select.hidden;
  field.classList.toggle('hidden', hidden);
  field.classList.toggle('is-disabled', select.disabled);

  const initialLabel = currentLabelOf(select, initialOptions);
  const initialFull = initialOptions.find((item) => item.value === select.value);
  const isBlock = display !== 'inline-block' && display !== 'inline-flex';
  let record!: SelectRecord;
  let session!: SelectMenuSession;

  const triggerHandle = mountTrigger(field, {
    label: initialLabel,
    disabled: select.disabled,
    expanded: false,
    ariaLabel: initialFull ? initialFull.label : (select.getAttribute('aria-label') ?? undefined),
    justifyContent: selectAlignStyle(select),
    isBlock,
    maxWidth: triggerMaxWidth(styles),
    onClick: () => {
      if (record.destroyed || record.select.disabled) return;
      if (isMenuOpen(session)) closeMenu();
      else openMenu(record, -1);
    },
    onKeydown: (event) => {
      if (!record.destroyed) handleTriggerKeydown(event, session);
    },
  });

  const observer = new MutationObserver(() => {
    const current = bySelect.get(select);
    if (current) syncRecord(current);
  });

  record = {
    select,
    field,
    trigger: triggerHandle.trigger,
    labelNode: triggerHandle.labelNode,
    options: initialOptions,
    observer,
    display, // 拆包前的显示方式，恢复时用
    destroyed: false,
  };

  session = {
    anchorEl: field,
    triggerEl: triggerHandle.trigger,
    isActive: () => !record.destroyed && !record.select.disabled && record.select.isConnected,
    getOptions: () => {
      record.options = optionsOf(record.select);
      return record.options;
    },
    getSelectedValue: () => record.select.value,
    getAriaLabel: () => record.select.getAttribute('aria-label') || '选项',
    applyValue: (value, _option, index) => {
      record.activeIndex = index;
      record.select.value = value;
      syncRecord(record);
    },
    emitChange: () => {
      record.select.dispatchEvent(new Event('change', { bubbles: true }));
    },
    onMenuStateChange: (state) => {
      if (!state.expanded) record.activeIndex = undefined;
      triggerHandle.update(state);
    },
  };

  // 原生 select 仍会在 label / 键盘下被激活，直接拦掉它自己的弹出列表
  const onSelectClick = (event: MouseEvent): void => {
    event.preventDefault();
    record.trigger.focus();
  };
  const onSelectFocus = (): void => {
    record.trigger.focus();
  };
  select.addEventListener('click', onSelectClick);
  select.addEventListener('focus', onSelectFocus);

  runtimes.set(record, {
    triggerHandle,
    session,
    onSelectClick,
    onSelectFocus,
  });

  observer.observe(select, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'disabled', 'hidden', 'selected', 'value'],
  });

  records.push(record);
  bySelect.set(select, record);
  return record;
}

function destroy(record: SelectRecord): void {
  if (record.destroyed) return;
  record.destroyed = true;
  const runtime = runtimes.get(record);
  if (runtime) {
    closeIfSessionActive(runtime.session);
    record.select.removeEventListener('click', runtime.onSelectClick);
    record.select.removeEventListener('focus', runtime.onSelectFocus);
    runtime.triggerHandle.destroy();
    runtimes.delete(record);
  }
  record.field.parentNode?.insertBefore(record.select, record.field);
  record.field.remove();
  const index = records.indexOf(record);
  if (index >= 0) records.splice(index, 1);
  bySelect.delete(record.select);
}

// -------------------------------------------------------------------- 浮层
function renderMenu(record: SelectRecord): void {
  const runtime = runtimes.get(record);
  if (!runtime) return;
  // 浮层列表由 SelectMenu.vue 声明渲染，仅在文本溢出时通过 data-tooltip-overflow 显示提示
  refreshOpenSession(runtime.session);
}

function openMenu(record: SelectRecord, fromIndex?: number): void {
  if (record.destroyed || record.select.disabled) return;
  const runtime = runtimes.get(record);
  if (runtime) openMenuSession(runtime.session, fromIndex);
}

// ------------------------------------------------------------------ 对外
function enhanceSelects(root: ParentNode | Node | null = document): SelectRecord[] {
  const scope: Document | Element =
    root && 'nodeType' in root && root.nodeType === Node.ELEMENT_NODE ? (root as Element) : document;
  const list: HTMLSelectElement[] = [];
  if ('tagName' in scope && scope.tagName === 'SELECT') list.push(scope as HTMLSelectElement);
  if (typeof scope.querySelectorAll === 'function') list.push(...scope.querySelectorAll<HTMLSelectElement>('select'));
  // 先读取所有样式，再统一包装，避免每个 select 的 DOM 写入后立即强制重排。
  const pending = list
    .filter((node) => !bySelect.get(node) && node.tagName === 'SELECT' && !node.multiple)
    .map((node) => {
      const styles = getComputedStyle(node);
      return { node, styles: { display: styles.display, maxWidth: styles.maxWidth } };
    });
  return pending
    .map(({ node, styles }) => enhance(node, styles))
    .filter((record): record is SelectRecord => record !== null);
}

// 页面里既有代码会直接 sel.value = x（换抬头、回填偏好），而给 select.value 赋值
// 不会触发 change / MutationObserver，触发器上的文字就会停在旧值。这里在原型上
// 包一层访问器，赋值后同步一次已接管的下拉。
// 注：原型被改会把 minified 代码里的 `let value = …` 变成语法错误，所以整段
// try/catch 兜底；即便这段失效，每次展开列表都会重新读取 select 的当前值。
function patchValueSetter(): void {
  try {
    if (typeof HTMLSelectElement === 'undefined') return;
    const descriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    if (!descriptor || !descriptor.set || descriptor.set.length > 1) return;
    const originalSet = descriptor.set;
    Object.defineProperty(HTMLSelectElement.prototype, 'value', {
      configurable: true,
      enumerable: descriptor.enumerable,
      get: descriptor.get,
      set(this: HTMLSelectElement, next: string) {
        const before = this.value;
        originalSet.call(this, next);
        if (this.value === before) return;
        const record = bySelect.get(this);
        if (record) syncRecord(record);
      },
    });
  } catch {
    // 原型不可改时静默降级：展开列表时仍会按当前值高亮与显示
  }
}

// 弹窗关闭、详情列表整段重绘后，被换掉的原生 select 连同包装一起失效，顺手回收
function prune(): void {
  records.slice().forEach((record) => { if (!record.select.isConnected) destroy(record); });
  if (records.length === 0) {
    disposeMenuIfIdle();
  }
}

// 窗口缩放后重新对齐触发器的尺寸（不重排 DOM，幂等）
if (typeof window !== 'undefined') {
  window.addEventListener('resize', () => {
    prune();
    records.forEach((record) => measureTrigger(record));
    repositionOpenMenu();
  });
}

patchValueSetter();

export { SelectField };
export const TidocSelect: TidocSelectApi = { enhanceSelects, prune, close: closeMenu };
if (typeof window !== 'undefined') window.TidocSelect = TidocSelect;
