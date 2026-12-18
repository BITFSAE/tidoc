"""Dedicated unit & component tests for refactored workspace/batches.ts and batches/."""

from __future__ import annotations

from tests.frontend_helper import run_node_script


def run_batches(script: str) -> None:
    harness = r"""
const path = require('node:path');
const assert = require('node:assert/strict');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);

const ctx = createTsSandbox({
  assert,
  syncHorizontalScrollers: () => {},
  persistViewPreference: () => {},
  applyTitleOptions: () => {},
  refreshTagOptions: async () => {},
  syncFilterControlStates: () => {},
  UNBATCHED_BATCH_ID: 'unbatched',
  ARCHIVED_BATCH_ID: 'archived',
  actualBatchId: () => {
    const id = ctx.sandbox.batchState?.batchFilter || '';
    return id && id !== 'unbatched' && id !== 'archived' ? id : '';
  },
  inArchivedShelf: () => {
    const id = ctx.sandbox.batchState?.batchFilter || '';
    if (id === 'archived') return true;
    const found = (ctx.sandbox.batchState?.batches || []).find((b) => b.id === id);
    return Boolean(found?.archived);
  },
  inUnbatchedView: () => (ctx.sandbox.batchState?.batchFilter || '') === 'unbatched',
  refreshEntries: async () => {},
  batchReimbStage: (b) => b?.reimbursement_stage || 'organizing',
  isBatchReimbursed: (b) => (b?.reimbursement_stage || 'organizing') === 'reimbursed',
  selectionHasReimbursed: (ids) => {
    const set = new Set(ids || []);
    return (ctx.sandbox.entryState?.entries || []).some(
      (e) => set.has(e.id) && (e.batches || []).some((b) => b.reimbursement_stage === 'reimbursed'),
    );
  },
  REIMB_HISTORY_STAGE_LABELS: {
    organizing: '整理中',
    submitted_finance: '整理中',
    reimbursed: '已报销',
  },
  doExport: async () => {},
  openPrintDialog: async () => {},
  showContextMenu: () => {},
  closeEntryMenu: () => {},
  AdapterUI: { batchFields: async () => {} },
  HubUI: {
    isConnected: () => false,
    isAdmin: () => false,
    batchInfo: () => null,
    batchIndicatorHtml: () => '',
    canSyncBatch: () => false,
    syncFromBatches: () => {},
    refreshState: async () => {},
    syncBatch: async () => {},
    stopBatchSync: async () => {},
    openBatchReport: () => {},
    openBatchChanges: () => {},
    openBatchSharing: () => {},
  },
  Api: {},
  confirm: () => true,
  confirmDialog: async () => true,
  modal: () => ({ mask: {}, body: {}, foot: {}, close() {}, requestClose: async () => {} }),
  mkBtn: (text, cls, onclick) => {
    const b = ctx.sandbox.document.createElement('button');
    b.textContent = text;
    b.className = `btn ${cls || ''}`;
    b.onclick = onclick;
    return b;
  },
}, {
  html: '<!doctype html><html><body><div id="batchFolders"></div><div id="modalRoot"></div><div id="toastRoot"></div></body></html>',
});

ctx.sandbox.window.TidocIcons = { icon: (name) => `<svg data-icon="${name}"></svg>` };
ctx.loadTsFile(path.join(FRONTEND_SRC, 'workspace/state.ts'));
ctx.loadTsFile(path.join(FRONTEND_SRC, 'workspace/common.ts'));
ctx.loadTsFile(path.join(FRONTEND_SRC, 'mount.ts'), { scoped: true });
ctx.loadTsFile(path.join(FRONTEND_SRC, 'workspace/batches.ts'));
ctx.run(`
  globalThis.makeTestModal = (opts) => {
    const mask = document.createElement('div');
    const body = opts.body instanceof Node ? opts.body : document.createElement('div');
    mask.appendChild(body);
    document.getElementById('modalRoot').appendChild(mask);
    const mounted = opts.bodyComponent
      ? mountVue(body, opts.bodyComponent, opts.bodyProps || {})
      : null;
    let unmountCount = 0;
    const handle = {
      ...opts,
      passedBody: opts.body,
      mask,
      body,
      closed: false,
      get unmountCount() { return unmountCount; },
      getBodyComponent() { return mounted ? mounted.instance : null; },
      close() {
        handle.closed = true;
        mask.remove();
        opts.onClose?.();
        if (mounted) {
          unmountCount += 1;
          mounted.unmount();
        }
      },
    };
    return handle;
  };
`, '<modal-helper>');
ctx.run(process.argv[2], '<test>');
"""
    result = run_node_script(harness, script, check=False)
    assert result.returncode == 0, result.stderr


