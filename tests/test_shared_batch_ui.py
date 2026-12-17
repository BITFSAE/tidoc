"""Exercise shared-batch controls and the local scheduler in the real frontend."""

import pytest

from tests.frontend_helper import run_node_script
from tests.test_selection_performance import run_selection


def run_hub(script):
    harness = r"""
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);

let dialog, refreshed = 0, nextId = 0;
const timers = new Map(), calls = [], notices = [];
let settings = {connected: true, server_url: 'http://local.test', user_id: 'member', role: 'member'};
let links = {}, tick = {batches: {}, generation: 0};
let doc = null;

function el(tag = 'div', className = '', html = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (html != null) node.innerHTML = html;
  return node;
}

const ctx = createTsSandbox({
  assert,
  setTimeout(fn) { const id = ++nextId; timers.set(id, fn); return id; },
  clearTimeout(id) { timers.delete(id); },
  confirm: () => true,
  esc: (value) => String(value),
  uiIcon: () => '<svg></svg>',
  profileState: {
    profiles: [],
    currentProfileId: null,
    scheme: null,
  },
  filterState: {
    reviewFilter: '',
    quickView: 'all',
  },
  entryState: {
    entries: [],
  },
  batchState: {
    batches: [{id: 'batch', name: '采购'}],
    batchFilter: 'batch',
    currentBatch: null,
    hubScopeBatchId: '',
    hubScopeEntries: null,
  },
  toast: (message) => notices.push(message),
  taskProgress: () => ({close() {}}),
  refreshEntries: async () => { refreshed++; },
  loadBatches: async () => {},
  loadProfiles: async () => {},
  fmtMoney: (value) => String(value),
  isBatchReimbursed: (batch) => batch?.reimbursement_stage === 'reimbursed',
  isEntryReimbursed: () => false,
  closeEntryMenu: () => {},
  showContextMenu: () => {},
  Api: {
    hubSettings: async () => settings,
    hubBatchLinks: async () => ({batches: links}),
    hubSyncTick: async () => { calls.push('tick'); return tick; },
    hubSyncBatch: async (id) => { calls.push(['sync', id]); },
    hubStopBatchSync: async (id) => {
      calls.push(['stop', id]);
      const stopped = {space_id: 'nov', state: 'stopped', can_resume: true, message: '已停止同步'};
      links[id] = stopped;
      tick = {batches: links, generation: tick.generation};
      return {shared: stopped};
    },
    hubBatchSyncReport: async (id) => {
      calls.push(['report', id]);
      return {
        shared: links[id],
        report: {
          counts: { pushed: 1, locked: 1, unchanged: 2 },
          unchanged_count: 2,
          items: [
            { entry_id: 'e1', seller: '北理工', invoice_no: '001', total: '50', status: 'locked', message: '条目已被审核锁定' },
            { entry_id: 'e2', seller: '测试店', invoice_no: '002', total: '20', status: 'pushed', message: '已上传到共享区' },
          ],
        },
      };
    },
    hubDetachOtherSpaceEntries: async (id) => { calls.push(['detach', id]); links.batch.other_space_count = 0; },
    hubSetBatchAutoSync: async (id, enabled) => { calls.push(['auto', id, enabled]); },
    hubUnlinkBatch: async (id) => { calls.push(['unlink', id]); links = {}; },
    hubListSpaces: async () => ({spaces: [{id: 'nov', name: '十一月', status: 'active'}]}),
    hubLinkBatch: async (...args) => { calls.push(['link', ...args]); return {batch_id: 'batch'}; },
  },
}, {
  html: '<!doctype html><html><body><div id="hubBatchBar" class="hub-batch-bar hidden"></div><div id="modalRoot"></div><div id="toastRoot"></div></body></html>',
});

const context = ctx.sandbox;
doc = context.document;
const barEl = doc.querySelector('#hubBatchBar');
context.el = el;
context.$ = (selector) => (selector === '#hubBatchBar' ? barEl : doc.querySelector(selector));
context.mkBtn = (textContent, _style, onclick) => Object.assign(el('button'), {textContent, onclick});
context.modal = (options) => {
  const mask = el('div', 'modal-mask');
  const box = el('div', 'modal');
  const bodyWrap = el('div', 'modal-body');
  if (typeof options.body === 'string') {
    bodyWrap.innerHTML = options.body;
  } else if (options.body) {
    bodyWrap.appendChild(options.body);
  }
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

ctx.loadTsFile(path.join(FRONTEND_SRC, 'hub-ui.ts'));
const run = (code) => ctx.run(code);
const flush = async () => {
  await new Promise((resolve) => setImmediate(resolve));
  if (context.Vue?.nextTick) await context.Vue.nextTick();
  await new Promise((resolve) => setImmediate(resolve));
};
const setValue = (node, value) => {
  node.value = value;
  node.dispatchEvent(new context.Event('input', { bubbles: true }));
  node.dispatchEvent(new context.Event('change', { bubbles: true }));
};
const selectValue = async (node, value) => {
  const trigger = node?.classList?.contains('select-trigger')
    ? node
    : node?.querySelector?.('.select-trigger');
  assert.ok(trigger, 'SelectField trigger should exist');
  trigger.click();
  await flush();
  const options = [...doc.querySelectorAll('#selectMenu .select-menu-option')];
  const target = options.find((opt) => decodeURIComponent(opt.dataset.value || '') === value);
  assert.ok(target, `SelectField option "${value}" should exist`);
  target.click();
  await flush();
};
const setChecked = (node, checked) => {
  if (!!node.checked !== !!checked) node.click();
};
(async () => {
"""
    result = run_node_script(
        harness + script + "\n})().catch(e => {console.error(e); process.exitCode = 1;});",
        timeout=15,
        check=False,
    )
    assert result.returncode == 0, result.stderr


def test_only_enabled_batches_schedule_ticks_and_disconnection_cancels_them():
    run_hub(r"""
await run('HubUI.refreshState()');
assert.equal(timers.size, 0);
links = {batch: {space_id: 'nov', auto_sync: false}};
await run('HubUI.refreshState()');
assert.equal(timers.size, 0);
links.batch.auto_sync = true;
await run('HubUI.refreshState()');
assert.equal(timers.size, 1);
await run('HubUI.refreshState()');
assert.equal(timers.size, 1);
settings = {connected: false};
await run('HubUI.refreshState()');
assert.equal(timers.size, 0);
assert.equal(calls.length, 0);
assert.equal(run("HubUI.batchIndicatorHtml({id:'batch',name:'采购'})"), '');
""")


def test_manual_sync_refreshes_only_when_local_data_generation_changes():
    run_hub(r"""
links = {batch: {space_id: 'nov', auto_sync: false, state: 'manual'}};
await run('HubUI.refreshState()');
tick = {batches: links, generation: 2};
await run("HubUI.syncBatch({id:'batch'})");
assert.equal(refreshed, 1);
await run("HubUI.syncBatch({id:'batch'})");
assert.equal(refreshed, 1);
assert.equal(calls.filter(item => Array.isArray(item) && item[0] === 'sync').length, 2);
assert.match(run("HubUI.batchIndicatorHtml({id:'batch',name:'采购'})"), /共享批次/);
links.batch.state = 'conflict';
await run('HubUI.refreshState()');
assert.match(run("HubUI.batchIndicatorHtml({id:'batch',name:'采购'})"), /待核对/);
""")


def test_batch_leave_retry_keeps_completed_withdrawals_and_reports_partial_failure():
    run_hub(r"""
context.entryState.entries = ['a', 'b'].map(id => ({id, seller: id, batches: [{id: 'source'}],
  hub: {remote_entry_id: 'remote-' + id, space_id: 'old', server_url: 'http://local.test', review_state: 'submitted'}}));
context.batchState.batches.push({id: 'target', name: '下一批'});
links = {target: {space_id: 'next', server_url: 'http://local.test', user_id: 'member'}};
await run('HubUI.refreshState()');
let fail = true;
context.Api.hubWithdrawEntry = async (id) => {
  calls.push(['withdraw', id]);
  if (id === 'b' && fail) { fail = false; throw new Error('连接中断'); }
};
const pending = run("HubUI.confirmAndWithdrawBeforeBatchLeave(['a', 'b'], 'target')");
await flush();
assert.match(dialog.body.innerHTML, /移到「下一批」/);
assert.match(dialog.body.innerHTML, /需同步目标批次/);
await dialog.footer[1].onclick();
await flush();
assert.equal(dialog.closed, undefined);
assert.match(dialog.body.querySelector('#hubLeaveWithdrawStatus').textContent, /已撤回 1\/2 条，本地条目尚未移动/);
await dialog.footer[1].onclick();
assert.equal(await pending, true);
assert.deepEqual(calls.filter(c => Array.isArray(c) && c[0] === 'withdraw'),
  [['withdraw', 'a'], ['withdraw', 'b'], ['withdraw', 'b']]);
""")


