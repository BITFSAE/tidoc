"""Direct component interaction regressions for SelectField, mount, and ModalFrame."""
from __future__ import annotations

import json

from tests.frontend_helper import run_node_script


def _run_component_script(script: str, *, with_app_modal: bool = False) -> dict:
    harness = r"""
const path = require('node:path');
const assert = require('node:assert/strict');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);

const withAppModal = process.argv[3] === '1';
const ctx = createTsSandbox(
  {
    assert,
    PointerEvent: undefined,
  },
  {
    html: '<!doctype html><html><body><div id="app"></div><div id="modalRoot"></div><div id="toastRoot"></div></body></html>',
  },
);

const doc = ctx.sandbox.document;
const win = ctx.sandbox.window;
ctx.sandbox.PointerEvent = win.MouseEvent;
win.HTMLElement.prototype.scrollIntoView = () => {};
win.HTMLElement.prototype.getClientRects = function () {
  if (this.hidden || this.closest('[hidden], [inert]') || this.style.display === 'none') return [];
  return [{ left: 0, top: 0, width: 80, height: 24, right: 80, bottom: 24 }];
};
win.HTMLElement.prototype.getBoundingClientRect = function () {
  return { left: 16, top: 20, right: 176, bottom: 52, width: 160, height: 32 };
};

ctx.loadTsFile(path.join(FRONTEND_SRC, 'ui-primitives.ts'));

if (withAppModal) {
  // 提供 modal.ts 所需的最小 workspace 依赖，同时加载真实 mount.ts / ModalFrame.vue / modal.ts。
  ctx.run(`
    const $ = (sel, root = document) => root.querySelector(sel);
    const el = (tag, cls, html) => {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (html !== undefined) node.innerHTML = html;
      return node;
    };
    const esc = (s) => String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
    const CLOSE_ICON = '<svg viewBox="0 0 24 24" width="14" height="14"></svg>';
    let secondaryLaunches = 0;
    const handleSecondaryLaunch = () => { secondaryLaunches += 1; };
  `, '<workspace-stubs>');
  ctx.loadTsFile(path.join(FRONTEND_SRC, 'workspace/modal.ts'));
}

const helpers = {
  Vue: ctx.sandbox.Vue,
  SelectField: ctx.loadSubModule(path.join(FRONTEND_SRC, 'select/SelectField.vue')).default,
  SelectMenu: ctx.loadSubModule(path.join(FRONTEND_SRC, 'select/SelectMenu.vue')).default,
  ModalFrame: ctx.loadSubModule(path.join(FRONTEND_SRC, 'dialogs/ModalFrame.vue')).default,
  mountMod: ctx.loadSubModule(path.join(FRONTEND_SRC, 'mount.ts')),
  selectCtrlMod: ctx.loadSubModule(path.join(FRONTEND_SRC, 'select/controller.ts')),
};
Object.assign(ctx.sandbox, helpers);

const result = ctx.run(`(async () => {\n${process.argv[2]}\n})()`, '<component-test>');
Promise.resolve(result)
  .then((payload) => {
    console.log(JSON.stringify(payload ?? {}));
  })
  .catch((err) => {
    console.error(err && err.stack ? err.stack : err);
    process.exitCode = 1;
  });
"""
    proc = run_node_script(harness, script, "1" if with_app_modal else "0", check=False)
    assert proc.returncode == 0, proc.stderr or proc.stdout
    return json.loads(proc.stdout.strip() or "{}")