def test_batch_folder_bar_order_and_filter_validation():
    run_batches(r"""
(async () => {
  const reorderedCalls = [];
  const notices = [];
  toast = (msg, kind) => notices.push([msg, kind]);
  Api = {
    listBatches: async () => ({
      batches: [
        { id: 'b1', name: '十月第一批', archived: false, stats: { count: 3, incomplete: 1 }, note: '加急' },
        { id: 'b2', name: '九月归档', archived: true, reimbursement_stage: 'reimbursed', reimbursement_date: '2026-09-30', stats: { count: 2, incomplete: 0 } },
      ],
      unbatched_count: 4,
    }),
    reorderBatches: async (order) => {
      reorderedCalls.push(order);
      return {
        batches: order.map((id) => batchState.batches.find((b) => b.id === id)).filter(Boolean),
        unbatched_count: 4,
      };
    },
  };

  await loadBatches();
  const bar = document.querySelector('#batchFolders');
  assert.equal(bar.classList.contains('hidden'), false);
  assert.match(bar.innerHTML, /未进批次.*4 条/);
  assert.match(bar.innerHTML, /十月第一批/);
  assert.match(bar.innerHTML, /缺 1/);
  assert.match(bar.innerHTML, /batch-folder-note/);

  // Reorder visible active batches keeps archived batches at the tail.
  batchState.batches = [
    { id: 'a1', name: '甲', archived: false, stats: { count: 1, incomplete: 0 } },
    { id: 'a2', name: '乙', archived: false, stats: { count: 1, incomplete: 0 } },
    { id: 'arch1', name: '旧档', archived: true, stats: { count: 1, incomplete: 0 } },
  ];
  await saveBatchOrder(['a2', 'a1']);
  assert.deepEqual(reorderedCalls, [['a2', 'a1', 'arch1']]);
  assert.deepEqual(batchState.batches.map((b) => b.id), ['a2', 'a1', 'arch1']);

  // Deleted restored batch filter resets to all, while special scopes are preserved.
  batchState.batchFilter = 'missing';
  assert.equal(validateRestoredBatchFilter(), true);
  assert.equal(batchState.batchFilter, '');
  batchState.batchFilter = 'unbatched';
  assert.equal(validateRestoredBatchFilter(), false);
  batchState.batchFilter = 'a2';
  assert.equal(validateRestoredBatchFilter(), false);

  // Empty state hides the bar cleanly.
  batchState.batches = [];
  batchState.batchFilter = '';
  batchState.unbatchedCount = 0;
  renderBatchFolders();
  assert.equal(bar.classList.contains('hidden'), true);
  assert.equal(bar.innerHTML, '');
  assert.deepEqual(notices, []);
})().catch((err) => { console.error(err); process.exitCode = 1; });
""")


def test_batch_context_menu_renders_vue_items_and_handles_actions():
    run_batches(r"""
(async () => {
  let menuNode = null;
  let closed = 0;
  const calls = [];
  const notices = [];
  toast = (msg, kind) => notices.push([msg, kind]);
  showContextMenu = (node) => { menuNode = node; };
  closeEntryMenu = () => { closed += 1; };
  doExport = async (ids) => { calls.push(['export', ids]); };
  openPrintDialog = async (ids) => { calls.push(['print', ids]); };
  Api = {
    getBatch: async (id) => ({ id, name: '十月采购', entry_ids: id === 'empty' ? [] : ['e1', 'e2'] }),
  };

  let connected = true;
  let shared = { space_id: 'sp1', can_stop: true, stopping: false };
  HubUI = {
    ...HubUI,
    isConnected: () => connected,
    batchInfo: () => shared,
    stopBatchSync: (b) => { calls.push(['stop', b.id]); },
    openBatchReport: (b) => { calls.push(['report', b.id]); },
    openBatchChanges: (b) => { calls.push(['changes', b.id]); },
    openBatchSharing: (b) => { calls.push(['sharing', b.id]); },
  };

  openBatchMenu(12, 24, { id: 'b1', name: '十月采购', archived: false, reimbursement_stage: 'organizing' });
  const children = [...menuNode.children];
  assert.ok(children.some((el) => el.classList.contains('menu-sep')));
  assert.ok(children.some((el) => el.innerHTML.includes('停止同步')));
  assert.ok(children.some((el) => el.innerHTML.includes('同步明细')));

  await children.find((el) => el.innerHTML.includes('导出')).onclick();
  assert.equal(closed, 1);
  assert.deepEqual(calls, [['export', ['e1', 'e2']]]);

  await children.find((el) => el.innerHTML.includes('停止同步')).onclick();
  assert.deepEqual(calls.at(-1), ['stop', 'b1']);

  // Empty batch export shows error toast without calling doExport.
  openBatchMenu(0, 0, { id: 'empty', name: '空批', archived: true, reimbursement_stage: 'reimbursed' });
  const archivedChildren = [...menuNode.children];
  assert.ok(archivedChildren.some((el) => el.innerHTML.includes('恢复到在办')));
  const delBtn = archivedChildren.find((el) => el.innerHTML.includes('删除批次'));
  assert.equal(delBtn.classList.contains('is-disabled'), true);
  assert.equal(delBtn.getAttribute('aria-disabled'), 'true');
  await archivedChildren.find((el) => el.innerHTML.includes('打印')).onclick();
  assert.deepEqual(notices.at(-1), ['该批次中没有条目', 'err']);
  menuNode._unmount?.();
})().catch((err) => { console.error(err); process.exitCode = 1; });
""")