def test_sync_destination_must_match_current_server_and_account():
    run_hub(r"""
await run('HubUI.refreshState()');
assert.equal(run("HubUI.canSyncBatch({id:'batch',shared_batch:{space_id:'s',server_url:'http://other',user_id:'member'}})"), false);
assert.equal(run("HubUI.canSyncBatch({id:'batch',shared_batch:{space_id:'s',server_url:'http://local.test',user_id:'other'}})"), false);
assert.equal(run("HubUI.canSyncBatch({id:'batch',shared_batch:{space_id:'s',server_url:'http://local.test',user_id:'member'}})"), true);
""")


def test_destination_preflight_rejects_closed_archived_and_unreachable_targets():
    run_hub(r"""
links = {batch: {space_id:'nov', server_url:'http://local.test', user_id:'member'}};
await run('HubUI.refreshState()');
context.Api.hubListSpaces = async () => ({spaces:[{id:'nov',status:'closed'}]});
assert.equal(await run("HubUI.validateBatchDestination('batch')"), false);
assert.match(notices.at(-1), /已截止/);
settings.role = 'admin';
await run('HubUI.refreshState()');
assert.equal(await run("HubUI.validateBatchDestination('batch')"), true);
context.Api.hubListSpaces = async () => ({spaces:[{id:'nov',status:'archived'}]});
assert.equal(await run("HubUI.validateBatchDestination('batch')"), false);
context.Api.hubListSpaces = async () => { throw new Error('网络中断'); };
assert.equal(await run("HubUI.validateBatchDestination('batch')"), false);
assert.match(notices.at(-1), /条目尚未移动/);
""")


def test_moving_to_shared_destination_syncs_only_after_move_and_honors_opt_out():
    run_selection(r"""
(async () => {
  const calls = [];
  let currentDialog, destinationBody;
  const flush = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (globalThis.Vue?.nextTick) await globalThis.Vue.nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  mkBtn = (text, _style, onclick) => Object.assign(makeNode(), {textContent: text, onclick});
  modal = opts => {
    currentDialog = {...opts, close() { opts.onClose?.(); }};
    destinationBody = opts.body;
    return currentDialog;
  };
  toast = () => {};
  loadBatches = async () => {};
  refreshEntries = async () => {};
  batchState.batchFilter = 'local';
  focusBatch = async () => {};
  batchState.batches = [{id:'local', name:'本地待办'}, {id:'shared', name:'团队待办', shared_batch:{space_id:'s'}}];
  HubUI = {
    batchInfo: b => b?.shared_batch,
    canSyncBatch: b => b?.id === 'shared',
    confirmAndWithdrawBeforeBatchLeave: async () => {calls.push('withdraw'); return true;},
    syncBatch: async b => {calls.push(['sync', b.id]);},
  };
  globalThis.Api = {
    batchesOfEntry: async () => [{id:'local'}],
    setEntriesBatch: async (ids, target) => calls.push(['move', ...ids, target]),
  };
  await addSelectionToBatch(['e1']);
  assert.match(destinationBody.innerHTML, /共享批次/);
  assert.match(destinationBody.innerHTML, /本地批次/);
  let options = [...destinationBody.querySelectorAll('[data-batch-destination]')];
  options[2].click();
  await flush();
  assert.equal(destinationBody.querySelector('#batchDestinationSync').hidden, false);
  await currentDialog.footer[2].onclick();
  assert.deepEqual(calls, ['withdraw', ['move','e1','shared'], ['sync','shared']]);
  calls.length = 0;
  await addSelectionToBatch(['e2']);
  options = [...destinationBody.querySelectorAll('[data-batch-destination]')];
  options[2].click();
  await flush();
  destinationBody.querySelector('#batchSyncAfterMove').click();
  await flush();
  await currentDialog.footer[2].onclick();
  assert.deepEqual(calls, ['withdraw', ['move','e2','shared']]);
  calls.length = 0;
  HubUI.confirmAndWithdrawBeforeBatchLeave = async () => false;
  await addSelectionToBatch(['e3']);
  options = [...destinationBody.querySelectorAll('[data-batch-destination]')];
  options[2].click();
  await flush();
  await currentDialog.footer[2].onclick();
  assert.deepEqual(calls, []);
  // Changing options while the destination check is pending must not start another move.
  let release;
  HubUI.validateBatchDestination = () => new Promise(resolve => {release = resolve;});
  HubUI.confirmAndWithdrawBeforeBatchLeave = async () => true;
  await addSelectionToBatch(['e4']);
  options = [...destinationBody.querySelectorAll('[data-batch-destination]')];
  options[2].click();
  await flush();
  const pending = currentDialog.footer[2].onclick();
  assert.equal(currentDialog.guard(), false);
  options[1].click();
  await flush();
  await currentDialog.footer[2].onclick();
  assert.deepEqual(calls, []);
  release(true);
  await pending;
  assert.deepEqual(calls, [['move', 'e4', 'shared'], ['sync', 'shared']]);
  assert.equal(currentDialog.guard(), true);
})().catch(error => {console.error(error); process.exitCode = 1;});
""")


def test_inaccessible_records_open_reasons_instead_of_an_empty_pull_preview():
    run_hub(r"""
links = {batch: {space_id: 'nov', state: 'conflict', conflict_count: 1, issue_count: 1,
  report_counts: {remote_unavailable: 1}, message: '审核状态未同步'}};
await run('HubUI.refreshState()');
assert.match(barEl.innerHTML, /审核状态未同步/);
assert.doesNotMatch(barEl.innerHTML, /data-hub-bar-changes/);
await run("HubUI.openBatchChanges({id:'batch',name:'采购'})");
assert.ok(calls.some(item => Array.isArray(item) && item[0] === 'report'));
assert.equal(notices.length, 0);
""")


def test_personal_login_uses_existing_account_and_honors_receive_choice():
    run_hub(r"""
settings = {connected: false, default_url: 'http://local.test'};
context.profileState.profiles = [{name: '示例成员'}];
context.Api.hubLogin = async (...args) => {
  calls.push(['login', ...args]);
  settings = {connected: true, server_url: args[0], user_id: 'fixed-member', name: args[1],
    role: 'member', auto_receive_batches: args[3]};
  return {hub: settings};
};
await run('HubUI.openSettings()');
assert.match(dialog.body.innerHTML, /个人登录码/);
assert.equal(dialog.body.querySelector('[name="hubJoinMode"]:checked').value, 'login');
setValue(dialog.body.querySelector('#hubServerUrl'), 'http://local.test');
setValue(dialog.body.querySelector('#hubLoginName'), '示例成员');
setValue(dialog.body.querySelector('#hubLoginCode'), 'TD-TEST-CODE');
setChecked(dialog.body.querySelector('#hubLoginAutoReceive'), false);
dialog.body.querySelector('#hubConnectBtn').click();
await flush();
assert.deepEqual(calls[0], ['login', 'http://local.test', '示例成员', 'TD-TEST-CODE', false]);
assert.equal(dialog.body.querySelector('#hubLoginCode'), null);
assert.doesNotMatch(dialog.body.innerHTML, /TD-TEST-CODE/);
assert.match(dialog.body.innerHTML, /自动接收我的新共享批次/);
assert.equal(refreshed, 1);
assert.equal(notices.some(message => /不正确|失败/.test(message)), false);
""")