def test_select_field_v_model_keyboard_a11y_and_shared_menu_exclusivity():
    data = _run_component_script(r"""
const { createApp, defineComponent, h, nextTick, ref } = Vue;
const appEl = document.getElementById('app');

const outsideBtn = document.createElement('button');
outsideBtn.textContent = '外部按钮';
appEl.appendChild(outsideBtn);

// 1. 直接挂载 Vue v-model 组件，不借助原生 <select> 和 enhanceSelects
const vueHost = document.createElement('div');
appEl.appendChild(vueHost);

const changes = [];
const selected = ref('b');
const disabled = ref(false);
const hidden = ref(false);
const options = ref([
  { value: 'a', label: 'Alpha 抬头' },
  { value: 'b', label: 'Beta 抬头' },
  { value: 'd', label: 'Disabled 选项', disabled: true },
  { value: 'c', label: 'Charlie 抬头' },
]);

let fieldRef = null;
const Parent = defineComponent({
  setup() {
    return () => h(SelectField, {
      ref: (inst) => { fieldRef = inst; },
      id: 'vueClaimantSelect',
      class: 'settings-select',
      modelValue: selected.value,
      'onUpdate:modelValue': (v) => { selected.value = v; },
      onChange: (v) => { changes.push(v); },
      options: options.value,
      disabled: disabled.value,
      hidden: hidden.value,
      ariaLabel: '报账抬头',
      block: true,
    });
  },
});

const vueApp = createApp(Parent);
vueApp.mount(vueHost);
await nextTick();

const fieldSpan = vueHost.querySelector('.select-field');
assert.ok(fieldSpan, 'SelectField renders .select-field directly');
assert.equal(vueHost.querySelector('select'), null, 'SelectField does not mount a hidden native <select>');
assert.equal(fieldSpan.classList.contains('is-block'), true);
assert.equal(fieldSpan.style.padding, '', 'wrapper spacing is controlled by the stylesheet');

const trigger = document.getElementById('vueClaimantSelect');
assert.ok(trigger && trigger.classList.contains('select-trigger'));
assert.equal(trigger.getAttribute('aria-haspopup'), 'listbox');
assert.equal(trigger.getAttribute('aria-expanded'), 'false');
assert.equal(trigger.getAttribute('aria-label'), '报账抬头');
assert.equal(trigger.querySelector('[data-select-value]').textContent, 'Beta 抬头');

assert.equal(trigger.getAttribute('title'), null, 'title is omitted when not supplied');
assert.equal(fieldSpan.getAttribute('title'), null);

// 点击打开浮层菜单
trigger.focus();
trigger.click();
await nextTick();

const menu = document.getElementById('selectMenu');
assert.ok(menu && menu.parentElement === document.body);
assert.equal(menu.hidden, false);
assert.equal(trigger.getAttribute('aria-expanded'), 'true');
assert.equal(trigger.getAttribute('aria-controls'), 'selectMenu');

const menuOptions = [...menu.querySelectorAll('.select-menu-option')];
assert.equal(menuOptions.length, 4);
assert.equal(menuOptions[1].classList.contains('is-selected'), true);
assert.equal(menuOptions[1].classList.contains('is-active'), true);
assert.equal(menuOptions[2].getAttribute('aria-disabled'), 'true');
assert.equal(menuOptions[0].getAttribute('data-tooltip'), null);
assert.equal(menuOptions[0].querySelector('.select-menu-label').getAttribute('data-tooltip-overflow'), 'Alpha 抬头');
assert.equal(menuOptions[0].querySelector('.select-menu-label').getAttribute('title'), null);

// 禁用项悬停/点击无效
menuOptions[2].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
menuOptions[2].click();
await nextTick();
assert.equal(selected.value, 'b');
assert.equal(menu.hidden, false);

// ArrowDown 跳过禁用项，直接到索引 3（Charlie），再按 Enter 提交并归还焦点
trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
await nextTick();
assert.equal(trigger.getAttribute('aria-activedescendant'), 'selectMenuOption3');
outsideBtn.focus();
trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
await nextTick();

assert.equal(selected.value, 'c');
assert.deepEqual(changes, ['c']);
assert.equal(menu.hidden, true);
assert.equal(trigger.getAttribute('aria-expanded'), 'false');
assert.equal(trigger.querySelector('[data-select-value]').textContent, 'Charlie 抬头');
assert.equal(document.activeElement, trigger, 'commit restores focus to trigger');

// 键盘打开 + 首字母跳选 + Escape 关闭（阻止冒泡并归还焦点）
let escapedToParent = false;
vueHost.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') escapedToParent = true;
});
trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
await nextTick();
assert.equal(menu.hidden, false);
trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
await nextTick();
assert.equal(trigger.getAttribute('aria-activedescendant'), 'selectMenuOption0');
trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
await nextTick();
assert.equal(menu.hidden, true);
assert.equal(escapedToParent, false, 'Escape while menu open stops propagation');
assert.equal(document.activeElement, trigger);

// Tab 关闭浮层但不抢回焦点
trigger.click();
await nextTick();
assert.equal(menu.hidden, false);
outsideBtn.focus();
trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
await nextTick();
assert.equal(menu.hidden, true);
assert.equal(document.activeElement, outsideBtn);

// 2. 第二个 SelectField 共享同一个浮层并互斥打开，卸载时自动关闭
const secondHost = document.createElement('div');
appEl.appendChild(secondHost);
const secondSelected = ref('date');
const secondApp = createApp(defineComponent({
  setup() {
    return () => h(SelectField, {
      id: 'secondSelect',
      modelValue: secondSelected.value,
      'onUpdate:modelValue': (v) => { secondSelected.value = v; },
      options: [
        { value: 'date', label: '按日期' },
        { value: 'amount', label: '按金额' },
      ],
      ariaLabel: '排序',
    });
  },
}));
secondApp.mount(secondHost);
await nextTick();
const secondTrigger = document.getElementById('secondSelect');
assert.ok(secondTrigger);

trigger.click();
await nextTick();
assert.equal(menu.hidden, false);
assert.equal(trigger.getAttribute('aria-expanded'), 'true');

secondTrigger.click();
await nextTick();
assert.equal(menu.hidden, false);
assert.equal(trigger.getAttribute('aria-expanded'), 'false', 'opening second SelectField closes first SelectField');
assert.equal(secondTrigger.getAttribute('aria-expanded'), 'true');
assert.deepEqual([...menu.querySelectorAll('.select-menu-option')].map((el) => el.textContent), ['按日期', '按金额']);

secondApp.unmount();
secondHost.remove();
await nextTick();
assert.equal(menu.hidden, true, 'unmounting active SelectField closes shared menu');

// 回到第一个 SelectField 打开后，disabled=true 或 hidden=true 会自动收起
trigger.click();
await nextTick();
assert.equal(menu.hidden, false);
disabled.value = true;
await nextTick();
assert.equal(menu.hidden, true, 'disabling SelectField closes active menu');
assert.equal(fieldSpan.classList.contains('is-disabled'), true);

disabled.value = false;
await nextTick();
trigger.click();
await nextTick();
assert.equal(menu.hidden, false);
hidden.value = true;
await nextTick();
assert.equal(menu.hidden, true, 'hiding SelectField closes active menu');
assert.equal(fieldSpan.classList.contains('hidden'), true);
assert.equal(fieldSpan.hidden, true);

hidden.value = false;
await nextTick();
fieldRef.focus();
assert.equal(document.activeElement, trigger);
vueApp.unmount();
selectCtrlMod.disposeMenuIfIdle();
return { ok: true, changes };
""")
    assert data["ok"] is True
    assert data["changes"] == ["c"]