def test_batch_lifecycle_modals_and_tag_flows():
    run_batches(r"""
(async () => {
  let curModal = null;
  const apiCalls = [];
  const notices = [];
  const flush = () => new Promise((r) => setTimeout(r, 0));
  toast = (msg, kind) => notices.push([msg, kind]);
  refreshEntries = async () => { apiCalls.push('refreshEntries'); };
  modal = (opts) => (curModal = makeTestModal(opts));

  let tags = ['差旅', '办公'];
  batchState.batches = [{ id: 'b1', name: '七月', archived: false, stats: { count: 1 } }];
  entryState.entries = [{ id: 'e1', tags: ['差旅'] }, { id: 'e2', tags: [] }];
  selectionState.selected = new Set(['e1', 'e2']);
  filterState.tagFilter = '差旅';
  HubUI = { ...HubUI, isConnected: () => true, isAdmin: () => true, syncBatch: async (b) => apiCalls.push(['sync', b.id]), refreshState: async () => apiCalls.push('hubRefresh') };
  Api = {
    listBatches: async () => ({ batches: batchState.batches, unbatched_count: 0 }),
    createBatch: async (name, note, ids) => { apiCalls.push(['create', name, note, ids]); return { id: 'b-new', name }; },
    hubLinkBatch: async (id) => { apiCalls.push(['link', id]); },
    listEntries: async () => entryState.entries,
    getBatch: async (id) => ({ id, name: '七月', count: 2, entry_ids: ['e1', 'e2'], archived: false, stats: { count: 2 } }),
    deleteBatch: async (id, del) => { apiCalls.push(['delete', id, del]); return { deleted_entries: del ? 2 : 0 }; },
    archiveBatch: async (id, arch) => { apiCalls.push(['archive', id, arch]); },
    updateBatch: async (id, fields) => { apiCalls.push(['update', id, fields]); },
    listTags: async () => [...tags],
    addTag: async (ids, tag) => { apiCalls.push(['addTag', ids, tag]); return { changed: ids.length }; },
    removeTag: async (ids, tag) => { apiCalls.push(['removeTag', ids, tag]); return { changed: 1 }; },
    renameTag: async (oldT, newT) => { apiCalls.push(['renameTag', oldT, newT]); tags = tags.map((t) => t === oldT ? newT : t); return { changed: 2 }; },
    deleteTag: async (t) => { apiCalls.push(['deleteTag', t]); tags = tags.filter((x) => x !== t); return { changed: 1 }; },
  };

  // 1. Create batch modal with detached checkbox click via bodyComponent + getBodyComponent.
  await newBatchFlow(['e1']);
  assert.equal(curModal.bodyComponent !== undefined, true);
  assert.equal(curModal.passedBody, undefined);
  assert.equal(curModal.onClose, undefined);
  assert.equal(typeof curModal.getBodyComponent().getValues, 'function');
  const bName = curModal.body.querySelector('#bName');
  bName.value = '差旅报销';
  bName.dispatchEvent(new Event('input', { bubbles: true }));
  curModal.body.querySelector('#bShared').click();
  await curModal.footer[1].onclick();
  assert.equal(curModal.closed, true);
  assert.equal(curModal.unmountCount, 1);
  assert.deepEqual(apiCalls.slice(0, 4), [
    ['create', '差旅报销', '', ['e1']],
    ['link', 'b-new'],
    'hubRefresh',
    'refreshEntries',
  ]);
  assert.deepEqual(apiCalls[4], ['sync', 'b-new']);

  // 2. Rename & archive flows.
  await renameBatchFlow({ id: 'b1', name: '七月', note: '旧备注' });
  assert.equal(curModal.onClose, undefined);
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(document.activeElement, curModal.body.querySelector('#bName'));
  const editName = curModal.body.querySelector('#bName');
  editName.value = '七月更新';
  editName.dispatchEvent(new Event('input', { bubbles: true }));
  await curModal.footer[1].onclick();
  assert.deepEqual(apiCalls.at(-2), ['update', 'b1', { name: '七月更新', note: '旧备注' }]);

  await archiveBatchFlow({ id: 'b1', name: '七月更新', archived: false, stats: { count: 2, incomplete: 1, total: '12.00' } });
  assert.equal(curModal.onClose, undefined);
  assert.match(curModal.body.innerHTML, /仍有 1 个条目材料未齐/);
  await curModal.footer[1].onclick();
  assert.deepEqual(apiCalls.at(-2), ['archive', 'b1', true]);

  // 3. Delete batch modal preserves .batch-delete-confirm wrapper and updates button text on checkbox toggle.
  await deleteBatchFlow({ id: 'b1', name: '七月' });
  assert.equal(curModal.onClose, undefined);
  assert.ok(curModal.body.querySelector('.batch-delete-confirm'));
  assert.equal(curModal.footer[1].textContent, '删除批次');
  curModal.body.querySelector('input[name="batchDeleteEntries"]').click();
  await Vue.nextTick();
  assert.equal(curModal.footer[1].textContent, '永久删除批次和条目');
  await curModal.footer[1].onclick();
  assert.deepEqual(apiCalls.at(-2), ['delete', 'b1', true]);

  // 4. Tag selection + manage + rename + delete flow.
  await tagSelectionFlow(['e1', 'e2']);
  assert.equal(curModal.onClose, undefined);
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(document.activeElement, curModal.body.querySelector('#tagInput'));
  const addChip = curModal.body.querySelector('[data-tag="办公"]');
  assert.equal(addChip.disabled, false);
  addChip.click();
  await flush();
  assert.deepEqual(apiCalls.at(-2), ['addTag', ['e1', 'e2'], '办公']);
  assert.equal(curModal.closed, true);

  await manageTagsFlow();
  assert.equal(curModal.onClose, undefined);
  curModal.body.querySelector('[data-rename-tag="差旅"]').click();
  assert.equal(curModal.onClose, undefined);
  const renameInput = curModal.body.querySelector('#renameTagInput');
  renameInput.value = '出差';
  renameInput.dispatchEvent(new Event('input', { bubbles: true }));
  await curModal.footer[1].onclick();
  assert.equal(filterState.tagFilter, '出差');
  assert.ok(apiCalls.some((c) => Array.isArray(c) && c[0] === 'renameTag' && c[1] === '差旅' && c[2] === '出差'));

  await flush();
  curModal.body.querySelector('[data-delete-tag="出差"]').click();
  await flush();
  assert.equal(filterState.tagFilter, '');
  assert.ok(apiCalls.some((c) => Array.isArray(c) && c[0] === 'deleteTag' && c[1] === '出差'));
  curModal.close();
})().catch((err) => { console.error(err); process.exitCode = 1; });
""")