def test_member_initialization_requires_ambiguous_choice_and_exports_after_apply():
    run_hub(r"""
context.Api.hubInitializeMembers = async (apply, choices) => {
  calls.push(['initialize', apply, choices]);
  return apply ? {assigned_count: 3} : {profiles: [
    {id: 'profile', name: '示例成员', reviewer: '审核人', user_id: '', entry_count: 3,
      candidates: [{id: 'existing', name: '示例成员', created_at: '2026-01-01'}]},
  ]};
};
await run('HubUI.openMemberSetup()');
assert.match(dialog.body.innerHTML, /有同名账号，请选择/);
assert.match(dialog.body.innerHTML, /查看、补材料和接收审核意见/);
await dialog.footer[1].onclick();
assert.equal(calls.filter(item => item[0] === 'initialize').length, 1);
assert.match(notices[0], /同名账号/);
await selectValue(dialog.body.querySelector('[data-member-profile="profile"]'), 'existing');
await dialog.footer[1].onclick();
const apply = calls.find(item => item[0] === 'initialize' && item[1]);
assert.equal(apply[2].profile, 'existing');
assert.equal(dialog.title, '报账人账号已分配');
context.Api.hubExportMemberAccounts = async () => ({path: '/fictional/member-accounts.xlsx', count: 1, missing_codes: 0});
await dialog.footer[1].onclick();
await flush();
assert.equal(dialog.title, '账号表格已导出');
assert.match(dialog.body.innerHTML, /表格含个人登录码/);
""")


def test_shared_settings_toggle_and_unlink_preserve_local_data():
    run_hub(r"""
links = {batch: {space_id: 'nov', space_name: '十一月', auto_sync: false, state: 'manual'}};
await run('HubUI.refreshState()');
await run("HubUI.openBatchSharing({id:'batch',name:'采购'})");
assert.equal(dialog.title, '共享设置');
const toggle = dialog.body.querySelector('#hubBatchAutoSync');
setChecked(toggle, true);
await flush();
assert.deepEqual(calls[0], ['auto', 'batch', true]);
assert.match(dialog.body.querySelector('[role="status"]').textContent, /已开启/);
await dialog.footer[0].onclick();
assert.deepEqual(calls[1], ['unlink', 'batch']);
assert.equal(dialog.closed, true);
assert.equal(refreshed, 1);
""")


def test_failed_auto_sync_toggle_restores_the_visible_setting():
    run_hub(r"""
links = {batch: {space_id: 'nov', auto_sync: false, state: 'manual'}};
context.Api.hubSetBatchAutoSync = async () => {throw new Error('保存失败');};
await run('HubUI.refreshState()');
await run("HubUI.openBatchSharing({id:'batch',name:'采购'})");
const toggle = dialog.body.querySelector('#hubBatchAutoSync');
setChecked(toggle, true);
await flush();
assert.equal(toggle.checked, false);
assert.equal(toggle.disabled, false);
assert.deepEqual(notices, ['保存失败']);
assert.equal(timers.size, 0);
""")


def test_old_account_tick_cannot_repaint_the_new_account():
    run_hub(r"""
links = {batch: {space_id:'nov', auto_sync:true, state:'synced'}};
await run('HubUI.refreshState()');
let finish;
context.Api.hubSyncTick = () => new Promise(resolve => {finish = resolve;});
const pending = run("HubUI.syncBatch({id:'batch'})");
await flush();
settings = {connected:false};
await run('HubUI.refreshState()');
finish({batches:{batch:{space_id:'secret',auto_sync:true,state:'synced'}},generation:99});
await pending;
assert.equal(refreshed, 0);
assert.equal(timers.size, 0);
assert.equal(run("HubUI.batchInfo({id:'batch'})"), null);
""")


def test_batch_menu_shares_the_clicked_batch_without_using_filtered_selection():
    run_selection(r"""
let connected = true, shared = null, menu, sharedBatch, syncedBatch;
globalThis.HubUI = {
  isConnected: () => connected, batchInfo: () => shared,
  openBatchSharing: batch => {sharedBatch = batch.id;},
  syncBatch: batch => {syncedBatch = batch.id;}, openBatchChanges() {},
};
showContextMenu = node => {menu = node;};
closeEntryMenu = () => {};
selectionState.selected = new Set(['unrelated']);
entryState.entries = [{id:'filtered-visible'}];
(async () => {
  openBatchMenu(0, 0, {id:'clicked', name:'采购'});
  await [...menu.children].find(node => node.innerHTML.includes('共享此批次')).onclick();
  assert.equal(sharedBatch, 'clicked');
  assert.deepEqual([...selectionState.selected], ['unrelated']);
  shared = {space_id:'nov'};
  openBatchMenu(0, 0, {id:'clicked', name:'采购'});
  await [...menu.children].find(node => node.innerHTML.includes('立即同步')).onclick();
  assert.equal(syncedBatch, 'clicked');
  connected = false;
  openBatchMenu(0, 0, {id:'clicked', name:'采购'});
  assert.equal([...menu.children].some(node => /共享|同步/.test(node.innerHTML)), false);
})().catch(e => {console.error(e); process.exitCode = 1;});
""")


def test_partial_other_space_routes_to_settings_and_detaches_old_links():
    run_hub(r"""
links = {
  batch: {
    space_id: 'dec', space_name: '十二月', auto_sync: false, state: 'partial',
    conflict_count: 0, other_space_count: 1, other_space_names: ['十一月'],
    message: '1 条仍关联「十一月」，未上传到当前批次',
  },
};
await run('HubUI.refreshState()');
assert.match(run("HubUI.batchIndicatorHtml({id:'batch',name:'采购'})"), /部分未上传/);
await run("HubUI.openBatchChanges({id:'batch',name:'采购'})");
assert.equal(dialog.title, '共享设置');
assert.match(dialog.body.innerHTML, /十一月/);
const detachBtn = dialog.body.querySelector('#hubDetachOtherSpaceBtn');
detachBtn.click();
await flush();
assert.deepEqual(calls[0], ['detach', 'batch']);
assert.deepEqual(calls[1], ['sync', 'batch']);
assert.equal(dialog.closed, true);
""")


def test_batch_bar_shows_status_without_hover_and_expands_report_with_stop():
    run_hub(r"""
links = {
  batch: {
    space_id: 'nov', space_name: '十一月', auto_sync: true, state: 'conflict',
    conflict_count: 2, issue_count: 2, message: '2 条未上传（锁定或冲突）',
  },
};
await run('HubUI.refreshState()');
await flush();
assert.match(run("HubUI.batchIndicatorHtml({id:'batch',name:'采购'})"), /待核对 2/);
assert.match(barEl.innerHTML, /2 条未上传（锁定或冲突）/);
assert.match(barEl.innerHTML, /查看明细 \(2\)/);

await run("HubUI.openBatchReport({id:'batch',name:'采购'})");
await flush();
assert.ok(calls.some(c => Array.isArray(c) && c[0] === 'report' && c[1] === 'batch'));
assert.match(barEl.innerHTML, /条目已被审核锁定/);
assert.match(barEl.innerHTML, /北理工/);

links.batch = {
  space_id: 'nov', space_name: '十一月', auto_sync: true, state: 'syncing',
  can_stop: true, message: '正在上传第 1 / 3 条',
};
await run('HubUI.refreshState()');
await flush();
assert.match(run("HubUI.batchIndicatorHtml({id:'batch',name:'采购'})"), /同步中/);
assert.match(barEl.innerHTML, /正在上传第 1 \/ 3 条/);
assert.match(barEl.innerHTML, /停止/);
await run("HubUI.stopBatchSync({id:'batch'})");
await flush();
assert.ok(calls.some(c => Array.isArray(c) && c[0] === 'stop' && c[1] === 'batch'));
assert.match(barEl.innerHTML, /继续同步/);

run(`globalThis.__reportErrCalls = 0; Api.hubBatchSyncReport = async () => {
  globalThis.__reportErrCalls += 1;
  throw new Error('网络忙，请重试');
}`);
links.batch = { space_id: 'nov', space_name: '采购', auto_sync: true, state: 'synced', message: '已是最新', last_sync: '2026-11-28T16:00:00Z' };
await run("HubUI.refreshState()");
await flush();
await run("HubUI.openBatchReport({id:'batch',name:'采购'})");
await flush();
assert.equal(run("globalThis.__reportErrCalls"), 1, '失败后不应无限重拉同步明细');
assert.match(barEl.innerHTML, /网络忙，请重试/);
assert.match(barEl.innerHTML, /重试/);
assert.doesNotMatch(barEl.innerHTML, /<span class="hub-batch-bar-msg">已是最新/);
""")