def test_select_field_title_dynamic_refresh_and_keyboard_bounds():
    data = _run_component_script(r"""
const { defineComponent, h, nextTick, ref } = Vue;
const appEl = document.getElementById('app');
const outsideBtn = document.createElement('button');
outsideBtn.textContent = '外部';
appEl.appendChild(outsideBtn);

const host = document.createElement('div');
appEl.appendChild(host);

const value = ref('pending');
const opts = ref([
  { value: 'first_dis', label: '首项禁用', disabled: true },
  { value: 'pending', label: '待审核', title: '尚未审核' },
  { value: 'locked', label: '已审核', title: '已审核通过并锁定' },
  { value: 'last_dis', label: '末项禁用', disabled: true },
]);

const mounted = mountMod.mountVue(host, defineComponent({
  setup() {
    return () => h(SelectField, {
      id: 'titledSelect',
      title: '筛选审核状态',
      modelValue: value.value,
      'onUpdate:modelValue': (v) => { value.value = v; },
      options: opts.value,
      ariaLabel: '审核状态',
    });
  },
}));
await nextTick();

assert.equal(host.querySelector('select'), null);
const fieldSpan = host.querySelector('.select-field');
const trigger = document.getElementById('titledSelect');
assert.equal(fieldSpan.getAttribute('title'), null, 'title moves to trigger instead of wrapper');
assert.equal(trigger.getAttribute('title'), '筛选审核状态');

trigger.focus();
trigger.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
await nextTick();

const menu = document.getElementById('selectMenu');
assert.equal(menu.hidden, false);
let items = [...menu.querySelectorAll('.select-menu-option')];
assert.equal(items[0].getAttribute('data-tooltip'), null);
assert.equal(items[1].getAttribute('data-tooltip'), '尚未审核');
assert.equal(items[2].getAttribute('data-tooltip'), '已审核通过并锁定');

// Home / End 跳过首尾禁用项
trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
await nextTick();
assert.equal(trigger.getAttribute('aria-activedescendant'), 'selectMenuOption2');

trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
await nextTick();
assert.equal(trigger.getAttribute('aria-activedescendant'), 'selectMenuOption1');

// ArrowUp 跳过禁用项并循环到最后一个可用项
trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
await nextTick();
assert.equal(trigger.getAttribute('aria-activedescendant'), 'selectMenuOption2');

// 打开状态下动态更新 options 与 modelValue，浮层同步刷新
opts.value = [
  { value: 'a', label: 'A 选项' },
  { value: 'b', label: 'B 选项' },
];
value.value = 'b';
await nextTick();
items = [...menu.querySelectorAll('.select-menu-option')];
assert.equal(items.length, 2);
assert.equal(items[1].classList.contains('is-selected'), true);

// 外部 pointerdown 关闭菜单且不抢焦点
outsideBtn.focus();
outsideBtn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
await nextTick();
assert.equal(menu.hidden, true);
assert.equal(document.activeElement, outsideBtn);

// 全部选项禁用时无法打开，若打开中全部变禁用则自动收起
trigger.click();
await nextTick();
assert.equal(menu.hidden, false);
opts.value = [{ value: 'only', label: '不可选', disabled: true }];
await nextTick();
assert.equal(menu.hidden, true);

mounted.unmount();
selectCtrlMod.disposeMenuIfIdle();
assert.equal(document.getElementById('selectMenu'), null);
return { ok: true, value: value.value };
""")
    assert data["ok"] is True
    assert data["value"] == "b"