def test_batch_reimbursement_and_membership_flows():
    run_batches(r"""
(async () => {
  let curModal = null;
  const apiCalls = [];
  const notices = [];
  const flush = async () => {
    await new Promise((r) => setTimeout(r, 0));
    await Vue.nextTick();
  };
  toast = (msg, kind) => notices.push([msg, kind]);
  refreshEntries = async () => { apiCalls.push('refreshEntries'); };
  modal = (opts) => (curModal = makeTestModal(opts));

  profileState.profiles = [{ id: 'p1', name: '张三', reviewer: '李四' }, { id: 'p2', name: '王五', reviewer: '李四' }];
  profileState.currentProfileId = 'p1';
  batchState.batches = [
    { id: 'b1', name: '本地批', archived: false, stats: { count: 2, incomplete: 1 } },
    { id: 'b2', name: '共享批', archived: false, stats: { count: 1, incomplete: 0 }, shared_batch: { space_id: 's1', space_name: '十月组' } },
  ];
  entryState.entries = [{ id: 'e1', batches: [] }];
  selectionState.selected = new Set(['e1']);

  Api = {
    listBatches: async () => ({ batches: batchState.batches, unbatched_count: 1 }),
    getBatch: async () => ({
      id: 'b1',
      name: '本地批',
      archived: false,
      count: 2,
      entry_ids: ['e1', 'e2'],
      stats: { count: 2, incomplete: 1 },
      reimbursement_stage: 'organizing',
    }),
    updateBatchReimbursement: async (...args) => { apiCalls.push(['reimb', ...args]); },
    batchesOfEntry: async () => [{ id: 'b1' }],
    setEntriesBatch: async (ids, target) => { apiCalls.push(['move', ids, target]); },
    updateEntryProfiles: async (ids, profileId) => { apiCalls.push(['profile', ids, profileId]); return { changed: 1 }; },
  };

  // 1. Reimbursement precheck warning, .reimb-dialog wrapper, duplicate-open guard, and form values.
  await openBatchReimbursementDialog({ id: 'b1', name: '本地批' });
  assert.ok(curModal.body.querySelector('.reimb-dialog'));
  assert.match(curModal.body.innerHTML, /1 条缺材料/);
  // Opening while already connected is ignored; closing allows reopening.
  const firstModal = curModal;
  await openBatchReimbursementDialog({ id: 'b1', name: '本地批' });
  assert.equal(curModal, firstModal);
  const noteInput = curModal.body.querySelector('#reimbNote');
  noteInput.value = '凭证001';
  noteInput.dispatchEvent(new Event('input', { bubbles: true }));
  const expectedDate = curModal.body.querySelector('#reimbDate').value;
  await curModal.footer[1].onclick();
  assert.deepEqual(apiCalls.at(-2).slice(0, 6), ['reimb', 'b1', 'reimbursed', expectedDate, '凭证001', false]);

  // 2. Destination modal renders Vue fallback cloud mark, moves entries, and supports 新建批次 action.
  await openEntryBatchFlow({ id: 'e1' });
  assert.equal(curModal.onClose, undefined);
  assert.match(curModal.body.querySelector('[data-batch-destination="b2"] .batch-shared-mark').getAttribute('title'), /十月组/);
  curModal.body.querySelector('[data-batch-destination="b2"]').click();
  await flush();
  await curModal.footer[2].onclick();
  assert.deepEqual(apiCalls.at(-2), ['move', ['e1'], 'b2']);

  await openEntryBatchFlow({ id: 'e1' });
  curModal.footer[0].onclick();
  assert.ok(curModal.body.querySelector('#bName'));
  curModal.close();

  // 3. Profile change modal updates selected profile.
  await changeSelectionProfile(['e1'], 'p2');
  assert.equal(curModal.onClose, undefined);
  await curModal.footer[1].onclick();
  assert.deepEqual(apiCalls.at(-2), ['profile', ['e1'], 'p2']);
})().catch((err) => { console.error(err); process.exitCode = 1; });
""")


def test_batch_profile_creation_selects_new_profile_and_submits_its_id():
    run_batches(r"""
(async () => {
  let dialog, submitted;
  profileState.profiles = [{id:'p1', name:'甲', reviewer:'审核人'}];
  profileState.currentProfileId = 'p1';
  globalThis.openQuickProfileCreate = (done) => {
    const profile = {id:'p2', name:'乙', reviewer:'审核人'};
    profileState.profiles = [...profileState.profiles, profile];
    done(profile);
  };
  modal = opts => (dialog = makeTestModal(opts));
  Api.updateEntryProfiles = async (ids, profileId) => {
    submitted = [ids, profileId];
    return {changed: 1};
  };
  await changeSelectionProfile(['e1']);
  dialog.body.querySelector('.profile-create-btn').click();
  await Vue.nextTick();
  const picker = dialog.body.querySelector('#batchProfileSelect');
  assert.match(picker.textContent, /乙 · 审核人/);
  assert.equal(document.activeElement, picker);
  await dialog.footer[1].onclick();
  assert.deepEqual(submitted, [['e1'], 'p2']);
})().catch(error => { console.error(error); process.exitCode = 1; });
""")