def test_unlinked_entry_detail_uses_subtle_header_icon_only_inside_shared_batch():
    run_hub(r"""
links = { batch: { space_id: 'nov', space_name: '十一月', auto_sync: false } };
await run('HubUI.refreshState()');
const unbatched = { id: 'e-local', seller: '商店', batches: [], hub: null };
assert.equal(run(`HubUI.detailBanner(${JSON.stringify(unbatched)})`), null);
// Entry outside any shared batch gets no single-entry upload icon.
assert.equal(run(`HubUI.detailHeaderAction(${JSON.stringify(unbatched)}, () => {})`), null);

// Unlinked entry inside a shared batch gets a direct header icon for that batch's shared space.
const inSharedBatch = { id: 'e-in-shared', seller: '商店', batches: [{ id: 'batch', name: '采购' }], hub: null };
const btn = run(`HubUI.detailHeaderAction(${JSON.stringify(inSharedBatch)}, () => {})`);
assert.ok(btn && btn.className === 'modal-head-action');
assert.equal(btn.getAttribute('aria-label'), '上传到当前共享区');

const linked = { id: 'e-hub', hub: { remote_entry_id: 'r1', server_url: 'http://local.test', space_name: '十一月', review_state: 'submitted' } };
assert.equal(run(`HubUI.detailHeaderAction(${JSON.stringify(linked)}, () => {})`), null);
assert.equal(run(`HubUI.detailBanner(${JSON.stringify(linked)})`).space, '十一月');
""")


def test_roster_sync_edit_user_conflict_setup_and_batch_bar_upgrade_ui():
    run_hub(r"""
settings = {connected: true, server_url: 'http://local.test', user_id: 'adm1', role: 'admin'};
links = {
  batch: {
    space_id: 'nov', space_name: '十一月', auto_sync: true, state: 'synced',
    reimbursement_needs_upgrade: true, message: '已是最新',
  },
};
await run('HubUI.refreshState()');
await flush();
assert.match(barEl.innerHTML, /共享进度需升级服务端/);

// 1. openRosterSync blocks unresolved conflicts and applies explicit choices.
context.Api.hubPreviewRosterSync = async () => ({
  preview_id: 'pv-1',
  local_profiles: [{id: 'p1', name: '王伟', reviewer: '甲'}],
  rows: [
    {user: {id: 'u1', name: '王伟', role: 'member'}, action: 'conflict', choice: '', conflict_reason: '映射冲突', local_candidates: [{id: 'p1', name: '王伟'}]},
    {user: {id: 'u2', name: '赵敏', role: 'member'}, action: 'create', choice: 'create', local_candidates: []},
  ],
});
context.Api.hubApplyRosterSync = async (choices, pid) => {
  calls.push(['rosterApply', choices, pid]);
  return {created: 1, updated: 0, bound: 1, unbound: 0};
};
await run('HubUI.openRosterSync()');
assert.match(dialog.body.innerHTML, /映射冲突/);
await dialog.footer[1].onclick();
assert.equal(calls.some(c => c[0] === 'rosterApply'), false);
assert.match(notices.at(-1), /请先处理/);

await selectValue(dialog.body.querySelector('[data-roster-user="u1"]'), 'bind:p1');
await dialog.footer[1].onclick();
assert.equal(JSON.stringify(calls.at(-1)), JSON.stringify(['rosterApply', {u1: 'bind:p1', u2: 'create'}, 'pv-1']));
assert.equal(dialog.closed, true);

// 2. openMemberSetup shows conflict hint and unbind option for already-bound profiles.
context.Api.hubInitializeMembers = async (apply, choices) => {
  if (!apply) {
    return {
      profiles: [{
        id: 'p1', name: '王伟', reviewer: '甲', user_id: '', bound_user_id: 'u1',
        binding_conflict: true, conflict_reason: '存在多管理员历史关联冲突',
        entry_count: 2, candidates: [{id: 'u1', name: '王伟', role: 'member', created_at: '2026-01-01T00:00:00Z'}],
      }],
    };
  }
  calls.push(['initMembers', choices]);
  return {assigned_count: 0};
};
await run('HubUI.openMemberSetup()');
assert.match(dialog.body.innerHTML, /hub-conflict-hint/);
const setupTrigger = dialog.body.querySelector('[data-member-profile="p1"] .select-trigger');
setupTrigger.click();
await flush();
const unbindOpt = doc.querySelector('#selectMenu .select-menu-option[data-value="unbind"]');
assert.ok(unbindOpt);
unbindOpt.click();
await flush();
await dialog.footer[1].onclick();
assert.equal(JSON.stringify(calls.at(-1)), JSON.stringify(['initMembers', {p1: 'unbind'}]));

// 3. Edit user role keeps revocation warning hidden on promotion and shows it only on demotion.
context.Api.hubUpdateUser = async (uid, fields) => {
  calls.push(['updateUser', uid, fields]);
  return {user: {id: uid, name: fields.name, role: fields.role}, credentials_revoked: fields.role === 'member'};
};
run(`HubUI.openEditUserDialog({id: 'u2', name: '赵敏', reviewer: '队长', role: 'member'})`);
const roleSel = dialog.body.querySelector('#hubEditUserRole');
const warnEl = dialog.body.querySelector('#hubRoleChangeWarn');
await selectValue(roleSel, 'admin');
assert.equal(warnEl.classList.contains('hidden'), true);
setValue(dialog.body.querySelector('#hubEditUserName'), '赵敏改');
setValue(dialog.body.querySelector('#hubEditUserReviewer'), '新队长');
await flush();
await dialog.footer[1].onclick();
assert.equal(JSON.stringify(calls.at(-1)), JSON.stringify(['updateUser', 'u2', {name: '赵敏改', reviewer: '新队长', role: 'admin'}]));
assert.match(notices.at(-1), /已保存「赵敏改」/);

run(`HubUI.openEditUserDialog({id: 'u3', name: '张无忌', reviewer: '', role: 'admin'})`);
const demoteSel = dialog.body.querySelector('#hubEditUserRole');
const demoteWarn = dialog.body.querySelector('#hubRoleChangeWarn');
await selectValue(demoteSel, 'member');
assert.equal(demoteWarn.classList.contains('hidden'), false);
setValue(dialog.body.querySelector('#hubEditUserName'), '张无忌');
await flush();
await dialog.footer[1].onclick();
assert.match(notices.at(-1), /撤销原登录码与会话/);

// 4. Opening Hub settings as a recently promoted member auto-refreshes role to admin.
settings = {connected: true, server_url: 'http://local.test', user_id: 'u2', name: '赵敏', role: 'member'};
await run('HubUI.refreshState()');
assert.equal(run('HubUI.isAdmin()'), false);
context.Api.hubListInvites = async () => ({invites: []});
context.Api.hubListUsers = async () => ({users: []});
context.Api.hubRefreshMe = async () => {
  settings = {...settings, role: 'admin'};
  // Background synchronization already updated SQLite, so the API sees no role delta.
  return {hub: settings, role_changed: false, name_changed: false};
};
await run('HubUI.openSettings()');
await flush();
assert.equal(run('HubUI.isAdmin()'), true);
assert.match(dialog.body.innerHTML, /id="hubAdminPanel"/);
""")


