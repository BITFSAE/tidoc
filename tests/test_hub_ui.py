"""Exercise hub-ui, Hub Vue components, and SelectionBar reactive behavior."""

from tests.frontend_helper import run_node_script


HUB_SANDBOX_PRELUDE = r"""
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);

let dialog, refreshed = 0, nextId = 0;
const timers = new Map(), calls = [], notices = [], copied = [];
let settings = {connected: true, server_url: 'http://local.test', user_id: 'm1', name: '示例成员', role: 'member', default_url: 'http://local.test'};
let links = {};

function makeSandbox(extraApi = {}, extraState = {}, html = '<!doctype html><html><body><div id="hubBatchBar" class="hub-batch-bar hidden"></div><div id="modalRoot"></div><div id="toastRoot"></div></body></html>') {
  const ctx = createTsSandbox({
    assert,
    setTimeout(fn) { const id = ++nextId; timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); },
    confirm: () => true,
    esc: (value) => String(value),
    uiIcon: (name) => `<svg data-icon="${name}"></svg>`,
    fmtMoney: (value) => String(value),
    taskProgress: () => ({close() {}}),
    toast: (msg, kind) => notices.push({msg, kind}),
    refreshEntries: async () => { refreshed++; },
    loadBatches: async () => {},
    loadProfiles: async () => {},
    isBatchReimbursed: () => false,
    isEntryReimbursed: () => false,
    closeEntryMenu: () => {},
    showContextMenu: () => {},
    openEntryDetail: () => {},
    MOD_KEY: 'Ctrl+',
    AdapterUI: { batchFill: () => {} },
    clearEntrySelection: () => {},
    toggleSelectAllVisible: () => {},
    addSelectionToBatch: () => {},
    tagSelectionFlow: () => {},
    changeSelectionProfile: () => {},
    openBatchVerification: () => {},
    batchReviewChecks: () => {},
    exportSummary: () => {},
    doExport: () => {},
    openPrintDialog: () => {},
    openOcrDialog: () => {},
    cloudRecognitionVisible: () => false,
    verificationAutoVisible: () => false,
    batchDelete: () => {},
    batchReparse: () => {},
    Api: {
      hubSettings: async () => settings,
      hubBatchLinks: async () => ({batches: links}),
      hubListSpaces: async () => ({spaces: []}),
      hubListInvites: async () => ({invites: []}),
      hubListUsers: async () => ({users: []}),
      ...extraApi,
    },
  }, { html });

  const s = ctx.sandbox;
  const doc = s.document;
  Object.assign(s, {
    profileState: s.Vue.shallowReactive({
      profiles: extraState.profiles || [],
      currentProfileId: extraState.currentProfileId ?? null,
      scheme: extraState.scheme ?? null,
    }),
    filterState: s.Vue.shallowReactive({
      quickView: extraState.quickView ?? 'all',
      checkCategory: extraState.checkCategory ?? '',
      reviewFilter: extraState.reviewFilter ?? '',
    }),
    entryState: s.Vue.shallowReactive({
      entries: extraState.entries || [],
    }),
    selectionState: s.Vue.shallowReactive({
      selected: extraState.selected || s.Vue.shallowReactive(new Set()),
    }),
    batchState: s.Vue.shallowReactive({
      batches: extraState.batches || [],
      batchFilter: extraState.batchFilter ?? '',
      currentBatch: extraState.currentBatch ?? null,
      hubScopeBatchId: extraState.hubScopeBatchId ?? '',
      hubScopeEntries: extraState.hubScopeEntries ?? null,
    }),
  });
  const el = (tag = 'div', cls = '', htmlStr = '') => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (htmlStr != null) node.innerHTML = htmlStr;
    return node;
  };
  s.el = el;
  s.$ = (selector) => doc.querySelector(selector);
  s.mkBtn = (textContent, style, onclick) => Object.assign(el('button'), {textContent, style, onclick});
  s.modal = (options) => {
    const mask = el('div', 'modal-mask');
    const box = el('div', 'modal');
    const closeBtn = el('button', 'modal-close');
    const bodyWrap = el('div', 'modal-body');
    if (typeof options.body === 'string') bodyWrap.innerHTML = options.body;
    else if (options.body) bodyWrap.appendChild(options.body);
    box.appendChild(closeBtn);
    box.appendChild(bodyWrap);
    mask.appendChild(box);
    doc.querySelector('#modalRoot').appendChild(mask);
    dialog = {
      ...options,
      mask,
      body: bodyWrap,
      close() {
        if (this.closed) return;
        this.closed = true;
        mask.remove();
        options.onClose?.();
      },
    };
    return dialog;
  };
  Object.defineProperty(s.navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (text) => { copied.push(text); } },
  });
  ctx.loadTsFile(path.join(FRONTEND_SRC, 'hub-ui.ts'));
  const flush = async () => {
    await new Promise((r) => setImmediate(r));
    if (s.Vue?.nextTick) await s.Vue.nextTick();
    await new Promise((r) => setImmediate(r));
    if (s.Vue?.nextTick) await s.Vue.nextTick();
  };
  const setValue = (node, value) => {
    node.value = value;
    node.dispatchEvent(new s.Event('input', { bubbles: true }));
    node.dispatchEvent(new s.Event('change', { bubbles: true }));
  };
  return { ctx, s, doc, el, flush, setValue, run: (code) => ctx.run(code) };
}
"""