def test_modal_frame_v_model_focus_trap_guard_and_layer_interop():
    data = _run_component_script(r"""
const { createApp, defineComponent, h, nextTick, ref } = Vue;
const appEl = document.getElementById('app');
const modalRoot = document.getElementById('modalRoot');

const openerBtn = document.createElement('button');
openerBtn.textContent = '打开弹窗';
appEl.appendChild(openerBtn);
openerBtn.focus();
assert.equal(document.activeElement, openerBtn);

const open = ref(false);
const allowClose = ref(false);
const closedCount = ref(0);
const mountHost = document.createElement('div');
document.body.appendChild(mountHost);

const DialogHost = defineComponent({
  setup() {
    return () => h(
      ModalFrame,
      {
        modelValue: open.value,
        'onUpdate:modelValue': (v) => { open.value = v; },
        onClose: () => { closedCount.value += 1; },
        title: '直接 v-model 弹窗',
        subhead: '副标题',
        modalKey: 'vue-vmodel-test',
        guard: () => allowClose.value,
      },
      {
        'header-actions': () => [
          h('button', { type: 'button', class: 'modal-head-action', id: 'extraHeadBtn' }, '帮助'),
        ],
        default: () => [
          h('input', { id: 'firstTextInput', type: 'text', value: 'abc' }),
          h('textarea', { id: 'noteArea', value: 'line1' }),
        ],
        footer: () => [
          h('button', { type: 'button', class: 'btn ghost', id: 'cancelBtn', onClick: () => { open.value = false; } }, '取消'),
          h('button', { type: 'button', class: 'btn primary', id: 'saveBtn', onClick: () => { saveClicks += 1; } }, '保存'),
        ],
      },
    );
  },
});

let saveClicks = 0;
const app = createApp(DialogHost);
app.mount(mountHost);
await nextTick();

// 初始关闭时不渲染遮罩
assert.equal(modalRoot.children.length, 0);
assert.equal(appEl.hasAttribute('inert'), false);

// 打开弹窗：挂载到 #modalRoot，#app 设为 inert，首行文本框获焦且光标在末尾
open.value = true;
await nextTick();
await nextTick();

assert.equal(modalRoot.children.length, 1);
const mask = modalRoot.children[0];
assert.equal(mask.dataset.modalKey, 'vue-vmodel-test');
assert.equal(mask.style.zIndex, '51');
assert.equal(appEl.hasAttribute('inert'), true, 'opening standalone ModalFrame marks #app inert');

const input = document.getElementById('firstTextInput');
assert.equal(document.activeElement, input, 'first text input receives initial focus');
assert.equal(input.selectionStart, 3);

// 单行输入框按 Enter 触发主按钮；textarea 按 Enter 不提交，Cmd/Ctrl+Enter 才提交
input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
assert.equal(saveClicks, 1);
const area = document.getElementById('noteArea');
area.focus();
area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
assert.equal(saveClicks, 1);
area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
assert.equal(saveClicks, 2);

// Tab 在弹窗内循环
const saveBtn = document.getElementById('saveBtn');
saveBtn.focus();
saveBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
assert.equal(document.activeElement, document.getElementById('extraHeadBtn'));

// 从弹窗内拖到遮罩松手不能误关闭；真正点击遮罩受 guard 拦截
input.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
mask.dispatchEvent(new MouseEvent('click', { bubbles: true }));
await nextTick();
assert.equal(open.value, true, 'drag from inside modal to backdrop does not close');

mask.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
mask.dispatchEvent(new MouseEvent('click', { bubbles: true }));
await nextTick();
assert.equal(open.value, true, 'guard=false prevents backdrop close');

// 上层再叠一个命令式 confirmDialog（验证与 modal.ts 互操作与单重挂载）
let confirmedPromise;
saveBtn.focus();
confirmedPromise = confirmDialog({ title: '二次确认', message: '确认保存吗？', danger: true });
await nextTick();

assert.equal(modalRoot.children.length, 2);
const topMask = modalRoot.children[1];
assert.equal(mask.hasAttribute('inert'), true, 'lower standalone modal becomes inert');
assert.equal(topMask.style.zIndex, '52');
// confirmDialog 直接将 ConfirmDialog 渲染到 .modal-body，无多余包装 div
const confirmMsg = topMask.querySelector('.modal-body > p.confirm-message');
assert.ok(confirmMsg && confirmMsg.textContent === '确认保存吗？', 'confirmDialog renders directly inside .modal-body without wrapper div');

// 危险操作默认聚焦取消按钮
const confirmCancel = topMask.querySelector('.modal-foot button.ghost');
assert.equal(document.activeElement, confirmCancel);
confirmCancel.click();
const confirmed = await confirmedPromise;
assert.equal(confirmed, false);
assert.equal(modalRoot.children.length, 1);
assert.equal(mask.hasAttribute('inert'), false, 'lower modal becomes interactive again');
assert.equal(document.activeElement, saveBtn, 'closing top modal restores focus to trigger inside lower modal');

// 放行 guard 后按 Escape 关闭 v-model 弹窗并归还焦点给 openerBtn
allowClose.value = true;
mask.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
await nextTick();
await nextTick();

assert.equal(open.value, false);
assert.equal(closedCount.value, 1);
assert.equal(modalRoot.children.length, 0);
assert.equal(appEl.hasAttribute('inert'), false);
assert.equal(document.activeElement, openerBtn, 'closing standalone ModalFrame restores focus to opener');

// openOnce 也应直接挂载 ModalLoadingBody 且不重复打开同 key
let pendingSawDirectBody = false;
const openResult = await openOnce('loading-key', async (pending) => {
  pendingSawDirectBody = Boolean(pending.body.querySelector(':scope > .modal-loading'));
  const dup = await openOnce('loading-key', async () => 'dup');
  assert.equal(dup, undefined);
  return 'done';
}, '加载中', { wide: true });
assert.equal(openResult, 'done');
assert.equal(pendingSawDirectBody, true);
assert.equal(modalRoot.children.length, 0);

// 3. v-model:open 语法 + 弹窗内嵌套 SelectField（Escape 先关下拉再关弹窗）
const modalOpen = ref(true);
const innerChoice = ref('x');
const nestedHost = document.createElement('div');
document.body.appendChild(nestedHost);
const nestedApp = createApp(defineComponent({
  setup() {
    return () => h(
      ModalFrame,
      {
        open: modalOpen.value,
        'onUpdate:open': (v) => { modalOpen.value = v; },
        title: '嵌套下拉弹窗',
      },
      {
        default: () => h(SelectField, {
          id: 'modalInnerSelect',
          modelValue: innerChoice.value,
          'onUpdate:modelValue': (v) => { innerChoice.value = v; },
          options: [
            { value: 'x', label: '选项 X' },
            { value: 'y', label: '选项 Y' },
          ],
          ariaLabel: '内部选择',
        }),
      },
    );
  },
}));
nestedApp.mount(nestedHost);
await nextTick();
await nextTick();

assert.equal(modalRoot.children.length, 1);
const innerTrigger = document.getElementById('modalInnerSelect');
assert.ok(innerTrigger);
innerTrigger.focus();
innerTrigger.click();
await nextTick();

const sharedMenu = document.getElementById('selectMenu');
assert.equal(sharedMenu.hidden, false);
assert.ok(Number(sharedMenu.style.zIndex) >= 400);

// 第一次按 Escape 只关闭下拉浮层并归还焦点给触发器，弹窗保持打开
innerTrigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
await nextTick();
assert.equal(sharedMenu.hidden, true);
assert.equal(modalOpen.value, true);
assert.equal(document.activeElement, innerTrigger);

// 第二次按 Escape 关闭 v-model:open 弹窗
innerTrigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
await nextTick();
await nextTick();
assert.equal(modalOpen.value, false);
assert.equal(modalRoot.children.length, 0);

nestedApp.unmount();
nestedHost.remove();
app.unmount();
mountHost.remove();
return { ok: true, saveClicks, closedCount: closedCount.value };
""", with_app_modal=True)
    assert data["ok"] is True
    assert data["saveClicks"] == 2
    assert data["closedCount"] == 1
