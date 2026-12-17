"""Exercise direct single-entry push and batch-leave withdraw confirmation in hub-ui."""

from tests.frontend_helper import run_node_script


def test_direct_push_errors_and_batch_leave_withdraw_flow():
    script = r"""
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);

let dialog, refreshed = 0;
const calls = [], notices = [];
let settings = {connected: true, server_url: 'http://local.test', user_id: 'm1', role: 'member'};
const ctx = createTsSandbox({
  assert,
  esc: (value) => String(value), uiIcon: () => '<svg></svg>', $: () => null,
  State: {
    batches: [{id: 'b1', name: '十一月', shared_batch: {space_id: 'nov', space_name: '十一月'}}],
    entries: [
      {id: 'a', seller: '商店A', invoice_no: '0001', batches: [{id: 'b1'}], hub: {remote_entry_id: 'r1', server_url: 'http://local.test', space_id: 'nov', space_name: '十一月', review_state: 'submitted'}},
      {id: 'b', seller: '商店B', invoice_no: '0002', batches: [{id: 'b1'}], hub: {remote_entry_id: 'r2', server_url: 'http://local.test', space_id: 'nov', space_name: '十一月', review_state: 'locked'}},
      {id: 'c', seller: '商店C', invoice_no: '0003', batches: [{id: 'b1'}], hub: null},
    ],
  },
  taskProgress: () => ({close() {}}),
  toast: (msg) => notices.push(msg),
  refreshEntries: async () => { refreshed++; },
  Api: {
    hubSettings: async () => settings,
    hubBatchLinks: async () => ({batches: {b1: {space_id: 'nov', space_name: '十一月'}}}),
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
});
const doc = ctx.sandbox.document;
const el = (tag = 'div', cls = '', html = '') => {
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  if (html != null) node.innerHTML = html;
  return node;
};
ctx.sandbox.el = el;
ctx.sandbox.mkBtn = (textContent, _style, onclick) => Object.assign(el('button'), {textContent, onclick});
ctx.sandbox.modal = (options) => {
  dialog = {...options, mask: el(), close() { this.closed = true; options.onClose?.(); }};
  return dialog;
};
ctx.loadTsFile(path.join(FRONTEND_SRC, 'hub-ui.ts'));
const run = code => ctx.run(code);

(async () => {
  await run("HubUI.refreshState()");

  // 1. Entry not in any shared batch cannot be pushed individually.
  const unbatchedOk = await run("HubUI.pushEntryUpdate({id: 'u1', batches: [], hub: null})");
  assert.equal(unbatchedOk, false);
  assert.match(notices.at(-1), /放入已共享的批次/);

  // 2. Entry in shared batch pushes directly to that batch's space; locked refreshes state/entries.
  const lockedOk = await run("HubUI.pushEntryUpdate(State.entries[2])");
  assert.equal(lockedOk, false);
  assert.equal(refreshed, 1);
  assert.match(notices.at(-1), /审核锁定/);

  // 3. Unshared entry leaving shared batch needs no confirmation.
  const freeLeave = await run("HubUI.confirmAndWithdrawBeforeBatchLeave(['c'], '')");
  assert.equal(freeLeave, true);

  // 4. Member cannot move locked shared entry out of shared batch.
  const lockedLeave = await run("HubUI.confirmAndWithdrawBeforeBatchLeave(['b'], '')");
  assert.equal(lockedLeave, false);
  assert.match(notices.at(-1), /已审核/);

  // 5. Disconnected user cannot move uploaded shared entry out of shared batch.
  settings = {connected: false};
  await run("HubUI.refreshState()");
  const offlineLeave = await run("HubUI.confirmAndWithdrawBeforeBatchLeave(['a'], '')");
  assert.equal(offlineLeave, false);
  assert.match(notices.at(-1), /先连接共享区/);

  // 6. Connected member moving uploaded entry confirms and withdraws first.
  settings = {connected: true, server_url: 'http://local.test', user_id: 'm1', role: 'member'};
  await run("HubUI.refreshState()");
  const leavePromise = run("HubUI.confirmAndWithdrawBeforeBatchLeave(['a'], 'b2')");
  await new Promise((r) => setImmediate(r));
  assert.equal(dialog.title, '移出共享批次并撤回');
  await dialog.footer[1].onclick();
  assert.equal(await leavePromise, true);
  assert.ok(calls.some((c) => c[0] === 'withdraw' && c[1] === 'a'));
})().catch((error) => { console.error(error); process.exitCode = 1; });
"""
    result = run_node_script(script, timeout=10, check=False)
    assert result.returncode == 0, result.stderr