def test_updated_review_counts_filters_and_safe_retry_in_ui():
    run_hub(r"""
settings = {connected: true, server_url: 'http://local.test', user_id: 'adm1', role: 'admin'};
links = {
  batch: {
    space_id: 'nov', space_name: '十一月', auto_sync: true, state: 'synced',
    submitted_count: 1, needs_fix_count: 2, updated_count: 3, locked_count: 4, message: '已是最新',
  },
};
await run('HubUI.refreshState()');
await flush();
const indicator = run("HubUI.batchIndicatorHtml({id:'batch',name:'采购'})");
assert.doesNotMatch(indicator, /<span>.*待修改|<span>.*待复核/);
assert.match(indicator, /title="[^"]*待修改 2 · 待复核 3/);
assert.match(barEl.innerHTML, /data-hub-needs-fix[^>]*>\s*待修改 2\s*</);
assert.match(barEl.innerHTML, /data-hub-updated[^>]*>\s*待复核 3\s*</);
assert.doesNotMatch(barEl.innerHTML, /hub-batch-bar-meta[^<]*(待修改|待复核)/);
assert.match(barEl.innerHTML, /待审核 1/);
assert.match(barEl.innerHTML, /已审核 4/);

// Toggle 待复核 via setHubReviewFilter, preserving other filters and keeping count label.
let activeFilter = '';
context.setHubReviewFilter = (val) => {
  calls.push(['setHubFilter', val]);
  context.filterState.reviewFilter = activeFilter = val;
};
const filterSelectEl = el('select');
Object.defineProperty(filterSelectEl, 'value', {
  configurable: true,
  get() { return activeFilter; },
  set(v) { activeFilter = v; },
});
context.$ = (selector) => {
  if (selector === '#hubBatchBar') return barEl;
  if (selector === '#filterHubReview') return filterSelectEl;
  return doc.querySelector(selector);
};
links.batch = { ...links.batch, updated_count: 3 };
barEl.dataset.renderKey = '';
await run('HubUI.renderBatchBar()');
await flush();
barEl.querySelector('[data-hub-updated]').click();
assert.deepEqual(calls.at(-1), ['setHubFilter', 'updated']);
barEl.dataset.renderKey = '';
await run('HubUI.renderBatchBar()');
await flush();
assert.match(barEl.innerHTML, /data-hub-updated(?:="")?\s+aria-pressed="true"[^>]*>\s*待复核 3\s*</);
barEl.querySelector('[data-hub-updated]').click();
assert.deepEqual(calls.at(-1), ['setHubFilter', '']);

// When batchState.hubScopeEntries is populated for the active batch, sync bar counts follow the filtered scope.
context.batchState.hubScopeBatchId = 'batch';
context.batchState.hubScopeEntries = [
  {id: 's1', hub: {remote_entry_id: 'r1', server_url: 'http://local.test', space_id: 'nov', review_state: 'submitted'}},
  {id: 's2', hub: {remote_entry_id: 'r2', server_url: 'http://local.test', space_id: 'nov', review_state: 'needs_fix'}},
  {id: 's3', hub: {remote_entry_id: 'r3', server_url: 'http://local.test', space_id: 'other-space', review_state: 'needs_fix'}},
  {id: 's4', hub: {remote_entry_id: 'r4', server_url: 'http://local.test', space_id: 'nov', review_state: 'locked'}},
];
barEl.dataset.renderKey = '';
await run('HubUI.renderBatchBar()');
await flush();
assert.match(barEl.innerHTML, /待审核 1/);
assert.match(barEl.innerHTML, /已审核 1/);
assert.match(barEl.innerHTML, /data-hub-needs-fix[^>]*>\s*待修改 1\s*</);
assert.doesNotMatch(barEl.innerHTML, /data-hub-updated/);
context.batchState.hubScopeBatchId = '';
context.batchState.hubScopeEntries = null;

// openReviewDialog handles review_unconfirmed with same submissionId and avoids double refresh.
let reviewAttempts = 0;
const seenSubIds = [];
context.Api.hubReviewEntry = async (_eid, _st, _note, _push, subId) => {
  reviewAttempts++;
  seenSubIds.push(subId);
  if (reviewAttempts === 1) {
    const err = new Error('审核提交结果未确认，请重试');
    err.code = 'review_unconfirmed';
    throw err;
  }
  return {message: '已更新审核状态', link: {space_id: 'nov', review_state: 'locked'}};
};
context.__onDoneCalls = 0;
await run(`HubUI.openReviewDialog({id:'e1', hub:{remote_entry_id:'r1', server_url:'http://local.test', review_state:'updated', review_note:''}}, {onDone: async () => { globalThis.__onDoneCalls++; }})`);
const reviewTrigger = dialog.body.querySelector('#hubReviewState');
reviewTrigger.click();
await flush();
assert.match(doc.querySelector('#selectMenu').innerHTML, /审核通过并锁定/);
reviewTrigger.click();
await flush();
// Selecting needs_fix without reason is blocked before hitting API.
await selectValue(dialog.body.querySelector('#hubReviewState'), 'needs_fix');
setValue(dialog.body.querySelector('#hubReviewNote'), '   ');
await flush();
await dialog.footer[1].onclick();
assert.equal(reviewAttempts, 0);
assert.match(notices.at(-1), /退回原因/);
// Selecting locked submits and handles review_unconfirmed with same submissionId.
await selectValue(dialog.body.querySelector('#hubReviewState'), 'locked');
setValue(dialog.body.querySelector('#hubReviewNote'), '');
await flush();
const statusEl = dialog.body.querySelector('#hubReviewStatusMsg');
await dialog.footer[1].onclick();
await flush();
assert.notEqual(dialog.closed, true);
assert.equal(dialog.footer[1].textContent, '重试确认');
assert.match(statusEl.textContent, /未确认/);
await dialog.footer[1].onclick();
assert.equal(dialog.closed, true);
assert.equal(seenSubIds.length, 2);
assert.ok(seenSubIds[0]);
assert.equal(seenSubIds[0], seenSubIds[1]);
assert.equal(context.__onDoneCalls, 1);
assert.equal(refreshed, 0);
""")

    run_selection(r"""
const origQS = document.querySelector.bind(document);
document.querySelector = (sel) => {
  const n = origQS(sel);
  if (n && !n.closest) n.closest = () => n;
  return n;
};
if (!document.querySelectorAll) document.querySelectorAll = () => [];
let refreshCount = 0;
globalThis.refreshEntries = async () => { refreshCount++; };
globalThis.renderBatchFolders = () => {};
let railwayCleared = 0;
globalThis.RailwayUI = {
  active: () => railwayCleared === 0,
  appendFilters: (f) => { if (railwayCleared === 0) f.passenger_name = '张三'; },
  clearConditions: () => { railwayCleared++; },
  syncControls: () => {},
};
globalThis.HubUI = {
  isConnected: () => true,
  renderBatchBar() {},
};
batchState.batchFilter = 'batch-1';
filterState.groupBy = 'profile';
filterState.sortDir = 'asc';
selectionState.selected = new Set(['e1']);
filterState.profileFilter = 'prof-1';
filterState.keyword = '餐费';
filterState.amountMin = '100';
filterState.checkFilter = 'warning';
filterState.tagFilter = '电控';
filterState.notesFilter = 'yes';
filterState.paymentCountFilter = 'none';
filterState.quickView = 'incomplete';

// Ordinary review filter keeps all other filters (combinable).
setHubReviewFilter('updated');
assert.equal(filterState.reviewFilter, 'updated');
let filters = currentFilters();
assert.equal(filters.hub_review_state, 'updated');
assert.equal(filters.profile_id, 'prof-1');
assert.equal(filters.keyword, '餐费');
assert.equal(filters.batch_id, 'batch-1');
assert.equal(filterState.quickView, 'incomplete');
assert.equal(hasAnyFilter(), true);

// Clearing review filter restores all review states while preserving other active filters and batch.
const beforeRefresh = refreshCount;
setHubReviewFilter('');
assert.equal(refreshCount, beforeRefresh + 1, '应只刷新一次');
filters = currentFilters();
assert.equal(filters.hub_review_state, undefined);
assert.equal(filters.batch_id, 'batch-1');
assert.equal(filters.profile_id, 'prof-1');
assert.equal(filters.keyword, '餐费');
assert.equal(filters.amount_min, '100');
assert.equal(filters.check_status, 'warning');
assert.deepEqual(filters.tags, ['电控']);
assert.equal(filters.has_notes, 'yes');
assert.equal(filters.payment_count, 'none');
assert.equal(filters.passenger_name, '张三');
assert.equal(filterState.quickView, 'incomplete');
assert.equal(filterState.groupBy, 'profile');
assert.equal(filterState.sortDir, 'asc');
assert.deepEqual([...selectionState.selected], ['e1']);
assert.equal(railwayCleared, 0);

// Direct locked filter & clearAllFilters reset (clearAllFilters DOES clear batchFilter).
setHubReviewFilter('locked');
assert.equal(currentFilters().hub_review_state, 'locked');
clearAllFilters();
assert.equal(filterState.reviewFilter, '');
assert.equal(batchState.batchFilter, '');
assert.equal(currentFilters().hub_review_state, undefined);
""")