def test_direct_push_errors_and_batch_leave_withdraw_flow():
    script = HUB_SANDBOX_PRELUDE + r"""
const { run, flush } = makeSandbox(
  {
    hubPreparePush: async (spaceId, ids) => {
      calls.push(['prepare', spaceId, ids]);
      return {plan_id: 'demo-plan'};
    },
    hubPushEntries: async (spaceId, ids) => {
      calls.push(['push', spaceId, ids]);
      if (ids[0] === 'c') return {locked: [{error: '条目已被审核锁定'}]};
      return {pushed: [{entry_id: ids[0]}]};
    },
    hubWithdrawEntry: async (id) => {
      calls.push(['withdraw', id]);
      if (id === 'fail') throw new Error('网络中断');
      return {ok: true};
    },
  },
  {
    batches: [{id: 'b1', name: '十一月', shared_batch: {space_id: 'nov', space_name: '十一月'}}],
    entries: [
      {id: 'a', seller: '商店A', invoice_no: '0001', batches: [{id: 'b1'}], hub: {remote_entry_id: 'r1', server_url: 'http://local.test', space_id: 'nov', space_name: '十一月', review_state: 'submitted'}},
      {id: 'b', seller: '商店B', invoice_no: '0002', batches: [{id: 'b1'}], hub: {remote_entry_id: 'r2', server_url: 'http://local.test', space_id: 'nov', space_name: '十一月', review_state: 'locked'}},
      {id: 'c', seller: '商店C', invoice_no: '0003', batches: [{id: 'b1'}], hub: null},
    ],
  },
);
links = {b1: {space_id: 'nov', space_name: '十一月'}};

(async () => {
  await run("HubUI.refreshState()");

  // 1. Entry not in any shared batch cannot be pushed individually.
  const unbatchedOk = await run("HubUI.pushEntryUpdate({id: 'u1', batches: [], hub: null})");
  assert.equal(unbatchedOk, false);
  assert.match(notices.at(-1).msg, /放入已共享的批次/);

  // 2. Entry in shared batch pushes directly to that batch's space; locked refreshes state/entries.
  const lockedOk = await run("HubUI.pushEntryUpdate(entryState.entries[2])");
  assert.equal(lockedOk, false);
  assert.equal(refreshed, 1);
  assert.match(notices.at(-1).msg, /审核锁定/);

  // 3. Unshared entry leaving shared batch needs no confirmation.
  const freeLeave = await run("HubUI.confirmAndWithdrawBeforeBatchLeave(['c'], '')");
  assert.equal(freeLeave, true);

  // 4. Member cannot move locked shared entry out of shared batch.
  const lockedLeave = await run("HubUI.confirmAndWithdrawBeforeBatchLeave(['b'], '')");
  assert.equal(lockedLeave, false);
  assert.match(notices.at(-1).msg, /已审核/);

  // 5. Disconnected user cannot move uploaded shared entry out of shared batch.
  settings = {connected: false};
  await run("HubUI.refreshState()");
  const offlineLeave = await run("HubUI.confirmAndWithdrawBeforeBatchLeave(['a'], '')");
  assert.equal(offlineLeave, false);
  assert.match(notices.at(-1).msg, /先连接共享区/);

  // 6. Connected member moving uploaded entry confirms and withdraws first.
  settings = {connected: true, server_url: 'http://local.test', user_id: 'm1', role: 'member'};
  await run("HubUI.refreshState()");
  const leavePromise = run("HubUI.confirmAndWithdrawBeforeBatchLeave(['a'], 'b2')");
  await flush();
  assert.equal(dialog.title, '移出共享批次并撤回');
  await dialog.footer[1].onclick();
  assert.equal(await leavePromise, true);
  assert.ok(calls.some((c) => c[0] === 'withdraw' && c[1] === 'a'));
})().catch((error) => { console.error(error); process.exitCode = 1; });
"""
    result = run_node_script(script, timeout=10, check=False)
    assert result.returncode == 0, result.stderr


