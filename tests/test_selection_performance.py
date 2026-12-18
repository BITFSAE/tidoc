"""Selection behavior and work bounds, using the real frontend in Node."""

from tests.frontend_helper import FRONTEND_SRC, run_node_script


SOURCE = FRONTEND_SRC / "app.ts"


def run_selection(script, *, railway=False, prelude=""):
    harness = r"""
const path = require('node:path'), assert = require('node:assert/strict');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);
let selectionReads = 0;
let origCreateElement = null;
function makeNode(id = '') {
  const node = origCreateElement('div');
  node.dataset.entryId = id;
  node.disabled = false;
  node.tabIndex = -1;
  const origContains = node.classList.contains.bind(node.classList);
  Object.defineProperty(node.classList, 'contains', {
    configurable: true,
    value(name) {
      if (name === 'selected') selectionReads++;
      return origContains(name);
    },
  });
  const origNodeQS = node.querySelector.bind(node);
  node.querySelector = (sel) => {
    try {
      const found = origNodeQS(sel);
      if (found) return found;
    } catch {}
    return (node.label ??= makeNode());
  };
  return node;
}
const ctx = createTsSandbox({
  assert,
  makeNode,
  resetReads: () => { selectionReads = 0; },
  readCount: () => selectionReads,
}, { prelude: process.argv[4] || '' });
const doc = ctx.sandbox.document;
origCreateElement = doc.createElement.bind(doc);
const controls = new Map();
const origDocQS = doc.querySelector.bind(doc);
doc.querySelector = (selector) => {
  try {
    const real = origDocQS(selector);
    if (real) return real;
  } catch {}
  if (!controls.has(selector)) controls.set(selector, makeNode());
  return controls.get(selector);
};
const lookupId = doc.getElementById.bind(doc);
doc.getElementById = id => lookupId(id) ?? doc.querySelector('#' + id);
for (const name of ['qr-ticket.ts', 'bindle-ui.ts', 'payment-ai-ui.ts', ...(process.argv[3] === 'railway' ? ['railway-ui.ts'] : []), 'app.ts']) {
  ctx.loadTsFile(path.join(FRONTEND_SRC, name));
}
ctx.run(`
  entryState.entries = Array.from({length: 2000}, (_, index) => ({id: 'entry-' + index}));
  entryState.entries.forEach((entry, index) => {
    const card = makeNode(entry.id);
    entryCardNodes.set(entry.id, card);
    entryCardPositions.set(entry.id, index);
    entryCardOrder.push(card);
  });
`, '<setup>');
ctx.sandbox.loadComponent = name => ctx.loadSubModule(path.join(FRONTEND_SRC, name + '.vue')).default;
ctx.run(`
  function observeDialogs(onOpen) {
    const open = modal;
    modal = options => {
      const api = open(options);
      onOpen({ ...options, ...api });
      return api;
    };
  }
  function renderTestCard(entry) {
    entryState.entries = [entry];
    const summary = updateListSummary, suggest = updateOcrSuggestBar;
    try {
      updateListSummary = updateOcrSuggestBar = () => {};
      renderEntries();
      return entryCardNodes.get(entry.id);
    } finally {
      updateListSummary = summary;
      updateOcrSuggestBar = suggest;
    }
  }
`, '<card fixture>');
ctx.run(process.argv[2], '<test>');
"""
    result = run_node_script(harness, script, "railway" if railway else "", prelude, check=False)
    assert result.returncode == 0, result.stderr


def test_clear_selection_scales_with_selected_cards_and_drops_hidden_selections():
    run_selection(r"""
(async () => {
globalThis.HubUI = { batchReviewAvailable: () => false };
Vue.createApp(loadComponent('workspace/SelectionBar')).mount(document.body.appendChild(document.createElement('div')));
selectEntryFromCard('entry-7', false);
selectEntryFromCard('entry-1500', false);
selectionState.selected.add('filtered-out');
resetReads();
clearEntrySelection();
assert.equal(selectionState.selected.size, 0);
assert.equal(selectionState.lastSelectedId, null);
assert.equal(readCount(), 2);  // The other 1998 cards are untouched.
for (const id of ['entry-7', 'entry-1500']) {
  assert.equal(entryCardNodes.get(id).getAttribute('aria-selected'), 'false');
}
await Vue.nextTick();
assert.equal(document.querySelector('#selCount').textContent, '选择条目');
})().catch(e => {console.error(e); process.exitCode = 1;});
""")


