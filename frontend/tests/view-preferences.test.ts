import { nextTick } from 'vue';
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import App from '@/App.vue';
import { RailwayUI } from '@/railway-ui';
import { batchState, filterState, profileState } from '@/workspace/state';
import { currentFilters, dateRangeOf, SORT_DEFAULT_DIR } from '@/workspace/filters';
import { setEntryGrouping } from '@/workspace/viewFilters';
import { validateRestoredBatchFilter } from '@/workspace/batches';
import { flushViewPreferences, loadViewPreferences, loadProfiles } from '@/workspace/startup';
import { makeBatch, makeProfile, mountComponent, resetBridge, resetDom, resetWorkspaceState } from './support/testUtils';

describe('重新打开工作区', () => {
  const saved = new Map<string, string>();
  const profiles = [makeProfile()];
  const second = makeProfile({ id: 'p2', name: '乙', is_default: false });

  beforeEach(() => {
    resetDom();
    resetWorkspaceState();
    saved.clear();
    profiles.splice(1);
    profileState.multiClaimantMode = true;
    resetBridge({
      app_preference: (key, fallback) => saved.get(String(key)) ?? fallback,
      set_app_preference: (key, value) => saved.set(String(key), String(value)),
      list_profiles: () => [...profiles],
      railway_filter_options: () => ({ has_railway: false }),
    });
  });

  it('排序方向和按钮说明随字段变化，日期范围按本机日历计算', async () => {
    const { host } = mountComponent(App, {}, document.getElementById('app')!);
    const button = host.querySelector('#sortDirBtn')!;
    filterState.sortField = 'seller';
    filterState.sortDir = SORT_DEFAULT_DIR.seller;
    await nextTick();
    assert.equal(currentFilters().sort, 'seller');
    assert.equal(currentFilters().sort_dir, 'asc');
    assert.equal(button.getAttribute('aria-label'), '按名称正序');
    filterState.sortField = 'amount';
    await nextTick();
    assert.equal(currentFilters().sort_dir, 'asc');
    assert.equal(button.getAttribute('aria-label'), '从低到高');
    filterState.sortField = 'updated';
    assert.equal(currentFilters().sort, 'updated');
    const today = new Date(2026, 0, 15);
    assert.deepEqual(dateRangeOf('this_month', today), ['2026-01-01', '2026-01-31']);
    assert.deepEqual(dateRangeOf('last_month', today), ['2025-12-01', '2025-12-31']);
    assert.deepEqual(dateRangeOf('this_year', today), ['2026-01-01', '2026-12-31']);
  });

  it('报账人数跨过两人时切换默认分组，不覆盖偏好', async () => {
    await loadViewPreferences();
    await loadProfiles();
    assert.equal(filterState.groupBy, 'none');
    profiles.push(second);
    await loadProfiles();
    assert.equal(filterState.groupBy, 'profile');
    assert.equal(filterState.groupByExplicit, false);
    assert.ok(!saved.has('tidoc.view.groupBy') && !saved.has('tidoc.view.groupByExplicit'));
    profiles.pop();
    await loadProfiles();
    assert.equal(filterState.groupBy, 'none');
  });

  it('保留手动选择的分组和取消分组操作', async () => {
    mountComponent(App, {}, document.getElementById('app')!);
    profiles.push(second);
    for (const mode of ['tag', 'profile', 'none']) {
      setEntryGrouping(mode);
      await flushViewPreferences();
      assert.equal(saved.get('tidoc.view.groupBy'), mode);
      assert.equal(saved.get('tidoc.view.groupByExplicit'), '1');
      resetWorkspaceState();
      await loadViewPreferences();
      await loadProfiles();
      assert.equal(filterState.groupBy, mode);
    }
  });

  it('恢复批次、分组和排序，已删除的批次回到全部条目', async () => {
    saved.set('tidoc.view.batchFilter', 'b1');
    saved.set('tidoc.view.groupBy', 'tag');
    saved.set('tidoc.view.groupByExplicit', '1');
    saved.set('tidoc.view.sort', 'amount');
    saved.set('tidoc.view.sortDir', 'asc');
    await loadViewPreferences();
    await loadProfiles();
    assert.equal(batchState.batchFilter, 'b1');
    assert.equal(filterState.groupBy, 'tag');
    assert.equal(filterState.sortField, 'amount');
    assert.equal(filterState.sortDir, 'asc');
    batchState.batches = [makeBatch({ id: 'b2' })];
    assert.ok(validateRestoredBatchFilter());
    assert.equal(batchState.batchFilter, '');
    await flushViewPreferences();
    assert.equal(saved.get('tidoc.view.batchFilter'), '');
  });

  it('保留特殊范围，范围内无客票时取消铁路分组和乘车时间排序', async () => {
    saved.set('tidoc.view.groupBy', 'passenger');
    saved.set('tidoc.view.groupByExplicit', '1');
    saved.set('tidoc.view.sort', 'travel_date');
    saved.set('tidoc.view.sortDir', 'asc');
    for (const scope of ['unbatched', 'archived']) {
      saved.set('tidoc.view.batchFilter', scope);
      await loadViewPreferences();
      assert.equal(validateRestoredBatchFilter(), false);
      assert.equal(batchState.batchFilter, scope);
      assert.equal(filterState.groupBy, 'passenger');
      assert.equal(filterState.sortField, 'travel_date');
      assert.equal(filterState.sortDir, 'asc');
      await RailwayUI.refreshOptions(() => true);
      assert.equal(filterState.groupBy, 'none');
      assert.equal(filterState.sortField, 'updated');
      assert.equal(filterState.sortDir, 'desc');
    }
    saved.set('tidoc.view.sort', 'seller');
    saved.delete('tidoc.view.sortDir');
    await loadViewPreferences();
    assert.equal(filterState.sortDir, 'asc');
  });
});