def test_selection_bar_batch_review_reactive_without_dom_double_write():
    script = HUB_SANDBOX_PRELUDE + r"""
const { ctx, s, doc, el, flush, run } = makeSandbox(
  {},
  {
    batches: [
      {id: 'shared-b', name: '共享采购'},
      {id: 'local-b', name: '本地采购'},
    ],
    entries: [
      {id: 'e1', seller: '商店A', hub: {remote_entry_id: 'r1', server_url: 'http://local.test', review_state: 'submitted'}},
    ],
    batchFilter: 'shared-b',
  },
);
links = {'shared-b': {space_id: 'nov', space_name: '十一月'}};

(async () => {
  const SelectionBar = ctx.loadSubModule(path.join(FRONTEND_SRC, 'workspace/SelectionBar.vue')).default;
  const host = el('div');
  doc.body.appendChild(host);
  s.Vue.createApp(SelectionBar).mount(host);
  await flush();

  const btn = doc.querySelector('#batchHubReviewBtn');
  assert.ok(btn, 'SelectionBar should mount #batchHubReviewBtn');
  let classMutatedDirectly = false;
  const origToggle = btn.classList.toggle.bind(btn.classList);
  btn.classList.toggle = (...args) => {
    classMutatedDirectly = true;
    return origToggle(...args);
  };

  // Member starts with button hidden via Vue.
  await run('HubUI.refreshState()');
  await flush();
  assert.equal(btn.classList.contains('hidden'), true);
  assert.equal(classMutatedDirectly, false, 'syncBatchReviewVisibility must not double-write Vue-managed button');

  // Role promoted to admin: Vue reactively shows button without DOM classList.toggle.
  settings = {connected: true, server_url: 'http://local.test', user_id: 'm1', role: 'admin'};
  await run('HubUI.refreshState()');
  await flush();
  assert.equal(btn.classList.contains('hidden'), false);
  assert.equal(classMutatedDirectly, false);

  // Switching to unbatched or local unshared batch reactively hides button.
  s.batchState.batchFilter = 'unbatched';
  await flush();
  assert.equal(btn.classList.contains('hidden'), true);

  s.batchState.batchFilter = 'local-b';
  await flush();
  assert.equal(btn.classList.contains('hidden'), true);

  // Switching back to shared batch shows button, and clicking with selected entry opens batch review modal.
  s.batchState.batchFilter = 'shared-b';
  s.selectionState.selected.add('e1');
  await flush();
  assert.equal(btn.classList.contains('hidden'), false);
  assert.equal(btn.disabled, false);
  btn.click();
  await flush();
  assert.equal(dialog.title, '批量审核');

  // Role demoted while batch review modal is idle: controls lock and warn reactively.
  settings = {connected: true, server_url: 'http://local.test', user_id: 'm1', role: 'member'};
  await run('HubUI.refreshState()');
  await flush();
  assert.match(dialog.body.querySelector('#hubBatchApproveStatus').textContent, /仅管理员/);
  assert.equal(dialog.footer[1].disabled, true);
})().catch((error) => { console.error(error); process.exitCode = 1; });
"""
    result = run_node_script(script, timeout=10, check=False)
    assert result.returncode == 0, result.stderr