def test_repeated_select_all_does_not_revisit_cards_and_updates_the_action():
    run_selection(r"""
(async () => {
globalThis.HubUI = { batchReviewAvailable: () => false };
Vue.createApp(loadComponent('workspace/SelectionBar')).mount(document.body.appendChild(document.createElement('div')));
selectionState.selected.add('filtered-out');
selectAllVisible();
assert.equal(selectionState.selected.size, 2001);
assert.equal(selectionState.selected.has('filtered-out'), true);
await Vue.nextTick();
assert.equal(document.querySelector('#selCount').textContent, '已选 2001（筛选外 1）');
assert.equal(document.querySelector('#selectAllBtn span').textContent, '取消全选');
resetReads();
selectAllVisible();
assert.equal(readCount(), 0);
toggleSelectAllVisible();
assert.deepEqual([...selectionState.selected], ['filtered-out']);
clearEntrySelection();
assert.equal(selectionState.selected.size, 0);
await Vue.nextTick();
assert.equal(document.querySelector('#selectAllBtn span').textContent, '全选');
})().catch(e => {console.error(e); process.exitCode = 1;});
""")


def test_range_selection_keeps_group_counts_current_and_handles_a_stale_anchor():
    run_selection(r"""
const group = {button: makeNode(), size: 3, selectedCount: 0};
for (let index = 0; index < 3; index++) entrySelectionGroups.set('entry-' + index, group);
selectEntryFromCard('entry-0', false);
selectEntryFromCard('entry-2', true);
assert.equal(selectionState.selected.size, 3);
assert.equal(group.selectedCount, 3);
assert.equal(group.button.textContent, '✓');
selectEntryFromCard('entry-1', false);
assert.equal(group.selectedCount, 2);
assert.equal(group.button.textContent, '−');
assert.equal(group.button.getAttribute('aria-checked'), 'mixed');
selectionState.lastSelectedId = 'filtered-out';
selectEntryFromCard('entry-1', true);
assert.equal(group.selectedCount, 3);
clearEntrySelection();
assert.equal(group.selectedCount, 0);
assert.equal(group.button.textContent, '');
""")


def test_range_selection_follows_the_visible_card_order_when_grouped():
    run_selection(r"""
// Grouped view: entry-5 is shown right after entry-0, although 1–4 sit between them in the data.
const visible = ['entry-0', 'entry-5', 'entry-1'];
entryCardOrder.length = 0;
entryCardPositions.clear();
visible.forEach((id, index) => {
  entryCardOrder.push(entryCardNodes.get(id));
  entryCardPositions.set(id, index);
});
selectEntryFromCard('entry-0', false);
selectEntryFromCard('entry-5', true);
assert.deepEqual([...selectionState.selected].sort(), ['entry-0', 'entry-5']);
""")


def test_a_slower_earlier_list_refresh_does_not_overwrite_the_latest_one():
    run_selection(r"""
const pending = [];
globalThis.Api = { listEntries: () => new Promise((resolve) => pending.push(resolve)), getBatch: async () => null,
  listBatches: async () => ({batches: [{id: 'batch', stats: {incomplete: pending.length}}]}),
  invoiceRecognitionNotice: async () => ({version: 'test', dismissed: false}) };
refreshTitleOptions = async () => {};
currentFilters = () => ({});
let renders = 0;
renderEntries = () => { renders++; };
renderBatchFolders = () => {};
syncFilterControlStates = () => {};
(async () => {
  filterState.quickView = 'warning';
  const first = refreshEntries();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const second = refreshEntries();
  await new Promise((resolve) => setTimeout(resolve, 0));
  pending[1]([{id: 'new', check_open: ['amount']}]);
  await second;
  pending[0]([{id: 'old', check_open: ['payment']}]);
  await first;
  assert.deepEqual(entryState.entries.map((entry) => entry.id), ['new']);
  assert.equal(filterState.checkCategoryCounts.amount, 1);
  assert.equal(filterState.checkCategoryCounts.payment, undefined);
  assert.equal(renders, 1);
  assert.equal(batchState.batches[0].stats.incomplete, 2);
})().catch((error) => { console.error(error); process.exitCode = 1; });
""")


