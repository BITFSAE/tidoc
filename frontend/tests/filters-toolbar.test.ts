import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import App from '@/App.vue';
import { State } from '@/workspace/state';
import {
  flush,
  mountComponent,
  resetBridge,
  resetDom,
  resetWorkspaceState,
} from './support/testUtils';

describe('FilterToolbar 筛选面板、关键字防抖与键盘切换', () => {
  beforeEach(() => {
    resetDom();
    resetWorkspaceState();
    resetBridge({
      list_entries: () => [],
      scope_filter_options: () => ({}),
      railway_filter_options: () => ({}),
      list_batches: () => [],
    });
  });

  afterEach(() => {
    resetDom();
    resetWorkspaceState();
  });

  it('高级筛选折叠面板与过滤状态徽标响应式更新', async () => {
    mountComponent(App, {}, document.getElementById('app') as HTMLElement);

    const toggleBtn = document.querySelector('#advancedToggle') as HTMLButtonElement;
    const panel = document.querySelector('#advancedPanel') as HTMLElement;

    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(panel.classList.contains('hidden'), true);
    assert.equal(toggleBtn.classList.contains('is-filtered'), false);

    toggleBtn.click();
    await flush();
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
    assert.equal(panel.classList.contains('hidden'), false);

    State.amountMin = '100.00';
    State.checkFilter = 'blocked';
    await flush();
    assert.equal(toggleBtn.classList.contains('is-filtered'), true);
    assert.equal(
      (document.querySelector('#filterAmountMin')?.closest('.adv-field') as HTMLElement).classList.contains('is-filtered'),
      true,
    );
    assert.equal(
      (document.querySelector('#filterCheck')?.closest('.adv-field') as HTMLElement).classList.contains('is-filtered'),
      true,
    );
  });

  it('关键字输入与 Enter 立即触发查询，清除按钮重置关键字并刷新', async () => {
    const bridge = resetBridge({
      list_entries: () => [],
      scope_filter_options: () => ({}),
      railway_filter_options: () => ({}),
      list_batches: () => [],
    });

    mountComponent(App, {}, document.getElementById('app') as HTMLElement);

    const searchInput = document.querySelector('#filterKeyword') as HTMLInputElement;
    const clearBtn = document.querySelector('#searchClear') as HTMLButtonElement;
    const kbdHint = document.querySelector('#searchKbd') as HTMLElement;

    assert.equal(clearBtn.classList.contains('hidden'), true);
    assert.equal(kbdHint.hidden, false);

    searchInput.value = '碳纤维';
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();

    assert.equal(State.keyword, '碳纤维');
    assert.equal(clearBtn.classList.contains('hidden'), false);
    assert.equal(kbdHint.hidden, true);

    // 按 Enter 取消防抖等待并立即发送查询
    searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush(4);
    const listCalls = bridge.callsFor('list_entries');
    assert.equal(listCalls.length, 1);
    assert.equal((listCalls[0].args[0] as Record<string, unknown>).keyword, '碳纤维');

    clearBtn.click();
    await flush(4);
    assert.equal(State.keyword, '');
    assert.equal(bridge.callsFor('list_entries').length, 2);
  });

  it('排序切换、方向反转与预设视图方向键步进', async () => {
    const bridge = resetBridge({
      list_entries: () => [],
      scope_filter_options: () => ({}),
      railway_filter_options: () => ({}),
      list_batches: () => [],
    });

    mountComponent(App, {}, document.getElementById('app') as HTMLElement);

    const sortSelect = document.querySelector('#sortSelect') as HTMLSelectElement;
    const sortDirBtn = document.querySelector('#sortDirBtn') as HTMLButtonElement;

    sortSelect.value = 'seller';
    sortSelect.dispatchEvent(new Event('change', { bubbles: true }));
    await flush(4);

    assert.equal(State.sortField, 'seller');
    assert.equal(State.sortDir, 'asc');
    assert.equal(localStorage.getItem('tidoc.view.sort'), 'seller');

    sortDirBtn.click();
    await flush(4);
    assert.equal(State.sortDir, 'desc');

    const allPreset = document.querySelector('#viewPresets [data-view="all"]') as HTMLButtonElement;
    allPreset.focus();
    allPreset.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await flush(4);

    assert.equal(State.quickView, 'incomplete');
    assert.equal(
      document.querySelector('#viewPresets [data-view="incomplete"]')?.classList.contains('active'),
      true,
    );
    assert.ok(bridge.callsFor('list_entries').length >= 3);
  });
});