def test_workspace_and_settings_modals_react_to_role_changes():
    script = HUB_SANDBOX_PRELUDE + r"""
let refreshRole = 'member';
let spacesRole = 'member';
const { s, doc, flush, run } = makeSandbox({
  hubListSpaces: async () => ({
    spaces: [{id: 'sp1', name: '十月采购', status: 'active', entry_count: 1}],
    hub: {connected: true, server_url: 'http://local.test', user_id: 'u1', name: '李华', role: spacesRole},
  }),
  hubRefreshMe: async () => {
    settings = {...settings, role: refreshRole};
    return {hub: settings, role_changed: true, name_changed: false};
  },
});

(async () => {
  await run('HubUI.refreshState()');

  // 1. HubWorkspaceModal reacts when hubListSpaces updates role from member -> admin -> member.
  await run('HubUI.openWorkspace()');
  await flush();
  assert.match(dialog.body.innerHTML, /队员（仅同步自己的条目）/);
  assert.equal(dialog.body.querySelector('#hubNewSpaceName'), null);

  spacesRole = 'admin';
  dialog.body.querySelector('#hubRefreshSpaces').click();
  await flush();
  assert.match(dialog.body.innerHTML, /管理员（可查看全部成员条目）/);
  assert.ok(dialog.body.querySelector('#hubNewSpaceName'));

  spacesRole = 'member';
  dialog.body.querySelector('#hubRefreshSpaces').click();
  await flush();
  assert.match(dialog.body.innerHTML, /队员（仅同步自己的条目）/);
  assert.equal(dialog.body.querySelector('#hubNewSpaceName'), null);
  dialog.close();

  // 2. HubBatchSharingModal reacts to role changes without static prop snapshot.
  await run("HubUI.openBatchSharing({id: 'b1', name: '十一月'})");
  await flush();
  assert.match(dialog.body.innerHTML, /队员仅同步本人条目/);
  const spaceTrigger = dialog.body.querySelector('#hubBatchSpace');
  spaceTrigger.click();
  await flush();
  assert.equal(doc.querySelector('#selectMenu .select-menu-option[data-value=""]'), null);
  spaceTrigger.click();
  await flush();
  settings = {connected: true, server_url: 'http://local.test', user_id: 'u1', name: '李华', role: 'admin'};
  await run('HubUI.refreshState()');
  await flush();
  assert.match(dialog.body.innerHTML, /管理员可汇总全部成员条目/);
  spaceTrigger.click();
  await flush();
  const newSpaceOpt = doc.querySelector('#selectMenu .select-menu-option[data-value=""]');
  assert.ok(newSpaceOpt);
  newSpaceOpt.click();
  await flush();
  assert.equal(spaceTrigger.querySelector('.select-value').textContent, '新建同名共享批次');
  dialog.close();

  // 3. HubSettingsModal mounts/unmounts HubAdminPanel reactively on role verify.
  settings = {connected: true, server_url: 'http://local.test', user_id: 'u1', name: '李华', role: 'member'};
  await run('HubUI.refreshState()');
  await run('HubUI.openSettings()');
  await flush();
  assert.ok(dialog.body.querySelector('#hubAutoReceive'));
  assert.equal(dialog.body.querySelector('#hubAdminPanel'), null);

  refreshRole = 'admin';
  dialog.body.querySelector('#hubVerifyBtn').click();
  await flush();
  assert.ok(dialog.body.querySelector('#hubAdminPanel'));
  assert.equal(dialog.body.querySelector('#hubAutoReceive'), null);

  refreshRole = 'member';
  dialog.body.querySelector('#hubVerifyBtn').click();
  await flush();
  assert.equal(dialog.body.querySelector('#hubAdminPanel'), null);
  assert.ok(dialog.body.querySelector('#hubAutoReceive'));
})().catch((error) => { console.error(error); process.exitCode = 1; });
"""
    result = run_node_script(script, timeout=10, check=False)
    assert result.returncode == 0, result.stderr