def test_quick_single_review_return_revert_and_member_isolation():
    run_hub(r"""
// 1. Member sees no admin review actions and batch review button stays hidden.
settings = {connected: true, server_url: 'http://local.test', user_id: 'm1', role: 'member'};
await run('HubUI.refreshState()');
assert.equal(!run('HubUI.batchReviewAvailable()'), true);
const subEntry = {id: 'e1', seller: '商店A', hub: {remote_entry_id: 'r1', server_url: 'http://local.test', review_state: 'submitted', review_note: '旧意见'}};
assert.equal(run(`HubUI.canQuickApprove(${JSON.stringify(subEntry)})`), false);
assert.equal(run(`HubUI.canQuickReturn(${JSON.stringify(subEntry)})`), false);
assert.equal(run(`HubUI.canRevertReview(${JSON.stringify(subEntry)})`), false);

// 2. Admin sees quick actions for eligible current-hub entries only.
settings = {connected: true, server_url: 'http://local.test', user_id: 'adm1', role: 'admin'};
// 本地批次未关联共享区时批量审核按钮同样隐藏。
links = {};
await run('HubUI.refreshState()');
assert.equal(!run('HubUI.batchReviewAvailable()'), true);
// 切到共享批次后恢复显示。
links = {batch: {space_id: 'nov', space_name: '十一月'}};
await run('HubUI.refreshState()');
assert.equal(!run('HubUI.batchReviewAvailable()'), false);
// 「未进批次」看板没有可审核的共享条目，隐藏按钮。
context.batchState.batchFilter = 'unbatched';
await run('HubUI.refreshState()');
assert.equal(!run('HubUI.batchReviewAvailable()'), true);
// 回到共享批次继续核对单条快捷审核条件。
context.batchState.batchFilter = 'batch';
await run('HubUI.refreshState()');
assert.equal(!run('HubUI.batchReviewAvailable()'), false);
const lockedEntry = {id: 'e2', seller: '商店B', hub: {remote_entry_id: 'r2', server_url: 'http://local.test', review_state: 'locked'}};
const withdrawnEntry = {id: 'e3', seller: '商店C', hub: {remote_entry_id: 'r3', server_url: 'http://local.test', review_state: 'withdrawn'}};
const otherServerEntry = {id: 'e4', seller: '商店D', hub: {remote_entry_id: 'r4', server_url: 'http://other.test', review_state: 'submitted'}};
assert.equal(run(`HubUI.canQuickApprove(${JSON.stringify(subEntry)})`), true);
assert.equal(run(`HubUI.canQuickReturn(${JSON.stringify(subEntry)})`), true);
assert.equal(run(`HubUI.canRevertReview(${JSON.stringify(lockedEntry)})`), true);
assert.equal(run(`HubUI.canQuickApprove(${JSON.stringify(lockedEntry)})`), false);
assert.equal(run(`HubUI.canQuickApprove(${JSON.stringify(withdrawnEntry)})`), false);
assert.equal(run(`HubUI.canQuickApprove(${JSON.stringify(otherServerEntry)})`), false);
assert.equal(run(`HubUI.cardBadge(${JSON.stringify(lockedEntry)})`).label, '已审核');

// 3. Direct quickApproveEntry clears old return note, guards duplicates, and respects beforeSubmit=false.
let resolveReview;
const reviewCalls = [];
context.Api.hubReviewEntry = (eid, st, note, push, subId) => {
  reviewCalls.push({eid, st, note, push, subId});
  if (eid === 'e1') return new Promise(resolve => { resolveReview = resolve; });
  return Promise.resolve({link: {review_state: st}});
};
// beforeSubmit returning false aborts cleanly without calling API.
const aborted = await run(`HubUI.quickApproveEntry(${JSON.stringify(subEntry)}, {beforeSubmit: async () => false})`);
assert.equal(aborted, false);
assert.equal(reviewCalls.length, 0);

// In-flight duplicate click is ignored.
const p1 = run(`HubUI.quickApproveEntry(${JSON.stringify(subEntry)})`);
const p2 = run(`HubUI.quickApproveEntry(${JSON.stringify(subEntry)})`);
await flush();
assert.equal(reviewCalls.length, 1);
assert.equal(reviewCalls[0].st, 'locked');
assert.equal(reviewCalls[0].note, '', '直接通过应清除旧退回意见');
assert.equal(reviewCalls[0].push, true);
assert.ok(reviewCalls[0].subId);
resolveReview({link: {review_state: 'locked'}});
assert.equal(await p1, true);
assert.equal(await p2, false);
assert.equal(refreshed, 1);

// 4. quickRevertReview restores locked -> submitted.
const reverted = await run(`HubUI.quickRevertReview(${JSON.stringify(lockedEntry)})`);
assert.equal(reverted, true);
assert.equal(reviewCalls.at(-1).st, 'submitted');
assert.equal(reviewCalls.at(-1).eid, 'e2');

// 5. Compact openReturnDialog requires non-empty reason and supports filling check hints.
const entryWithChecks = {
  id: 'e5', seller: '商店E',
  check_lines: [{text: '付款截图缺失', reviewed: false}],
  hub: {remote_entry_id: 'r5', server_url: 'http://local.test', review_state: 'submitted', review_note: ''},
};
await run(`HubUI.openReturnDialog(${JSON.stringify(entryWithChecks)})`);
assert.equal(dialog.title, '退回修改');
setValue(dialog.body.querySelector('#hubReturnNote'), '  ');
await flush();
await dialog.footer[1].onclick();
assert.equal(reviewCalls.filter(c => c.eid === 'e5').length, 0);
setValue(dialog.body.querySelector('#hubReturnNote'), '付款截图模糊，请重拍');
await flush();
await dialog.footer[1].onclick();
assert.equal(reviewCalls.at(-1).eid, 'e5');
assert.equal(reviewCalls.at(-1).st, 'needs_fix');
assert.equal(reviewCalls.at(-1).note, '付款截图模糊，请重拍');
assert.equal(dialog.closed, true);
""")


