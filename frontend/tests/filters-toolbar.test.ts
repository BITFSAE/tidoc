import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import App from '@/App.vue';
import { railwayBarState } from '@/railway/state';
import { RailwayUI } from '@/railway-ui';
import { filterOptionsState } from '@/workspace/startup';
import { hubStore } from '@/hub/state';
import { currentFilters } from '@/workspace/filters';
import { batchState, filterState } from '@/workspace/state';
import {
  flush,
  makeBatch,
  makeEntry,
  mountComponent,
  resetBridge,
  resetDom,
  resetWorkspaceState,
} from './support/testUtils';

async function openSelectOptions(triggerSelector: string): Promise<string[]> {
  const trigger = document.querySelector(triggerSelector) as HTMLButtonElement | null;
  assert.ok(trigger, `missing trigger ${triggerSelector}`);
  trigger.click();
  await flush();
  const menu = document.querySelector('#selectMenu:not([hidden])') as HTMLElement | null;
  assert.ok(menu, `menu did not open for ${triggerSelector}`);
  const values = [...menu.querySelectorAll<HTMLElement>('[role="option"]')].map((el) =>
    decodeURIComponent(el.dataset.value || ''),
  );
  trigger.click();
  await flush();
  return values;
}

async function chooseSelectOption(triggerSelector: string, value: string): Promise<void> {
  const trigger = document.querySelector(triggerSelector) as HTMLButtonElement | null;
  assert.ok(trigger, `missing trigger ${triggerSelector}`);
  trigger.click();
  await flush();
  const option = document.querySelector(
    `#selectMenu:not([hidden]) [role="option"][data-value="${encodeURIComponent(value)}"]`,
  ) as HTMLElement | null;
  assert.ok(option, `missing option ${value} for ${triggerSelector}`);
  option.click();
  await flush(4);
}

describe('FilterToolbar 筛选面板、关键字防抖与键盘切换', () => {
  beforeEach(() => {
    resetDom();
    resetWorkspaceState();
    railwayBarState.invoiceType = '';
    RailwayUI.clearConditions();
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
    railwayBarState.invoiceType = '';
    RailwayUI.clearConditions();
  });

  it('审核筛选随共享范围变化，切到本地批次清除审核条件并保留关键词', async t => {
    const connected = hubStore.state.connected;
    t.after(() => { hubStore.state.connected = connected; });
    hubStore.state.connected = true;
    batchState.batches = [makeBatch({ id: 'local' }), makeBatch({ id: 'shared' })];
    hubStore.batchLinks.shared = { space_id: 'team' };
    t.after(() => { delete hubStore.batchLinks.shared; });
    mountComponent(App, {}, document.getElementById('app') as HTMLElement);
    const visible = () => !document.querySelector('#hubReviewChip')!.classList.contains('hidden');
    assert.ok(visible());
    batchState.batchFilter = 'shared';
    filterState.keyword = '材料';
    filterState.reviewFilter = 'updated';
    filterState.quickView = 'hub_updated';
    assert.equal(currentFilters().hub_review_state, 'updated');
    batchState.batchFilter = 'local';
    await flush();
    assert.equal(visible(), false);
    assert.equal(currentFilters().hub_review_state, undefined);
    assert.equal(filterState.reviewFilter, '');
    assert.equal(filterState.quickView, 'all');
    assert.equal(filterState.keyword, '材料');
    batchState.batchFilter = 'unbatched';
    await flush();
    assert.equal(visible(), false);
    batchState.batchFilter = 'shared';
    await flush();
    assert.ok(visible());
    hubStore.state.connected = false;
    await flush();
    assert.equal(visible(), false);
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

    filterState.amountMin = '100.00';
    filterState.checkFilter = 'blocked';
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

    assert.equal(filterState.keyword, '碳纤维');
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
    assert.equal(filterState.keyword, '');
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

    const sortDirBtn = document.querySelector('#sortDirBtn') as HTMLButtonElement;
    await chooseSelectOption('#sortSelect', 'seller');

    assert.equal(filterState.sortField, 'seller');
    assert.equal(filterState.sortDir, 'asc');
    assert.equal(document.querySelector('#sortSelect')?.textContent?.trim(), '销售方');
    assert.equal(localStorage.getItem('tidoc.view.sort'), 'seller');

    sortDirBtn.click();
    await flush(4);
    assert.equal(filterState.sortDir, 'desc');

    const allPreset = document.querySelector('#viewPresets [data-view="all"]') as HTMLButtonElement;
    allPreset.focus();
    allPreset.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await flush(4);

    assert.equal(filterState.quickView, 'incomplete');
    assert.equal(
      document.querySelector('#viewPresets [data-view="incomplete"]')?.classList.contains('active'),
      true,
    );
    assert.ok(bridge.callsFor('list_entries').length >= 3);
  });

  it('SelectField 响应铁路条件、分组切换与高级筛选可选值', async () => {
    const railEntry = makeEntry({
      id: 'rail-1',
      invoice_type: 'railway',
      railway: {
        passenger_name: '示例旅客',
        departure_station: '合肥南',
        arrival_station: '北京南',
        travel_date: '2026-11-23',
        business_type: 'sale',
      },
    } as unknown as Record<string, unknown>);
    const bridge = resetBridge({
      list_entries: () => [railEntry],
      scope_filter_options: () => ({
        has_railway: true,
        has_general: true,
        business_types: ['sale'],
      }),
      railway_filter_options: () => ({
        has_railway: true,
        has_general: true,
        passenger_names: ['示例旅客'],
        departure_stations: ['合肥南'],
        arrival_stations: ['北京南'],
      }),
      list_batches: () => [],
    });

    mountComponent(App, {}, document.getElementById('app') as HTMLElement);
    await RailwayUI.refreshOptions(() => true);
    RailwayUI.syncView([railEntry]);
    await flush();

    assert.deepEqual(await openSelectOptions('#entryGroupSelect'), [
      'none',
      'title',
      'profile',
      'tag',
      'passenger',
      'corridor',
    ]);
    await chooseSelectOption('#entryGroupSelect', 'passenger');
    assert.equal(filterState.groupBy, 'passenger');
    assert.equal(document.querySelector('#entryGroupSelect')?.textContent?.trim(), '乘车人');

    await chooseSelectOption('#filterInvoiceType', 'railway');
    assert.equal(railwayBarState.invoiceType, 'railway');
    assert.equal(document.querySelector('#railwayFilters')?.classList.contains('hidden'), false);

    await chooseSelectOption('#filterPassenger', '示例旅客');
    const lastCall = bridge.callsFor('list_entries').at(-1);
    assert.equal((lastCall?.args[0] as Record<string, unknown>).passenger_name, '示例旅客');

    await chooseSelectOption('#filterInvoiceType', 'general');
    assert.equal(railwayBarState.values.filterPassenger, '');
    assert.equal(filterState.groupBy, 'none');

    filterOptionsState.checkAllowed = ['pass'];
    await flush();
    assert.deepEqual(await openSelectOptions('#filterCheck'), ['', 'pass']);
    await chooseSelectOption('#filterCheck', 'pass');
    assert.equal(filterState.checkFilter, 'pass');
  });
});