def test_return_dialog_hints_retry_and_admin_panel_sections():
    script = HUB_SANDBOX_PRELUDE + r"""
let reviewCalls = 0;
const seenSubIds = [];
let spaces = [{id: 'sp1', name: '十一月', status: 'active', entry_count: 2}];
let invites = [{code: 'INV-1', role: 'member', uses: 0, max_uses: 10, revoked: false, note: '新队员'}];

settings = {connected: true, server_url: 'http://local.test', user_id: 'adm1', name: '管理员', role: 'admin'};
const { doc, flush, setValue, run } = makeSandbox({
  hubReviewEntry: async (_eid, state, note, pushLocal, subId) => {
    reviewCalls++;
    seenSubIds.push(subId);
    calls.push(['review', state, note, pushLocal]);
    if (reviewCalls === 1) {
      const err = new Error('网络超时，提交未确认');
      err.code = 'review_unconfirmed';
      throw err;
    }
    return {message: '已退回修改'};
  },
  hubListSpaces: async () => ({spaces: spaces.map((sp) => ({...sp}))}),
  hubUpdateSpace: async (id, fields) => {
    calls.push(['updateSpace', id, fields]);
    spaces = spaces.map((sp) => (sp.id === id ? {...sp, ...fields} : sp));
    return {space: spaces[0]};
  },
  hubListInvites: async () => ({invites: invites.map((inv) => ({...inv}))}),
  hubCreateInvite: async (role, maxUses, _days, note) => {
    const code = 'INV-NEW';
    invites.push({code, role, uses: 0, max_uses: maxUses, revoked: false, note});
    return {invite: {code}};
  },
  hubRevokeInvite: async (code) => {
    invites = invites.map((inv) => (inv.code === code ? {...inv, revoked: true} : inv));
    return {ok: true};
  },
  hubListUsers: async () => ({users: []}),
});

(async () => {
  await run('HubUI.refreshState()');

  // 1. Unified return dialog fills check hints and reuses submissionId on review_unconfirmed retry.
  const entry = {
    id: 'e1',
    check_lines: [
      {text: '发票未盖章', reviewed: false},
      {text: '已核对项', reviewed: true},
    ],
    hub: {remote_entry_id: 'r1', server_url: 'http://local.test', review_state: 'submitted', review_note: ''},
  };
  await run(`HubUI.openReturnDialog(${JSON.stringify(entry)})`);
  await flush();
  dialog.body.querySelector('#hubFillCheckHints').click();
  await flush();
  assert.equal(dialog.body.querySelector('#hubReturnNote').value, '发票未盖章');

  await dialog.footer[1].onclick();
  await flush();
  assert.equal(dialog.footer[1].textContent, '重试确认');
  assert.match(dialog.body.querySelector('#hubReviewStatusMsg').textContent, /未确认/);

  await dialog.footer[1].onclick();
  await flush();
  assert.equal(dialog.closed, true);
  assert.equal(seenSubIds.length, 2);
  assert.equal(seenSubIds[0], seenSubIds[1]);

  // 2. Split HubAdminPanel sections: spaces transition & invites create/copy/revoke.
  await run('HubUI.openSettings()');
  await flush();
  const panel = dialog.body.querySelector('#hubAdminPanel');
  panel.querySelector('[data-space-status="sp1"][data-next="closed"]').click();
  await flush();
  assert.equal(JSON.stringify(calls.at(-1)), JSON.stringify(['updateSpace', 'sp1', {status: 'closed'}]));
  assert.ok(panel.querySelector('[data-space-status="sp1"][data-next="active"]'));

  const invRoleTrigger = panel.querySelector('#hubAdmInvRole');
  invRoleTrigger.click();
  await flush();
  doc.querySelector('#selectMenu .select-menu-option[data-value="admin"]').click();
  await flush();
  setValue(panel.querySelector('#hubAdmInvNote'), '测试批次');
  panel.querySelector('#hubAdmCreateInv').click();
  await flush();
  assert.ok(panel.querySelector('[data-copy-invite="INV-NEW"]'));
  assert.match(panel.innerHTML, /INV-NEW.*管理员/);
  panel.querySelector('[data-copy-invite="INV-NEW"]').click();
  await flush();
  assert.ok(copied.includes('INV-NEW'));
  panel.querySelector('[data-revoke-invite="INV-NEW"]').click();
  await flush();
  assert.equal(panel.querySelector('[data-revoke-invite="INV-NEW"]'), null);
})().catch((error) => { console.error(error); process.exitCode = 1; });
"""
    result = run_node_script(script, timeout=10, check=False)
    assert result.returncode == 0, result.stderr
