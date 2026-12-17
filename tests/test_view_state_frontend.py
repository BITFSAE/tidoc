"""View state defaults and restart restoration, using the real frontend in Node."""

from tests.test_selection_performance import run_selection


PRELUDE = r"""
globalThis.prefs = new Map();
globalThis.mockProfiles = [];
globalThis.localStorage = {
  getItem: key => (prefs.has(key) ? prefs.get(key) : null),
  setItem: (key, value) => { prefs.set(key, String(value)); },
  removeItem: key => { prefs.delete(key); },
};
globalThis.Api = {
  appPreference: async (key, fallback = '') => (prefs.has(key) ? prefs.get(key) : (fallback || '')),
  setAppPreference: async (key, value) => { prefs.set(key, String(value)); return {key, value}; },
  listProfiles: async () => mockProfiles.map(profile => ({...profile})),
};
document.querySelectorAll = () => [];
document.getElementById = id => document.querySelector('#' + id);
"""


SETUP = r"""
renderEntries = () => {};
renderBatchFolders = () => {};
syncFilterControlStates = () => {};
profileState.multiClaimantMode = true;
"""


def test_multiple_profiles_default_to_profile_grouping_and_fall_back_when_one_is_left():
    run_selection(SETUP + r"""
(async () => {
  mockProfiles.push({id: 'p1', name: '甲', reviewer: '', is_default: true});
  await loadViewPreferences();
  await loadProfiles();
  assert.equal(filterState.groupBy, 'none');
  assert.equal(filterState.groupByExplicit, false);

  // 从 1 个加到 2 个报账人：未显式选过分组时默认按报账人分组，且不写成用户选择。
  mockProfiles.push({id: 'p2', name: '乙', reviewer: '', is_default: false});
  await loadProfiles();
  assert.equal(filterState.groupBy, 'profile');
  assert.equal(filterState.groupByExplicit, false);
  assert.ok(!prefs.has('tidoc.view.groupBy'));
  assert.ok(!prefs.has('tidoc.view.groupByExplicit'));

  // 删回 1 个报账人：按报账人分组回退为不分组。
  mockProfiles.pop();
  await loadProfiles();
  assert.equal(filterState.groupBy, 'none');
})().catch(e => {console.error(e); process.exitCode = 1;});
""", prelude=PRELUDE)


def test_explicit_grouping_choice_survives_restart_and_is_not_overridden():
    run_selection(SETUP + r"""
(async () => {
  prefs.set('tidoc.view.groupBy', 'none');
  prefs.set('tidoc.view.groupByExplicit', '1');
  mockProfiles.push({id: 'p1', name: '甲', reviewer: '', is_default: true});
  mockProfiles.push({id: 'p2', name: '乙', reviewer: '', is_default: false});
  await loadViewPreferences();
  await loadProfiles();
  assert.equal(filterState.groupBy, 'none');

  setEntryGrouping('tag');
  await flushViewPreferences();
  assert.equal(prefs.get('tidoc.view.groupBy'), 'tag');
  assert.equal(prefs.get('tidoc.view.groupByExplicit'), '1');

  setEntryGrouping('profile');
  setEntryGrouping('none');
  await flushViewPreferences();
  assert.equal(prefs.get('tidoc.view.groupBy'), 'none');

  // 重启后先恢复保存的选择，再由报账人数量校准时也不改回默认分组。
  filterState.groupBy = 'profile';
  filterState.groupByExplicit = false;
  await loadViewPreferences();
  await loadProfiles();
  assert.equal(filterState.groupBy, 'none');
})().catch(e => {console.error(e); process.exitCode = 1;});
""", prelude=PRELUDE)


def test_restart_restores_batch_grouping_and_sort_and_drops_deleted_batch():
    run_selection(SETUP + r"""
(async () => {
  prefs.set('tidoc.view.batchFilter', 'b1');
  prefs.set('tidoc.view.groupBy', 'tag');
  prefs.set('tidoc.view.groupByExplicit', '1');
  prefs.set('tidoc.view.sort', 'amount');
  prefs.set('tidoc.view.sortDir', 'asc');
  mockProfiles.push({id: 'p1', name: '甲', reviewer: '', is_default: true});
  mockProfiles.push({id: 'p2', name: '乙', reviewer: '', is_default: false});

  await loadViewPreferences();
  assert.equal(batchState.batchFilter, 'b1');
  assert.equal(filterState.groupBy, 'tag');
  assert.equal(document.querySelector('#sortSelect').value, 'amount');
  assert.equal(filterState.sortDir, 'asc');
  await loadProfiles();
  assert.equal(filterState.groupBy, 'tag');

  // 上次查看的批次已被删除时，回到全部条目并清掉保存的批次。
  batchState.batches = [{id: 'b2'}];
  assert.equal(validateRestoredBatchFilter(), true);
  assert.equal(batchState.batchFilter, '');
  await flushViewPreferences();
  assert.equal(prefs.get('tidoc.view.batchFilter'), '');
})().catch(e => {console.error(e); process.exitCode = 1;});
""", prelude=PRELUDE)


def test_restored_special_scopes_stay_and_unavailable_grouping_and_sort_fall_back():
    run_selection(SETUP + r"""
(async () => {
  prefs.set('tidoc.view.batchFilter', 'unbatched');
  prefs.set('tidoc.view.groupBy', 'passenger');
  prefs.set('tidoc.view.groupByExplicit', '1');
  prefs.set('tidoc.view.sort', 'travel_date');
  prefs.set('tidoc.view.sortDir', 'asc');
  await loadViewPreferences();
  // 没有铁路模块时「乘车人」分组退回不分组；排序仍按保存值恢复，由列表逻辑决定是否可用。
  assert.equal(filterState.groupBy, 'none');
  assert.equal(document.querySelector('#sortSelect').value, 'travel_date');
  assert.equal(filterState.sortDir, 'asc');

  // 「未进批次」「已归档」不是批次 id，不因批次列表里找不到而清除。
  batchState.batches = [];
  assert.equal(validateRestoredBatchFilter(), false);
  assert.equal(batchState.batchFilter, 'unbatched');
  prefs.set('tidoc.view.batchFilter', 'archived');
  await loadViewPreferences();
  assert.equal(validateRestoredBatchFilter(), false);
  assert.equal(batchState.batchFilter, 'archived');

  // 没有保存方向时按字段常用的方向恢复。
  prefs.set('tidoc.view.sort', 'seller');
  prefs.delete('tidoc.view.sortDir');
  await loadViewPreferences();
  assert.equal(filterState.sortDir, 'asc');
})().catch(e => {console.error(e); process.exitCode = 1;});
""", prelude=PRELUDE)