def test_relist_reuses_cards_and_updates_amounts_and_locks_in_place():
    run_selection(r"""
globalThis.AdapterUI = { cardActions: () => '', settings: () => ({}), bindCardActions() {} };
const entries = [
  { id: 'one', title: '甲', total: '15.00', batches: [{ id: 'b', name: '测试批次' }] },
  { id: 'two', title: '甲', total: '25.00' },
];
entryState.entries = entries;
filterState.groupBy = 'none';
updateListSummary = updateOcrSuggestBar = () => {};
renderEntries();
const first = entryCardNodes.get('one');
const second = entryCardNodes.get('two');
selectEntryFromCard('two', false);
selectionState.selected.clear();
entryState.entries = [...entries].reverse();
renderEntries();
assert.equal(entryCardOrder[0], second);
assert.equal(entryCardOrder[1], first);
assert.equal(second.getAttribute('aria-selected'), 'false');
assert.equal(second.classList.contains('selected'), false);
entries[1].total = '35.00';
batchState.batches = [{id: 'b', name: '测试批次', reimbursement_stage: 'reimbursed'}];
renderEntries();
assert.equal(entryCardNodes.get('one'), first);
assert.equal(entryCardNodes.get('two'), second);
let notice = '';
toast = (message) => { notice = message; };
entryCardNodes.get('one').querySelector('[data-card-action="paid"]').click();
assert.match(notice, /已报销锁定/);
assert.match(entryCardNodes.get('two').textContent, /35\.00/);
entryState.entries = [entries[1]];
renderEntries();
assert.equal(entryCardNodes.has('one'), false);
assert.equal(entryCardOrder.length, 1);
""")


def test_single_card_refresh_patches_in_place_and_keeps_focus_and_group_meta():
    run_selection(r"""
(async () => {
  globalThis.AdapterUI = { cardActions: () => '', settings: () => ({}), bindCardActions() {} };
  document.body.appendChild(document.querySelector('#entryList'));
  const entries = [
    { id: 'a1', title: '甲', total: '10.00', attachments: [], fields: {} },
    { id: 'a2', title: '甲', total: '20.00', attachments: [], fields: {} },
    { id: 'b1', title: '乙', total: '30.00', attachments: [], fields: {} },
  ];
  entryState.entries = entries;
  filterState.groupBy = 'title';
  renderEntries();
  const cardA1 = entryCardNodes.get('a1');
  const cardA2 = entryCardNodes.get('a2');
  const cardB1 = entryCardNodes.get('b1');
  focusEntryCard('a1', false);
  assert.equal(document.activeElement, cardA1);
  assert.match(entrySelectionGroups.get('a1').meta.textContent, /合计 ¥30\.00/);

  // Single-card refresh updates only a1 and its group meta while preserving DOM nodes and focus.
  await refreshEntryCard('a1', {
    id: 'a1', title: '甲', total: '45.00', attachments: [], fields: {},
  });
  assert.equal(entryCardNodes.get('a1'), cardA1);
  assert.equal(entryCardNodes.get('a2'), cardA2);
  assert.equal(entryCardNodes.get('b1'), cardB1);
  assert.equal(document.activeElement, cardA1);
  assert.match(cardA1.textContent, /45\.00/);
  assert.match(entrySelectionGroups.get('a1').meta.textContent, /合计 ¥65\.00/);
  assert.match(document.querySelector('#stats').textContent, /合计 ¥95\.00/);
})().catch((error) => { console.error(error); process.exitCode = 1; });
""")


def test_empty_state_renders_declaratively_and_clears_card_indices():
    run_selection(r"""
globalThis.AdapterUI = { cardActions: () => '', settings: () => ({}), bindCardActions() {} };
entryState.entries = [{ id: 'e1', title: '甲', total: '12.00' }];
filterState.groupBy = 'none';
renderEntries();
assert.equal(entryCardNodes.size, 1);
assert.equal(document.querySelector('#entryList').hidden, false);
assert.equal(document.querySelector('#emptyState').hidden, true);

entryState.entries = [];
entryState.archivedSearchMatches = { keyword: '示波器', matched_with_filters: 2, matched_keyword_only: 2 };
renderEntries();
assert.equal(entryCardNodes.size, 0);
assert.equal(entryCardOrder.length, 0);
assert.equal(document.querySelector('#entryList').hidden, true);
const emptyBox = document.querySelector('#emptyState');
assert.equal(emptyBox.hidden, false);
assert.match(emptyBox.querySelector('#emptyTitle').textContent, /还没有报账条目/);
assert.match(emptyBox.querySelector('.archived-match-bar').textContent, /已归档中还有 2 条匹配/);
""")


