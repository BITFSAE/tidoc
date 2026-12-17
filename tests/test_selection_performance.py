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
for (const name of ['qr-ticket.ts', 'bindle-ui.ts', 'payment-ai-ui.ts', ...(process.argv[3] === 'railway' ? ['railway-ui.ts'] : []), 'app.ts']) {
  ctx.loadTsFile(path.join(FRONTEND_SRC, name));
}
ctx.run(`
  State.entries = Array.from({length: 2000}, (_, index) => ({id: 'entry-' + index}));
  State.entries.forEach((entry, index) => {
    const card = makeNode(entry.id);
    entryCardNodes.set(entry.id, card);
    entryCardPositions.set(entry.id, index);
    entryCardOrder.push(card);
  });
`, '<setup>');
ctx.sandbox.loadComponent = name => ctx.loadSubModule(path.join(FRONTEND_SRC, name + '.vue')).default;
ctx.run(process.argv[2], '<test>');
"""
    result = run_node_script(harness, script, "railway" if railway else "", prelude, check=False)
    assert result.returncode == 0, result.stderr


def test_clear_selection_scales_with_selected_cards_and_drops_hidden_selections():
    run_selection(r"""
selectEntryFromCard('entry-7', false);
selectEntryFromCard('entry-1500', false);
State.selected.add('filtered-out');
resetReads();
clearEntrySelection();
assert.equal(State.selected.size, 0);
assert.equal(State.lastSelectedId, null);
assert.equal(readCount(), 2);  // The other 1998 cards are untouched.
for (const id of ['entry-7', 'entry-1500']) {
  assert.equal(entryCardNodes.get(id).getAttribute('aria-selected'), 'false');
}
assert.equal(document.querySelector('#selCount').textContent, '选择条目');
""")


def test_repeated_select_all_does_not_revisit_cards_and_updates_the_action():
    run_selection(r"""
State.selected.add('filtered-out');
selectAllVisible();
assert.equal(State.selected.size, 2001);
assert.equal(State.selected.has('filtered-out'), true);
assert.equal(document.querySelector('#selCount').textContent, '已选 2001（筛选外 1）');
assert.equal(document.querySelector('#selectAllBtn').label.textContent, '取消全选');
resetReads();
selectAllVisible();
assert.equal(readCount(), 0);
toggleSelectAllVisible();
assert.deepEqual([...State.selected], ['filtered-out']);
clearEntrySelection();
assert.equal(State.selected.size, 0);
assert.equal(document.querySelector('#selectAllBtn').label.textContent, '全选');
""")


def test_range_selection_keeps_group_counts_current_and_handles_a_stale_anchor():
    run_selection(r"""
const group = {button: makeNode(), size: 3, selectedCount: 0};
for (let index = 0; index < 3; index++) entrySelectionGroups.set('entry-' + index, group);
selectEntryFromCard('entry-0', false);
selectEntryFromCard('entry-2', true);
assert.equal(State.selected.size, 3);
assert.equal(group.selectedCount, 3);
assert.equal(group.button.textContent, '✓');
selectEntryFromCard('entry-1', false);
assert.equal(group.selectedCount, 2);
assert.equal(group.button.textContent, '−');
assert.equal(group.button.getAttribute('aria-checked'), 'mixed');
State.lastSelectedId = 'filtered-out';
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
assert.deepEqual([...State.selected].sort(), ['entry-0', 'entry-5']);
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
  const first = refreshEntries();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const second = refreshEntries();
  await new Promise((resolve) => setTimeout(resolve, 0));
  pending[1]([{id: 'new'}]);
  await second;
  pending[0]([{id: 'old'}]);
  await first;
  assert.deepEqual(State.entries.map((entry) => entry.id), ['new']);
  assert.equal(renders, 1);
  assert.equal(State.batches[0].stats.incomplete, 2);
})().catch((error) => { console.error(error); process.exitCode = 1; });
""")


def test_relist_reuses_unchanged_cards_and_invalidates_updated_amounts_and_locks():
    run_selection(r"""
globalThis.AdapterUI = { cardActions: () => '', settings: () => ({}), bindCardActions() {} };
const entries = [
  { id: 'one', title: '甲', total: '15.00', batches: [{ id: 'b', name: '测试批次' }] },
  { id: 'two', title: '甲', total: '25.00' },
];
State.entries = entries;
State.groupBy = 'none';
updateListSummary = updateOcrSuggestBar = renderCheckCategoryBar = updateSelectionBar = () => {};
renderEntries();
const first = entryCardNodes.get('one');
const second = entryCardNodes.get('two');
selectEntryFromCard('two', false);
State.selected.clear();
State.entries = [...entries].reverse();
renderEntries();
assert.equal(entryCardOrder[0], second);
assert.equal(entryCardOrder[1], first);
assert.equal(second.getAttribute('aria-selected'), 'false');
assert.equal(second.classList.contains('selected'), false);
entries[1].total = '35.00';
State.batches = [{id: 'b', name: '测试批次', reimbursement_stage: 'reimbursed'}];
renderEntries();
assert.notEqual(entryCardNodes.get('one'), first);
let notice = '';
toast = (message) => { notice = message; };
entryCardNodes.get('one').querySelector('[data-card-action="paid"]').click();
assert.match(notice, /已报销锁定/);
assert.match(entryCardNodes.get('two').textContent, /35\.00/);
State.entries = [entries[1]];
renderEntries();
assert.equal(entryCardNodes.has('one'), false);
assert.equal(entryCardOrder.length, 1);
""")