def test_batch_review_dialog_confirm_retry_stop_and_account_switch():
    run_hub(r"""
settings = {connected: true, server_url: 'http://local.test', user_id: 'adm1', role: 'admin'};
await run('HubUI.refreshState()');

const entries = [
  {id: 'e1', seller: '商家1', invoice_no: '001', hub: {remote_entry_id: 'r1', server_url: 'http://local.test', review_state: 'submitted'}},
  {id: 'e2', seller: '商家2', invoice_no: '002', hub: {remote_entry_id: 'r2', server_url: 'http://local.test', review_state: 'updated'}},
  {id: 'e3', seller: '商家3', invoice_no: '003', hub: {remote_entry_id: 'r3', server_url: 'http://local.test', review_state: 'needs_fix', review_note: '旧意见'}},
  {id: 'e4', seller: '商家4', invoice_no: '004', hub: {remote_entry_id: 'r4', server_url: 'http://local.test', review_state: 'locked'}},
  {id: 'e5', seller: '商家5', invoice_no: '005', hub: {remote_entry_id: 'r5', server_url: 'http://local.test', review_state: 'withdrawn'}},
  {id: 'e6', seller: '商家6', invoice_no: '006', hub: null},
];
// e3 is outside current filtered entryState.entries to verify hidden-selected resolution.
context.entryState.entries = entries.filter(e => e.id !== 'e3');
context.Api.getEntry = async (id) => entries.find(e => e.id === id) || null;

// 1. Batch approve: partial success + conflict + review_unconfirmed, single refresh, retry only non-ok with reused submissionId.
const seen = [];
let e2Calls = 0, e3Calls = 0;
context.Api.hubReviewEntry = async (eid, st, note, _push, subId) => {
  seen.push({eid, st, note, subId});
  if (eid === 'e2' && ++e2Calls === 1) {
    const err = new Error('审核提交结果未确认');
    err.code = 'review_unconfirmed';
    throw err;
  }
  if (eid === 'e3' && ++e3Calls === 1) {
    const err = new Error('版本冲突');
    err.status = 409;
    throw err;
  }
  return {link: {review_state: st}};
};

refreshed = 0;
await run("HubUI.openBatchReviewDialog(['e1','e2','e3','e4','e5','e6'])");
assert.equal(dialog.title, '批量审核');
assert.match(dialog.body.querySelector('#hubBatchApproveSummary').innerHTML, /含当前筛选外 1 条/);
assert.match(dialog.body.querySelector('#hubBatchApproveSummary').innerHTML, /已审核 1 条/);
assert.match(dialog.body.querySelector('#hubBatchApproveSummary').innerHTML, /已撤回 1 条/);
assert.match(dialog.body.querySelector('#hubBatchApproveSummary').innerHTML, /未关联当前共享区 1 条/);
assert.equal(dialog.footer[1].textContent, '通过 3 条');

// First round: e1 ok, e2 unconfirmed, e3 conflict; single refresh at end.
await dialog.footer[1].onclick();
await flush();
assert.equal(refreshed, 1, '批量审核结束后应只全表刷新一次');
assert.notEqual(dialog.closed, true);
assert.match(dialog.body.querySelector('#hubBatchApproveResult').innerHTML, /未确认/);
assert.match(dialog.body.querySelector('#hubBatchApproveResult').innerHTML, /版本冲突/);
assert.match(dialog.footer[1].textContent, /重试失败\/未确认（2 条）/);

// Second round (retry): e1 must NOT be repeated; e2 must reuse same submissionId; e3 gets fresh submissionId.
const e2FirstSub = seen.find(x => x.eid === 'e2').subId;
const e3FirstSub = seen.find(x => x.eid === 'e3').subId;
await dialog.footer[1].onclick();
assert.equal(dialog.closed, true);
assert.equal(refreshed, 2);
assert.equal(seen.filter(x => x.eid === 'e1').length, 1, '已成功项不应重复提交');
const e2Subs = seen.filter(x => x.eid === 'e2').map(x => x.subId);
assert.equal(e2Subs.length, 2);
assert.equal(e2Subs[0], e2Subs[1], '未确认项重试应复用原 submissionId');
const e3Subs = seen.filter(x => x.eid === 'e3').map(x => x.subId);
assert.equal(e3Subs.length, 2);
assert.notEqual(e3Subs[0], e3Subs[1]);

// 2. Batch return (needs_fix): requires reason, skips locked & withdrawn.
seen.length = 0;
context.Api.hubReviewEntry = async (eid, st, note, _push, subId) => {
  seen.push({eid, st, note, subId});
  return {link: {review_state: st}};
};
await run("HubUI.openBatchReviewDialog(['e1','e4','e5'], {initialAction: 'needs_fix'})");
assert.equal(dialog.footer[1].textContent, '退回 1 条');
setValue(dialog.body.querySelector('#hubBatchReturnNote'), '  ');
await flush();
await dialog.footer[1].onclick();
assert.equal(seen.length, 0, '批量退回缺少原因时不应调用 API');
setValue(dialog.body.querySelector('#hubBatchReturnNote'), '请补充付款截图');
await flush();
await dialog.footer[1].onclick();
assert.equal(dialog.closed, true);
assert.equal(seen.length, 1);
assert.equal(seen[0].eid, 'e1');
assert.equal(seen[0].st, 'needs_fix');
assert.equal(seen[0].note, '请补充付款截图');

// 3. Batch revert (submitted): only targets locked, skips submitted & withdrawn.
seen.length = 0;
await run("HubUI.openBatchReviewDialog(['e1','e4','e5'], {initialAction: 'submitted'})");
assert.equal(dialog.footer[1].textContent, '恢复 1 条');
await dialog.footer[1].onclick();
assert.equal(dialog.closed, true);
assert.equal(seen.length, 1);
assert.equal(seen[0].eid, 'e4');
assert.equal(seen[0].st, 'submitted');

// 4. Stop mid-run: in-flight completes, unstarted not dispatched.
const bigEntries = ['b1','b2','b3','b4','b5'].map((id) => ({
  id, seller: id, hub: {remote_entry_id: 'r-' + id, server_url: 'http://local.test', review_state: 'submitted'},
}));
context.entryState.entries = bigEntries;
const resolvers = [];
const dispatched = [];
context.Api.hubReviewEntry = (eid) => {
  dispatched.push(eid);
  return new Promise(resolve => { resolvers.push(() => resolve({link: {review_state: 'locked'}})); });
};
await run("HubUI.openBatchReviewDialog(['b1','b2','b3','b4','b5'])");
const runPromise = dialog.footer[1].onclick();
await flush();
assert.equal(dispatched.length, 3, '最多 3 并发');
dialog.footer[0].onclick(); // click 停止
while (resolvers.length) resolvers.shift()();
await runPromise;
await flush();
assert.equal(dispatched.length, 3, '停止后未开始的条目不应再发送');
assert.match(dialog.body.querySelector('#hubBatchApproveResult').innerHTML, /已停止/);
assert.match(dialog.footer[1].textContent, /继续通过（2 条）/);

// 5. Account switch mid-run: stops immediately and does NOT refresh new account UI.
refreshed = 0;
const switchResolvers = [];
context.Api.hubReviewEntry = () => new Promise(resolve => {
  switchResolvers.push(() => resolve({link: {review_state: 'locked'}}));
});
await run("HubUI.openBatchReviewDialog(['b1','b2','b3','b4'])");
const pSwitch = dialog.footer[1].onclick();
await flush();
settings = {connected: false};
await run('HubUI.refreshState()');
while (switchResolvers.length) switchResolvers.shift()();
await pSwitch;
await flush();
assert.equal(refreshed, 0, '切号/断开后旧批量结果不应刷新新界面');
assert.match(dialog.body.querySelector('#hubBatchApproveStatus').textContent, /已变更|已停止/);
""")


def test_list_entries_hub_review_scope_matches_batch_counts(tmp_path):
    """Backend list_entries(hub_review_state=...) matches _compute_batch_review_counts across server/space/owner."""
    from tidoc.api import Api
    from tidoc.engine.models import ParsedInvoice
    from tidoc.services import hub_sync
    from tidoc.services.hub_batch_sync import _write_batch_links

    api = Api(str(tmp_path / "data"))
    try:
        pid = api.create_profile("示例队员", "示例审核人", True)["data"]["id"]
        e_mine = api.entries.create(pid, parsed=ParsedInvoice(invoice_no="26999000000000000801"))
        e_other_owner = api.entries.create(pid, parsed=ParsedInvoice(invoice_no="26999000000000000802"))
        e_other_space = api.entries.create(pid, parsed=ParsedInvoice(invoice_no="26999000000000000803"))
        e_other_server = api.entries.create(pid, parsed=ParsedInvoice(invoice_no="26999000000000000804"))
        bid = api.create_batch("十一月", "", [e_mine, e_other_owner, e_other_space, e_other_server])["data"]["id"]

        for eid, url, sid, owner in [
            (e_mine, "http://hub-a.test", "space-1", "u-member"),
            (e_other_owner, "http://hub-a.test", "space-1", "u-someone-else"),
            (e_other_space, "http://hub-a.test", "space-old", "u-member"),
            (e_other_server, "http://hub-b.test", "space-1", "u-member"),
        ]:
            hub_sync.upsert_hub_link(
                api.db.conn,
                eid,
                server_url=url,
                space_id=sid,
                space_name="十一月",
                remote_entry={
                    "id": f"rem-{eid}",
                    "revision": 1,
                    "owner_user_id": owner,
                    "owner_name": "成员",
                    "review_state": "needs_fix",
                    "review_note": "请补充",
                },
                synced_at="2026-11-29T10:00:00",
            )
        _write_batch_links(
            api.db.conn,
            {bid: {"space_id": "space-1", "space_name": "十一月", "server_url": "http://hub-a.test", "user_id": "u-member", "auto_sync": False}},
        )
        api.db.conn.commit()

        # Disconnected: returns empty.
        assert api.list_entries({"batch_id": bid, "hub_review_state": "needs_fix"})["data"] == []

        # Connected as member: only e_mine matches server + space + owner, matching needs_fix_count == 1.
        api._save_hub_config({"server_url": "http://hub-a.test", "user_id": "u-member", "role": "member", "name": "队员"})
        api._save_hub_token("tok-member")
        counts_member = api.hub_batch_links()["data"]["batches"][bid]
        rows_member = api.list_entries({"batch_id": bid, "hub_review_state": "needs_fix"})["data"]
        assert counts_member["needs_fix_count"] == 1
        assert [r["id"] for r in rows_member] == [e_mine]

        # Connected as admin on same server & space: sees both e_mine and e_other_owner, still excludes other_space & other_server.
        _write_batch_links(
            api.db.conn,
            {bid: {"space_id": "space-1", "space_name": "十一月", "server_url": "http://hub-a.test", "user_id": "u-admin", "auto_sync": False}},
        )
        api._save_hub_config({"server_url": "http://hub-a.test", "user_id": "u-admin", "role": "admin", "name": "管理员"})
        api._save_hub_token("tok-admin")
        counts_admin = api.hub_batch_links()["data"]["batches"][bid]
        rows_admin = api.list_entries({"batch_id": bid, "hub_review_state": "needs_fix"})["data"]
        assert counts_admin["needs_fix_count"] == 2
        assert {r["id"] for r in rows_admin} == {e_mine, e_other_owner}
    finally:
        api.db.close()