def test_grouped_list_toggle_group_selection_and_mode_switching():
    run_selection(r"""
globalThis.AdapterUI = { cardActions: () => '', settings: () => ({}), bindCardActions() {} };
batchState.batchFilter = 'batch-1';
filterState.groupBy = 'title';
entryState.entries = [
  { id: 'a1', title: '甲', total: '1.00' },
  { id: 'b1', title: '乙', total: '2.00' },
  { id: 'a2', title: '甲', total: '3.00' },
];
selectionState.selected = new Set(['a1']);
renderEntries();
const list = document.querySelector('#entryList');
assert.equal(list.children.length, 2);
const group = entrySelectionGroups.get('a1');
assert.deepEqual([...group.content.children].map((card) => card.dataset.entryId), ['a1', 'a2']);
group.toggle.click();
assert.equal(group.content.hidden, true);
assert.equal(group.toggle.getAttribute('aria-expanded'), 'false');
assert.deepEqual(entryCards().map((card) => card.dataset.entryId), ['b1']);
group.button.click();
assert.deepEqual([...selectionState.selected].sort(), ['a1', 'a2']);
assert.equal(group.button.getAttribute('aria-checked'), 'true');

// Re-rendering keeps collapsed state and switches cleanly back to flat list.
renderEntries();
assert.equal(entrySelectionGroups.get('a1').content.hidden, true);
entrySelectionGroups.get('a1').toggle.click();
assert.equal(entrySelectionGroups.get('a1').content.hidden, false);
assert.deepEqual(entryCards().map((card) => card.dataset.entryId), ['a1', 'a2', 'b1']);

filterState.groupBy = 'none';
renderEntries();
assert.equal(entrySelectionGroups.size, 0);
assert.deepEqual(entryCards().map((card) => card.dataset.entryId), ['a1', 'b1', 'a2']);
""")


def test_replace_selection_updates_only_changed_cards_and_resets_range_anchor():
    run_selection(r"""
selectEntryFromCard('entry-3');
selectEntryFromCard('entry-7');
resetReads();
replaceSelection(['entry-7', 'entry-9', 'entry-9']);
assert.equal(readCount(), 2);
assert.deepEqual([...selectionState.selected], ['entry-7', 'entry-9']);
assert.equal(selectionState.lastSelectedId, null);
assert.equal(entryCardNodes.get('entry-3').classList.contains('selected'), false);
assert.equal(entryCardNodes.get('entry-9').classList.contains('selected'), true);
selectionState.lastSelectedId = 'entry-9';
removeFromSelection('entry-9');
assert.equal(selectionState.lastSelectedId, null);
assert.deepEqual([...selectionState.selected], ['entry-7']);
assert.equal(entryCardNodes.get('entry-9').classList.contains('selected'), false);
""")


def test_custom_material_button_tracks_role_and_lock_without_rebinding():
    run_selection(r"""
(async () => {
  const role = {id: 'custom:proof', label: '凭据 <原件>', quick_action: true};
  const entry = {id: 'one', material_roles: [role], role_counts: {[role.id]: 2}};
  const called = [];
  globalThis.AdapterUI = {
    settings: () => ({}),
    attachRole: async (_, item) => called.push(item.id),
    roleAttachments: () => [{id: 'old'}, {id: 'new'}],
  };
  globalThis.Api = {getEntry: async () => entry, openAttachment: async id => called.push(id)};
  toast = () => {};
  const card = renderTestCard(entry);
  const button = () => card.querySelector('[data-card-role]');
  assert.equal(button().textContent, role.label);
  assert.equal(button().tabIndex, -1);
  assert.equal(button().classList.contains('done'), true);
  button().click();
  await Vue.nextTick();
  assert.deepEqual(called, [role.id]);
  assert.equal(selectionState.selected.size, 0);
  entry.batches = [{id: 'batch', reimbursement_stage: 'reimbursed'}];
  renderTestCard(entry);
  button().click();
  button().dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true}));
  await Vue.nextTick();
  assert.deepEqual(called, [role.id, 'new']);
  role.presentation = 'hidden';
  renderTestCard(entry);
  assert.equal(button(), null);
})().catch(error => { console.error(error); process.exitCode = 1; });
""")


def test_bulk_lock_check_scans_visible_entries_once_and_falls_back_to_scope():
    run_selection(r"""
let reads = 0;
const ids = entryState.entries.map(e => e.id);
entryState.entries = ids.map(id => ({get id() { reads++; return id; }}));
const locked = [{id: 'b', reimbursement_stage: 'reimbursed'}];
batchState.hubScopeEntries = [{id: ids[0], batches: locked}, {id: 'hidden', batches: locked}];
assert.equal(selectionHasReimbursed(ids), false);
assert.equal(reads, ids.length);
assert.equal(selectionHasReimbursed(['hidden']), true);
""")
