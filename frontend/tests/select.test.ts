import assert from 'node:assert/strict';
import { beforeEach, it } from 'node:test';
import { createApp, defineComponent, h, nextTick, ref } from 'vue';
import SelectField from '@/select/SelectField.vue';
import type { SelectOptionItem } from '@/select/types';
import { disposeMenuIfIdle } from '@/select/controller';
import { mountVue } from '@/mount';
import { resetDom } from './support/testUtils';

beforeEach(resetDom);

it('下拉框键盘选择、焦点、禁用与共享菜单互斥', async () => {
  const appEl = document.getElementById('app')!;

  const outsideBtn = document.createElement('button');
  outsideBtn.textContent = '外部按钮';
  appEl.appendChild(outsideBtn);

  // 直接挂载 v-model 组件
  const vueHost = document.createElement('div');
  appEl.appendChild(vueHost);

  const changes: string[] = [];
  const selected = ref('b');
  const disabled = ref(false);
  const hidden = ref(false);
  const options = ref([
    { value: 'a', label: 'Alpha 抬头' },
    { value: 'b', label: 'Beta 抬头' },
    { value: 'd', label: 'Disabled 选项', disabled: true },
    { value: 'c', label: 'Charlie 抬头' },
  ]);

  const fieldRef = ref<InstanceType<typeof SelectField>>();
  const Parent = defineComponent({
    setup() {
      return () => h(SelectField, {
        ref: fieldRef,
        id: 'vueClaimantSelect',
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

  const fieldSpan = vueHost.querySelector<HTMLElement>('.select-field')!;
  assert.ok(fieldSpan, 'SelectField renders .select-field directly');
  assert.equal(vueHost.querySelector('select'), null, 'SelectField does not mount a hidden native <select>');
  assert.equal(fieldSpan.classList.contains('is-block'), true);
  assert.equal(fieldSpan.style.padding, '', 'wrapper spacing is controlled by the stylesheet');

  const trigger = document.getElementById('vueClaimantSelect')!;
  assert.ok(trigger && trigger.classList.contains('select-trigger'));
  assert.equal(trigger.getAttribute('aria-haspopup'), 'listbox');
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(trigger.getAttribute('aria-label'), '报账抬头');
  assert.equal(trigger.querySelector('[data-select-value]')!.textContent, 'Beta 抬头');

  assert.equal(trigger.getAttribute('title'), null, 'title is omitted when not supplied');
  assert.equal(fieldSpan.getAttribute('title'), null);

  // 点击打开浮层菜单
  trigger.focus();
  trigger.click();
  await nextTick();

  const menu = document.getElementById('selectMenu')!;
  assert.ok(menu && menu.parentElement === document.body);
  assert.equal(menu.hidden, false);
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  assert.equal(trigger.getAttribute('aria-controls'), 'selectMenu');

  const menuOptions = [...menu.querySelectorAll<HTMLElement>('.select-menu-option')];
  assert.equal(menuOptions.length, 4);
  assert.equal(menuOptions[1].classList.contains('is-selected'), true);
  assert.equal(menuOptions[1].classList.contains('is-active'), true);
  assert.equal(menuOptions[2].getAttribute('aria-disabled'), 'true');
  assert.equal(menuOptions[0].getAttribute('data-tooltip'), null);
  assert.equal(menuOptions[0].querySelector('.select-menu-label')!.getAttribute('data-tooltip-overflow'), 'Alpha 抬头');
  assert.equal(menuOptions[0].querySelector('.select-menu-label')!.getAttribute('title'), null);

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
  assert.equal(trigger.querySelector('[data-select-value]')!.textContent, 'Charlie 抬头');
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
  const secondTrigger = document.getElementById('secondSelect')!;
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
  assert.deepEqual([...menu.querySelectorAll<HTMLElement>('.select-menu-option')].map((el) => el.textContent), ['按日期', '按金额']);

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
  fieldRef.value!.focus();
  assert.equal(document.activeElement, trigger);
  vueApp.unmount();
  disposeMenuIfIdle();
});

it('下拉框提示、键盘边界与动态更新', async () => {
  const appEl = document.getElementById('app')!;
  const outsideBtn = document.createElement('button');
  outsideBtn.textContent = '外部';
  appEl.appendChild(outsideBtn);

  const host = document.createElement('div');
  appEl.appendChild(host);

  const value = ref('pending');
  const opts = ref<SelectOptionItem[]>([
    { value: 'first_dis', label: '首项禁用', disabled: true },
    { value: 'pending', label: '待审核', title: '尚未审核' },
    { value: 'locked', label: '已审核', title: '已审核通过并锁定' },
    { value: 'last_dis', label: '末项禁用', disabled: true },
  ]);

  const mounted = mountVue(host, defineComponent({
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
  const fieldSpan = host.querySelector<HTMLElement>('.select-field')!;
  const trigger = document.getElementById('titledSelect')!;
  assert.equal(fieldSpan.getAttribute('title'), null, 'title moves to trigger instead of wrapper');
  assert.equal(trigger.getAttribute('title'), '筛选审核状态');

  trigger.focus();
  trigger.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
  await nextTick();

  const menu = document.getElementById('selectMenu')!;
  assert.equal(menu.hidden, false);
  let items = [...menu.querySelectorAll<HTMLElement>('.select-menu-option')];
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
  items = [...menu.querySelectorAll<HTMLElement>('.select-menu-option')];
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
  disposeMenuIfIdle();
  assert.equal(document.getElementById('selectMenu'), null);
});