def test_direct_detail_push_update_and_member_scope_counts():
    run_hub(r"""
settings = {connected: true, server_url: 'http://local.test', user_id: 'm1', role: 'member'};
links = {
  batch: {
    space_id: 'nov', space_name: '十一月', auto_sync: false, state: 'manual',
    submitted_count: 9, needs_fix_count: 9, updated_count: 9, locked_count: 9,
  },
};
await run('HubUI.refreshState()');

// Member scope counts ignore other members' entries in batchState.hubScopeEntries.
context.batchState.hubScopeBatchId = 'batch';
context.batchState.hubScopeEntries = [
  {id: 'm_mine', hub: {remote_entry_id: 'r1', server_url: 'http://local.test', space_id: 'nov', owner_user_id: 'm1', review_state: 'needs_fix'}},
  {id: 'm_other', hub: {remote_entry_id: 'r2', server_url: 'http://local.test', space_id: 'nov', owner_user_id: 'm2', review_state: 'needs_fix'}},
  {id: 'm_legacy', hub: {remote_entry_id: 'r3', server_url: 'http://local.test', space_id: 'nov', owner_user_id: '', review_state: 'updated'}},
];
barEl.dataset.renderKey = '';
await run('HubUI.renderBatchBar()');
await flush();
assert.match(barEl.innerHTML, /data-hub-needs-fix[^>]*>\s*待修改 1\s*</);
assert.match(barEl.innerHTML, /data-hub-updated[^>]*>\s*待复核 1\s*</);

// Direct push from detail banner uploads directly to entry.hub.space_id without opening space picker.
let modalOpened = 0;
const origModal = context.modal;
context.modal = (opts) => { modalOpened++; return origModal(opts); };
const pushedCalls = [];
context.Api.hubPreparePush = async (spaceId, entryIds) => {
  pushedCalls.push(['prepare', spaceId, entryIds]);
  return {plan_id: 'plan-1'};
};
context.Api.hubPushEntries = async (spaceId, entryIds, spaceName, planId) => {
  pushedCalls.push(['push', spaceId, entryIds, spaceName, planId]);
  return {pushed: [{entry_id: entryIds[0]}]};
};
context.__linkedEntry = {
  id: 'e1',
  hub: {remote_entry_id: 'r1', server_url: 'http://local.test', space_id: 'nov', space_name: '十一月', review_state: 'needs_fix'},
};
context.__pushBtn = Object.assign(el('button'), {textContent: '上传更新', disabled: false});
doc.body.appendChild(context.__pushBtn);
context.__onDoneCount = 0;
const ok = await run("HubUI.pushEntryUpdate(__linkedEntry, { button: __pushBtn, onDone: async () => { __onDoneCount++; } })");
assert.equal(ok, true);
assert.equal(modalOpened, 0, '已关联条目上传更新不应弹出选择批次窗口');
assert.equal(JSON.stringify(pushedCalls), JSON.stringify([
  ['prepare', 'nov', ['e1']],
  ['push', 'nov', ['e1'], '十一月', 'plan-1'],
]));
assert.equal(context.__onDoneCount, 1);
assert.equal(context.__pushBtn.textContent, '上传更新');
assert.equal(context.__pushBtn.disabled, false);
assert.match(notices.at(-1), /已上传更新/);

// A withdrawn entry uses its current shared batch; local-only entries stay withdrawn.
links.next = {space_id: 'dec', space_name: '十二月', server_url:'http://local.test', user_id:'m1'};
await run('HubUI.refreshState()');
context.__movedEntry = {id:'moved', batches:[{id:'next'}],
  hub:{remote_entry_id:'old',server_url:'http://local.test',space_id:'nov',review_state:'withdrawn'}};
pushedCalls.length = 0;
assert.equal(await run('HubUI.pushEntryUpdate(__movedEntry)'), true);
assert.equal(pushedCalls[0][1], 'dec');
assert.equal(pushedCalls[1][1], 'dec');
assert.equal(run('HubUI.detailBanner(__movedEntry)').canPush, false);
context.__movedEntry.batches = [];
pushedCalls.length = 0;
assert.equal(await run('HubUI.pushEntryUpdate(__movedEntry)'), false);
assert.equal(pushedCalls.length, 0);

// Conflict during direct push opens conflict merge prompt instead of silently failing.
context.Api.hubPushEntries = async () => ({conflicts: [{entry_id: 'e1', error: '远端有新版本'}]});
const conflictOk = await run("HubUI.pushEntryUpdate(__linkedEntry, { button: __pushBtn })");
assert.equal(conflictOk, false);
assert.equal(modalOpened, 1);
assert.equal(dialog.title, '需要核对版本变化');
""")


def test_shared_batch_cloud_marks_in_destination_cards_and_menu():
    run_selection(r"""
(async () => {
  window.TidocIcons = { icon: (name) => `<svg data-icon="${name}"></svg>` };
  let destinationBody;
  mkBtn = (text, _style, onclick) => Object.assign(makeNode(), {textContent: text, onclick});
  modal = (opts) => {
    destinationBody = opts.body;
    return {close() { opts.onClose?.(); }};
  };
  loadBatches = async () => {};
  batchState.batches = [
    {id: 'local', name: '本地待办', stats: {count: 2}},
    {id: 'shared', name: '团队待办', shared_batch: {space_id: 's1', space_name: '团队待办', state: 'manual'}},
  ];
  AdapterUI = { cardActions: () => '', settings: () => ({}), bindCardActions: () => {} };
  HubUI = {
    isConnected: () => true,
    isAdmin: () => false,
    batchInfo: (b) => b?.shared_batch || null,
    batchIndicatorHtml: (b) => (b?.shared_batch ? `<span class="batch-shared-mark">${uiIcon('cloud')}</span>` : ''),
    canSyncBatch: () => true,
    cardBadge: () => null,
    matchesCurrentHub: () => false,
    entrySharedBatch: () => ({batch: batchState.batches[1], shared: batchState.batches[1].shared_batch}),
  };
  globalThis.Api = {
    batchesOfEntry: async () => [{id: 'local'}],
  };

  await addSelectionToBatch(['e1']);
  assert.match(
    destinationBody.querySelector('[data-batch-destination="shared"] .batch-destination-title').innerHTML,
    /<b>团队待办<\/b>.*<span class="batch-shared-mark"><svg data-icon="cloud"><\/svg><\/span>/,
  );
  const localTitle = destinationBody.querySelector('[data-batch-destination="local"] .batch-destination-title');
  assert.match(localTitle.innerHTML, /<b>本地待办<\/b>/);
  assert.equal(localTitle.querySelector('.batch-shared-mark'), null);

  // Fallback cloud mark when HubUI.batchIndicatorHtml is unavailable (e.g., offline cache).
  HubUI.batchIndicatorHtml = () => '';
  await addSelectionToBatch(['e1']);
  assert.match(
    destinationBody.querySelector('[data-batch-destination="shared"] .batch-destination-title').innerHTML,
    /<b>团队待办<\/b>.*<span class="batch-shared-mark"[^>]*><svg data-icon="cloud"><\/svg><\/span>/,
  );

  // Card batch badge distinguishes shared batches with a cloud icon via batchState.batches lookup.
  batchState.batchFilter = '';
  const sharedCard = renderTestCard({
    id: 'e_shared',
    total: 100,
    batches: [{id: 'shared', name: '团队待办'}, {id: 'local', name: '本地待办'}],
  });
  const cardHtml = [...sharedCard.children].map((c) => c.innerHTML).join('');
  assert.match(cardHtml, /class="badge batch badge-action is-shared"[^>]*data-tooltip="共享批次：团队待办"[^>]*><svg data-icon="cloud"><\/svg>(?:<!--v-if-->)?<span class="badge-batch-name">团队待办<\/span>/);
  assert.match(cardHtml, /class="badge batch badge-action"[^>]*data-tooltip="报账批次：本地待办"[^>]*>(?:<!--v-if-->)*<span class="badge-batch-name">本地待办<\/span>/);

  // Entry context menu uses cloudUpload for sharing upload so it stays distinct from cloud OCR.
  let menuNode;
  showContextMenu = (menu) => { menuNode = menu; };
  updateState.ocrStatus = {available: true};
  openEntryMenu(0, 0, {id: 'e_shared', batches: [{id: 'shared', name: '团队待办'}]});
  const menuHtml = [...menuNode.children].map((c) => c.innerHTML).join('');
  assert.match(menuHtml, /<svg data-icon="cloud"><\/svg><span>云识别<\/span>/);
  assert.match(menuHtml, /<svg data-icon="cloudUpload"><\/svg><span>上传到当前共享区<\/span>/);
})().catch(error => {console.error(error); process.exitCode = 1;});
""")
