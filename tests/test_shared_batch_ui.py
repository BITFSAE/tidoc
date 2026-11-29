"""Exercise shared-batch controls and the local scheduler in the real frontend."""

import shutil
import subprocess
from pathlib import Path

import pytest

from tests.test_selection_performance import run_selection


def run_hub(script):
    node = shutil.which("node")
    if not node:
        pytest.skip("需要 Node 执行前端源码")
    source = Path(__file__).resolve().parents[1] / "tidoc/web/hub-ui.js"
    harness = r"""
const assert = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs');
let dialog, refreshed = 0, nextId = 0;
const timers = new Map(), calls = [], notices = [];
let settings = {connected: true, server_url: 'http://local.test', user_id: 'member', role: 'member'};
let links = {}, tick = {batches: {}, generation: 0};
function el(_tag, _className, html = '') {
  const children = new Map();
  return {classList: {toggle() {}, add() {}, remove() {}}, disabled: false, checked: false, value: '', innerHTML: html,
    textContent: '', appendChild() {}, focus() {}, addEventListener() {},
    querySelector(selector) {
      if (!children.has(selector)) children.set(selector, el());
      return children.get(selector);
    },
    querySelectorAll() { return []; },
  };
}
const barEl = Object.assign(el(), {
  className: 'hub-batch-bar hidden',
});
const context = vm.createContext({
  assert, console, el, esc: value => String(value), uiIcon: () => '<svg></svg>',
  $: (selector) => (selector === '#hubBatchBar' ? barEl : null), document: {querySelectorAll: () => []},
  State: {batches: [{id: 'batch', name: '采购'}], batchFilter: 'batch'},
  setTimeout(fn) { const id = ++nextId; timers.set(id, fn); return id; },
  clearTimeout(id) {timers.delete(id);},
  toast: (message) => notices.push(message), confirm: () => true,
  taskProgress: () => ({close() {}}),
  refreshEntries: async () => {refreshed++;}, loadBatches: async () => {},
  mkBtn: (textContent, _style, onclick) => ({...el(), textContent, onclick}),
  modal(options) {dialog = {...options, close() {this.closed = true;}}; return dialog;},
  Api: {
    hubSettings: async () => settings,
    hubBatchLinks: async () => ({batches: links}),
    hubSyncTick: async () => {calls.push('tick'); return tick;},
    hubSyncBatch: async (id) => {calls.push(['sync', id]);},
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
    hubDetachOtherSpaceEntries: async (id) => {calls.push(['detach', id]); links.batch.other_space_count = 0;},
    hubSetBatchAutoSync: async (id, enabled) => {calls.push(['auto', id, enabled]);},
    hubUnlinkBatch: async (id) => {calls.push(['unlink', id]); links = {};},
    hubListSpaces: async () => ({spaces: [{id: 'nov', name: '十一月', status: 'active'}]}),
    hubLinkBatch: async (...args) => {calls.push(['link', ...args]); return {batch_id: 'batch'};},
  },
});
vm.runInContext(fs.readFileSync(process.argv[1], 'utf8'), context);
const run = code => vm.runInContext(code, context);
const flush = () => new Promise(resolve => setImmediate(resolve));
(async () => {
"""
    result = subprocess.run(
        [node, "-e", harness + script + "\n})().catch(e => {console.error(e); process.exitCode = 1;});", str(source)],
        capture_output=True, text=True, encoding="utf-8", timeout=15,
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
context.State.profiles = [{name: '示例成员'}];
context.Api.hubLogin = async (...args) => {
  calls.push(['login', ...args]);
  settings = {connected: true, server_url: args[0], user_id: 'fixed-member', name: args[1],
    role: 'member', auto_receive_batches: args[3]};
  return {hub: settings};
};
await run('HubUI.openSettings()');
assert.match(dialog.body.innerHTML, /个人登录码/);
dialog.body.querySelector('[name="hubJoinMode"]:checked').value = 'login';
dialog.body.querySelector('#hubServerUrl').value = 'http://local.test';
dialog.body.querySelector('#hubLoginName').value = '示例成员';
dialog.body.querySelector('#hubLoginCode').value = 'TD-TEST-CODE';
dialog.body.querySelector('#hubLoginAutoReceive').checked = false;
await dialog.body.querySelector('#hubConnectBtn').onclick();
assert.deepEqual(calls[0], ['login', 'http://local.test', '示例成员', 'TD-TEST-CODE', false]);
assert.equal(dialog.body.querySelector('#hubLoginCode').value, '');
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
let choice = '';
dialog.body.querySelectorAll = () => [{dataset: {memberProfile: 'profile'}, get value() {return choice;}}];
await dialog.footer[1].onclick();
assert.equal(calls.filter(item => item[0] === 'initialize').length, 1);
assert.match(notices[0], /同名账号/);
choice = 'existing';
await dialog.footer[1].onclick();
const apply = calls.find(item => item[0] === 'initialize' && item[1]);
assert.equal(apply[2].profile, 'existing');
assert.equal(dialog.title, '报账人账号已分配');
context.Api.hubExportMemberAccounts = async () => ({path: '/fictional/member-accounts.xlsx', count: 1, missing_codes: 0});
await dialog.footer[1].onclick();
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
toggle.checked = true;
await toggle.onchange();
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
toggle.checked = true;
await toggle.onchange();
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
document.createElement = () => ({innerHTML:'', children: [],
  appendChild(node) {this.children.push(node);}, setAttribute() {},
});
showContextMenu = node => {menu = node;};
closeEntryMenu = () => {};
State.selected = new Set(['unrelated']);
State.entries = [{id:'filtered-visible'}];
(async () => {
  openBatchMenu(0, 0, {id:'clicked', name:'采购'});
  await menu.children.find(node => node.innerHTML.includes('共享此批次')).onclick();
  assert.equal(sharedBatch, 'clicked');
  assert.deepEqual([...State.selected], ['unrelated']);
  shared = {space_id:'nov'};
  openBatchMenu(0, 0, {id:'clicked', name:'采购'});
  await menu.children.find(node => node.innerHTML.includes('立即同步')).onclick();
  assert.equal(syncedBatch, 'clicked');
  connected = false;
  openBatchMenu(0, 0, {id:'clicked', name:'采购'});
  assert.equal(menu.children.some(node => /共享|同步/.test(node.innerHTML)), false);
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
await detachBtn.onclick();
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
assert.match(run("HubUI.batchIndicatorHtml({id:'batch',name:'采购'})"), /待核对 2/);
assert.match(barEl.innerHTML, /2 条未上传（锁定或冲突）/);
assert.match(barEl.innerHTML, /查看明细 \(2\)/);

await run("HubUI.openBatchReport({id:'batch',name:'采购'})");
assert.ok(calls.some(c => Array.isArray(c) && c[0] === 'report' && c[1] === 'batch'));
assert.match(barEl.innerHTML, /条目已被审核锁定/);
assert.match(barEl.innerHTML, /北理工/);

links.batch = {
  space_id: 'nov', space_name: '十一月', auto_sync: true, state: 'syncing',
  can_stop: true, message: '正在上传第 1 / 3 条',
};
await run('HubUI.refreshState()');
assert.match(run("HubUI.batchIndicatorHtml({id:'batch',name:'采购'})"), /同步中/);
assert.match(barEl.innerHTML, /正在上传第 1 \/ 3 条/);
assert.match(barEl.innerHTML, /停止/);
await run("HubUI.stopBatchSync({id:'batch'})");
assert.ok(calls.some(c => Array.isArray(c) && c[0] === 'stop' && c[1] === 'batch'));
assert.match(barEl.innerHTML, /继续同步/);

run(`globalThis.__reportErrCalls = 0; Api.hubBatchSyncReport = async () => {
  globalThis.__reportErrCalls += 1;
  throw new Error('网络忙，请重试');
}`);
links.batch = { space_id: 'nov', space_name: '采购', auto_sync: true, state: 'synced', message: '已是最新', last_sync: '2026-11-28T16:00:00Z' };
await run("HubUI.refreshState()");
await run("HubUI.openBatchReport({id:'batch',name:'采购'})");
assert.equal(run("globalThis.__reportErrCalls"), 1, '失败后不应无限重拉同步明细');
assert.match(barEl.innerHTML, /网络忙，请重试/);
assert.match(barEl.innerHTML, /重试/);
assert.doesNotMatch(barEl.innerHTML, /<span class="hub-batch-bar-msg">已是最新/);
""")


def test_unlinked_entry_detail_uses_subtle_header_icon_instead_of_banner():
    run_hub(r"""
await run('HubUI.refreshState()');
const unlinked = { id: 'e-local', seller: '商店', hub: null };
assert.equal(run(`HubUI.detailBannerHtml(${JSON.stringify(unlinked)})`), '');
run(`globalThis.document.createElement = () => {
  const attrs = new Map();
  return {
    type: '', className: '', innerHTML: '', dataset: {},
    setAttribute(k, v) { attrs.set(k, v); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    onclick: null,
  };
}`);
const btn = run(`HubUI.detailHeaderAction(${JSON.stringify(unlinked)}, () => {})`);
assert.ok(btn && btn.className === 'modal-head-action');
assert.equal(btn.getAttribute('aria-label'), '上传到共享区');
const linked = { id: 'e-hub', hub: { remote_entry_id: 'r1', server_url: 'http://local.test', space_name: '十一月', review_state: 'submitted' } };
assert.equal(run(`HubUI.detailHeaderAction(${JSON.stringify(linked)}, () => {})`), null);
assert.match(run(`HubUI.detailBannerHtml(${JSON.stringify(linked)})`), /hub-detail-bar/);
""")
