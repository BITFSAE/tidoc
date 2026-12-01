"""Execute operator decisions in the real frontend, without matching source text."""
from tests.test_selection_performance import run_selection


def test_deleting_one_entry_clears_only_its_selection_and_anchor():
    run_selection(r"""
(async () => {
  globalThis.confirm = () => true;
  globalThis.Api = {deleteEntry: async () => ({})};
  toast = () => {};
  refreshEntries = async () => {};
  State.selected = new Set(['entry-0', 'entry-1', 'filtered-out']);
  State.lastSelectedId = 'entry-0';
  await quickDelete({id:'entry-0'});
  assert.deepEqual([...State.selected], ['entry-1', 'filtered-out']);
  assert.equal(State.lastSelectedId, null);
  Api.deleteEntry = async () => {throw new Error('删除失败');};
  State.lastSelectedId = 'entry-1';
  await quickDelete({id:'entry-1'});
  assert.equal(State.selected.has('entry-1'), true);
  assert.equal(State.lastSelectedId, 'entry-1');
})().catch(e => {console.error(e); process.exitCode = 1;});
""")


def test_orthogonal_filters_keep_the_current_status_view_and_manual_check_resets_it():
    run_selection(r"""
document.querySelectorAll = () => [];
document.addEventListener = () => {};
setupGlobalDrop = () => {};
setupClipboardUpload = () => {};
syncFilterControlStates = () => {};
updateQuickViewButtons = () => {};
refreshEntries = async () => {};
let hubRenders = 0;
globalThis.HubUI = {renderBatchBar: () => {hubRenders++;}};
bindEvents();
State.quickView = 'warning';
State.checkCategory = 'payment';
for (const [id, value] of [['filterTag','待检查'], ['filterNotes','yes'], ['filterPaymentCount','none']]) {
  document.querySelector('#' + id).value = value;
  document.querySelector('#' + id).onchange();
  assert.equal(State.quickView, 'warning');
  assert.equal(State.checkCategory, 'payment');
}
assert.equal(State.tagFilter, '待检查');
assert.equal(State.notesFilter, 'yes');
assert.equal(State.paymentCountFilter, 'none');
document.querySelector('#filterCheck').value = 'blocked';
document.querySelector('#filterCheck').onchange();
assert.equal(State.quickView, 'all');
assert.equal(State.checkCategory, '');
assert.equal(hubRenders, 1);
""")


def test_export_submission_is_single_and_keeps_files_reachable_after_partial_failure():
    run_selection(r"""
(async () => {
  let dialog, finish;
  const calls = [], results = [], notices = [], nodes = new Map();
  const selected = ['bindle', 'excel'].map(id => ({dataset:{export:id},checked:true}));
  document.createElement = () => ({...makeNode(),
    querySelectorAll(selector) {
      if (selector === '[data-export]:checked') return selected.filter(n => n.checked);
      if (selector === '[data-export]') return selected;
      return [];
    },
    querySelector(selector) {
      if (selector.startsWith('[data-export="')) return selected.find(n => selector.includes(n.dataset.export));
      if (!nodes.has(selector)) nodes.set(selector, {...makeNode(),value:'示例文件',focus(){},select(){},closest(){return {};}});
      return nodes.get(selector);
    },
  });
  exportDefaultName = () => '示例导出';
  taskProgress = () => ({update(){}, close(){}});
  toast = message => notices.push(message);
  showExportResult = outputs => results.push(outputs);
  mkBtn = (text, cls, onclick) => ({...makeNode(),textContent:text,cls,onclick});
  modal = opts => (dialog = {...opts,closed:false,foot:{querySelector:()=>opts.footer[1]},close(){this.closed=true;}});
  globalThis.Api = {
    previewBindleTransfer: async () => ({}),
    exportBindle: async () => {calls.push('bindle'); return new Promise(resolve => {finish=resolve;});},
    exportOverviewExcel: async () => {calls.push('excel'); throw new Error('示例：总览保存失败');},
  };
  await buildExportDialog(['entry-0'], {mask:{isConnected:true}});
  const first = dialog.footer[1].onclick();
  assert.equal(dialog.guard(), false);
  assert.equal(dialog.footer[1].disabled, true);
  await dialog.footer[1].onclick();
  dialog.footer[0].onclick();
  assert.equal(dialog.closed, false);
  assert.deepEqual(calls, ['bindle']);
  finish({path:'示例导出.tidoc'});
  await first;
  assert.deepEqual(calls, ['bindle','excel']);
  assert.equal(results[0][0].path, '示例导出.tidoc');
  assert.equal(selected[0].checked, false);
  assert.equal(selected[1].checked, true);
  assert.match(notices.at(-1), /总览保存失败/);
  assert.equal(dialog.guard(), true);
  assert.equal(dialog.body.inert, false);
  assert.equal(dialog.footer[1].disabled, false);
})().catch(e => {console.error(e); process.exitCode = 1;});
""")


def test_installing_ocr_refreshes_recognition_controls_before_dialog_closes():
    run_selection(r"""
(async () => {
  let dialog, installed = false, visibilityUpdates = 0;
  const nodes = new Map(), install = {...makeNode(), dataset:{installComponent:'ocr'}};
  document.createElement = () => ({...makeNode(),
    querySelectorAll(selector) {return selector === '[data-install-component]' || selector === 'button' ? [install] : [];},
    querySelector(selector) {
      if (selector === '[data-download-core]' || selector === '[data-open-core]') return null;
      if (!nodes.has(selector)) nodes.set(selector, makeNode());
      return nodes.get(selector);
    },
  });
  mkBtn = (text, cls, onclick) => ({...makeNode(), textContent:text, onclick});
  modal = opts => (dialog = {...opts,mask:{isConnected:true},close(){this.mask.isConnected=false;}});
  morphModalHeight = (_m, update) => update();
  setUpdateNotice = () => {};
  renderCoreUpdateAction = () => {};
  toast = () => {};
  applyOcrUiVisibility = () => {visibilityUpdates++;};
  updateOcrSuggestBar = () => {};
  globalThis.Api = {
    appInfo: async () => ({version:'0.0.0'}),
    cachedUpdateStatus: async () => ({}),
    coreUpdateStatus: async () => ({}),
    checkUpdates: async () => ({updates:[{component:'ocr',available:!installed,current_version:installed?'1.0.0':'',latest_version:'1.0.0'}]}),
    installOcrComponent: async () => {installed=true; return {version:'1.0.0'};},
    ocrComponentStatus: async () => ({available:installed, credentials_configured:true}),
  };
  State.ocrStatus = {available:false};
  await openUpdateDialogImpl({mask:{isConnected:true},close(){}});
  await install.onclick();
  assert.equal(State.ocrStatus.available, true);
  assert.equal(visibilityUpdates, 1);
  assert.equal(dialog.mask.isConnected, true);
  assert.match(dialog.body.innerHTML, /OCR 识别组件已安装/);
})().catch(e => {console.error(e); process.exitCode = 1;});
""")


def test_ocr_suggestion_counts_only_invoices_without_cloud_results():
    run_selection(r"""
const bar = document.querySelector('#ocrSuggestBar');
State.quickView = 'warning';
ocrReady = () => true;
State.entries = [
  {id: 'new', attachment_types: {invoice_pdf: 1}, ocr_recognized: false},
  {id: 'done', attachment_types: {invoice_pdf: 1}, ocr_recognized: true},
  {id: 'review', attachment_types: {invoice_pdf: 1}, ocr_recognized: true, ocr_pending: true},
  {id: 'xml', attachment_types: {invoice_pdf: 1, invoice_xml: 1}},
  {id: 'no-pdf', attachment_types: {payment_screenshot: 1}},
];
updateOcrSuggestBar();
assert.equal(bar.classList.contains('hidden'), false);
assert.ok(bar.innerHTML.includes('1 张发票尚未用阿里云识别'));
let selected;
renderEntries = () => {};
openOcrDialog = ids => { selected = ids; };
bar.querySelector('#ocrSuggestRun').onclick();
assert.deepEqual(selected, ['new']);
assert.deepEqual([...State.selected], ['new']);
State.entries[0].ocr_recognized = true;
updateOcrSuggestBar();
assert.equal(bar.classList.contains('hidden'), true);
assert.equal(bar.innerHTML, '');
State.entries[0].ocr_recognized = false;
State.quickView = 'all';
updateOcrSuggestBar();
assert.equal(bar.classList.contains('hidden'), true);
State.quickView = 'warning';
ocrReady = () => false;
updateOcrSuggestBar();
assert.equal(bar.classList.contains('hidden'), true);
""")


def test_chip_grouping_and_person_summary_toggle_independently():
    run_selection(r"""
(async () => {
  const buttons = ['title', 'profile', 'tag'].map(mode => {
    const button = makeNode(); button.dataset.groupBy = mode; return button;
  });
  document.querySelectorAll = selector => selector === '[data-group-by]' ? buttons : [];
  const title = document.querySelector('#filterTitle'), profile = document.querySelector('#filterProfile');
  title.value = '某抬头'; profile.value = 'p1'; State.tagFilter = '办公';
  State.selected.add('keep');
  let renders = 0;
  renderEntries = () => {renders++;};
  toggleEntryGrouping('title');
  assert.equal(State.groupBy, 'title');
  assert.equal(buttons[0].getAttribute('aria-pressed'), 'true');
  toggleEntryGrouping('title');
  assert.equal(State.groupBy, 'none');
  assert.equal(buttons[0].getAttribute('aria-pressed'), 'false');
  toggleEntryGrouping('profile');
  toggleEntryGrouping('tag');
  assert.equal(State.groupBy, 'tag');
  assert.equal(buttons[1].getAttribute('aria-pressed'), 'false');
  assert.equal(buttons[2].getAttribute('aria-pressed'), 'true');
  assert.equal(title.value, '某抬头');
  assert.equal(profile.value, 'p1');
  assert.ok(State.selected.has('keep'));
  assert.equal(renders, 4);

  // Clicking a person in batch stats toggles #filterProfile while retaining selection.
  syncFilterControlStates = () => {};
  const calls = [];
  refreshEntries = async () => calls.push(profile.value);
  await toggleStatsProfile('p2');
  assert.equal(profile.value, 'p2');
  assert.ok(State.selected.has('keep'));
  await toggleStatsProfile('p2');
  assert.equal(profile.value, '');
  assert.deepEqual(calls, ['p2', '']);
})().catch(e => {console.error(e); process.exitCode = 1;});
""")


def test_tag_groups_use_the_full_combination_without_duplicate_entries():
    run_selection(r"""
State.groupBy = 'tag';
const entries = [
  {id:'a', tags:['办公','采购']}, {id:'b', tags:['采购','办公']},
  {id:'c', tags:['办公']}, {id:'d', tags:[]}, {id:'e', tags:['办公、采购']},
];
const groups = new Map();
entries.forEach(entry => {
  const key = entryGroupKey(entry);
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(entry.id);
});
assert.equal(groups.size, 4);
assert.deepEqual(groups.get(entryGroupKey(entries[0])), ['a','b']);
assert.deepEqual(groups.get('[]'), ['d']);
assert.notEqual(entryGroupKey(entries[0]), entryGroupKey(entries[4]));
assert.equal([...groups.values()].flat().length, entries.length);
""")


def test_group_collapse_keeps_selection_and_survives_rerender():
    run_selection(r"""
document.createElement = () => {
  const node = makeNode(), parts = new Map();
  node.children = [];
  node.appendChild = child => node.children.push(child);
  node.append = (...children) => node.children.push(...children);
  node.querySelector = selector => {
    if (!parts.has(selector)) parts.set(selector, makeNode());
    return parts.get(selector);
  };
  return node;
};
entryCard = entry => {
  const card = makeNode(entry.id);
  card.classList.toggle('selected', State.selected.has(entry.id));
  entryCardPositions.set(entry.id, entryCardOrder.length);
  entryCardOrder.push(card);
  entryCardNodes.set(entry.id, card);
  return card;
};
entryCardOrder.length = 0; entryCardPositions.clear(); entrySelectionGroups.clear();
State.groupBy = 'title';
State.batchFilter = 'one';
State.entries = [{id:'a1',title:'甲',total:'1'}, {id:'b',title:'乙',total:'2'}, {id:'a2',title:'甲',total:'3'}];
State.selected = new Set(['a1']);
const parent = document.createElement();
renderGroupedEntries(parent);
assert.equal(parent.children.length, 2);
const group = entrySelectionGroups.get('a1');
assert.deepEqual(group.content.children.map(card => card.dataset.entryId), ['a1','a2']);
group.toggle.onclick();
assert.equal(group.content.hidden, true);
assert.equal(group.toggle.getAttribute('aria-expanded'), 'false');
assert.deepEqual([...State.selected], ['a1']);
assert.deepEqual(entryCards().map(card => card.dataset.entryId), ['b']);
group.button.onclick();
assert.deepEqual([...State.selected].sort(), ['a1', 'a2']);
assert.equal(group.button.getAttribute('aria-checked'), 'true');
entryCardOrder.length = 0; entryCardPositions.clear(); entrySelectionGroups.clear();
renderGroupedEntries(document.createElement());
const refreshed = entrySelectionGroups.get('a1');
assert.equal(refreshed.content.hidden, true);
refreshed.toggle.onclick();
assert.equal(refreshed.content.hidden, false);
assert.deepEqual(entryCards().map(card => card.dataset.entryId), ['a1','a2','b']);
""")


def test_batch_navigation_limits_title_options_and_ignores_stale_responses():
    run_selection(r"""
(async () => {
  const title = document.querySelector('#filterTitle'), calls = [];
  title.closest = () => makeNode();
  const options = () => [...title.innerHTML.matchAll(/<option value="([^"]*)"/g)].map(match => match[1]);
  configuredTitleNames = () => ['抬头甲', '抬头乙', '未用配置'];
  for (const id of ['filterCheck', 'filterProfile', 'filterKeyword', 'filterAmountMin',
    'filterAmountMax', 'filterDateFrom', 'filterDateTo']) document.querySelector('#' + id).value = '';
  const a = {id: 'a', stats: {by_title: {'抬头甲': 2}}};
  const b = {id: 'b', stats: {by_title: {'抬头乙': 3}}};
  const mixed = {id: 'mixed', stats: {by_title: {'抬头甲': 1, '抬头乙': 1}}};
  const blank = {id: 'blank', stats: {by_title: {'未标注抬头': 1}}};
  State.batches = [a, b, mixed, blank];
  State.quickView = 'all';
  globalThis.Api = {
    listTitles: async () => ['抬头甲', '抬头乙', '其他批次抬头'],
    getBatch: async id => State.batches.find(batch => batch.id === id),
    listEntries: async filters => {calls.push({...filters}); return [];},
    invoiceRecognitionNotice: async () => ({}),
    listBatches: async () => ({batches: State.batches}),
  };
  renderEntries = renderBatchFolders = renderInvoiceRecognitionNotice =
    syncFilterControlStates = repaintEntryList = () => {};

  title.value = State.activeTitle = '旧抬头';
  await focusBatch('a');
  assert.deepEqual(options(), ['', '抬头甲']);
  assert.equal(title.value, '');
  title.value = State.activeTitle = '抬头甲';
  await refreshEntries();
  assert.equal(calls.at(-1).title, '抬头甲');
  await focusBatch('b');
  assert.deepEqual(options(), ['', '抬头乙']);
  assert.equal(title.value, '');
  assert.equal(calls.at(-1).title, undefined);
  await focusBatch('mixed');
  assert.deepEqual(options(), ['', '抬头甲', '抬头乙']);
  await focusBatch('blank');
  assert.deepEqual(options(), ['']);
  await focusBatch('a');
  await focusBatch('a'); // 再点一次退出批次，回到全部抬头。
  assert.deepEqual(options(), ['', '抬头甲', '抬头乙', '未用配置', '其他批次抬头']);

  // Stale getBatch response from an earlier navigation must not overwrite newer options.
  let resolveSlow;
  Api.getBatch = id => id === 'a' ? new Promise(resolve => {resolveSlow = resolve;}) : Promise.resolve(b);
  calls.length = 0;
  const first = focusBatch('a');
  await Promise.resolve();
  await focusBatch('b');
  resolveSlow({...a, stats: {by_title: {'旧批次抬头': 1}}});
  await first;
  assert.deepEqual(options(), ['', '抬头乙']);
  assert.deepEqual(calls.map(filters => filters.batch_id), ['b']);
})().catch(e => {console.error(e); process.exitCode = 1;});
""")


def test_reparse_failures_show_reasons_and_retry_only_failed_entries():
    run_selection(r"""
(async () => {
  const dialogs = [], messages = [], requested = [], opened = [];
  document.createElement = () => {
    const node = makeNode();
    node.querySelector = () => ({checked: true});
    node.querySelectorAll = () => {
      node.failureButtons = [...node.innerHTML.matchAll(/data-reparse-failure="(\d+)"/g)]
        .map(match => ({dataset: {reparseFailure: match[1]}}));
      return node.failureButtons;
    };
    return node;
  };
  mkBtn = (text, cls, onclick) => ({textContent: text, onclick});
  modal = options => {
    const dialog = {...options, closed: false, close() {this.closed = true;}};
    dialogs.push(dialog); return dialog;
  };
  taskProgress = () => ({update() {}, close() {}});
  toast = message => messages.push(message);
  openEntryDetail = id => opened.push(id);
  State.entries = [{id: 'good'}, {id: 'bad', invoice_no: 'TEST-002'}];
  globalThis.Api = {
    recognitionPreview: async ids => {
      requested.push(ids); return {invoice: {total: ids.length, pending: ids.length}};
    },
    rerecognizeMaterials: async ([id]) => ({invoice: {
      processed: 1, failed: id === 'bad' ? [{entry_id: id, error: '无法读取 <原发票>'}] : [],
    }}),
  };
  refreshEntries = async () => {State.entries = [];};
  await batchReparse(['good', 'bad']);
  await dialogs[0].footer[1].onclick();
  assert.equal(dialogs[0].closed, true);
  assert.equal(messages.at(-1), '成功 1 张，1 张失败');
  const failures = dialogs[1];
  assert.equal(failures.title, '重新识别失败明细');
  assert.ok(failures.body.innerHTML.includes('发票 TEST-002'));
  assert.ok(failures.body.innerHTML.includes('无法读取 &lt;原发票&gt;'));
  assert.ok(failures.body.innerHTML.includes('role="alert"'));
  assert.equal(failures.body.failureButtons.length, 1);
  failures.body.failureButtons[0].onclick();
  assert.deepEqual(opened, ['bad']);
  assert.equal(failures.closed, false);
  await failures.footer[1].onclick();
  assert.deepEqual(requested, [['good', 'bad'], ['bad']]);
  await dialogs[2].footer[1].onclick();
  assert.equal(messages.at(-1), '1 张失败');
  Api.rerecognizeMaterials = async () => ({invoice: {processed: 1, failed: []}});
  await batchReparse(['good']);
  const successDialog = dialogs.at(-1), dialogCount = dialogs.length;
  await successDialog.footer[1].onclick();
  assert.equal(messages.at(-1), '成功 1 张');
  assert.equal(dialogs.length, dialogCount);
  Api.rerecognizeMaterials = async () => ({invoice: {processed: 0, skipped_current: 1, failed: []}});
  await batchReparse(['good']);
  await dialogs.at(-1).footer[1].onclick();
  assert.equal(messages.at(-1), '跳过 1 张已是最新');
})().catch(e => {console.error(e); process.exitCode = 1;});
""")


def test_reparse_newer_results_require_explicit_selection():
    run_selection(r"""
(async () => {
  let dialog, forceNewer = false;
  const calls = [], messages = [];
  document.createElement = () => {
    const node = makeNode();
    node.querySelector = selector => ({checked: selector === '#recognizeInvoice' || forceNewer});
    return node;
  };
  mkBtn = (text, cls, onclick) => ({textContent: text, onclick});
  modal = options => {dialog = {...options, close() {}}; return dialog;};
  taskProgress = () => ({update() {}, close() {}});
  toast = message => messages.push(message);
  refreshEntries = async () => {};
  globalThis.Api = {
    recognitionPreview: async () => ({invoice: {total: 1, pending: 0, current: 0, newer: 1}}),
    rerecognizeMaterials: async (ids, kinds, force) => {
      calls.push(force);
      return {invoice: {processed: force ? 1 : 0, skipped_newer: force ? 0 : 1, failed: []}};
    },
  };
  await batchReparse(['newer']);
  assert.ok(dialog.body.innerHTML.includes('默认跳过'));
  assert.ok(dialog.body.innerHTML.includes('仍用本机方法重新识别'));
  assert.ok(!/id="recognizeNewer"[^>]*checked/.test(dialog.body.innerHTML));
  await dialog.footer[1].onclick();
  assert.equal(messages.at(-1), '保留 1 张更新方法的结果');
  forceNewer = true;
  await batchReparse(['newer']);
  await dialog.footer[1].onclick();
  assert.equal(messages.at(-1), '成功 1 张');
  assert.deepEqual(calls, [false, true]);
})().catch(e => {console.error(e); process.exitCode = 1;});
""")


def test_list_refresh_updates_batch_counts_without_using_filtered_entry_count():
    run_selection(r"""
(async () => {
  State.batchFilter = 'batch';
  State.quickView = 'incomplete';
  State.batches = [{id: 'batch', stats: {count: 11, incomplete: 1}}];
  const batch = {id: 'batch', stats: {count: 11, incomplete: 0}, entry_notes: {}};
  let matches = Array.from({length: 11}, (_, i) => ({id: 'e' + i}));
  globalThis.Api = {
    getBatch: async () => batch,
    listBatches: async () => ({batches: [batch], unbatched_count: 3}),
    listEntries: async () => matches,
    invoiceRecognitionNotice: async () => ({}),
  };
  refreshTitleOptions = async () => {};
  currentFilters = () => ({batch_id: State.batchFilter || undefined, status: 'partial'});
  renderEntries = syncFilterControlStates = () => {};
  const displayed = [];
  renderBatchFolders = () => displayed.push(State.batches[0].stats.incomplete);
  await refreshEntries();
  assert.deepEqual(displayed, [0]);
  assert.equal(State.batches[0].stats.count, 11);
  assert.equal(State.entries.length, 11);
  assert.equal(State.unbatchedCount, 3);
  assert.equal(State.currentBatch.stats.incomplete, 0);
  matches = [{id: 'matched'}];
  State.batchFilter = '';
  await refreshEntries();
  assert.equal(State.entries.length, 1);
  assert.equal(State.batches[0].stats.count, 11);
  assert.equal(State.batches[0].stats.incomplete, 0);
})().catch(e => {console.error(e); process.exitCode = 1;});
""")


def test_material_and_paid_amount_changes_refresh_batches_with_card_update():
    run_selection(r"""
(async () => {
  State.quickView = 'all';
  State.batches = [{id: 'batch', stats: {count: 11, incomplete: 1}}];
  State.currentBatch = {id: 'batch', stats: {count: 11, incomplete: 1}, entry_notes: {e: '保留备注'}};
  document.querySelector('#filterKeyword').value = '';
  document.querySelector('#filterCheck').value = '';
  let incomplete = 0, calls = 0;
  globalThis.Api = {listBatches: async () => {
    calls++;
    return {batches: [{id: 'batch', stats: {count: 11, incomplete}}]};
  }};
  renderBatchFolders = () => {};
  refreshEntryCard = async () => {
    assert.equal(State.batches[0].stats.incomplete, incomplete);
    assert.equal(State.currentBatch.stats.incomplete, incomplete);
    assert.equal(State.currentBatch.entry_notes.e, '保留备注');
  };
  refreshEntries = async () => {throw new Error('应保留单卡刷新');};
  await syncEntryAfterChange('e', {affectsStatus: true});
  incomplete = 1;
  await syncEntryAfterChange('e', {affectsStatus: true});
  assert.equal(calls, 2);
  await syncEntryAfterChange('e', {notes: true});
  assert.equal(calls, 2);
})().catch(e => {console.error(e); process.exitCode = 1;});
""")


def test_batch_stats_failure_keeps_the_entry_list_and_previous_batch_counts():
    run_selection(r"""
(async () => {
  const errors = [];
  State.batches = [{id: 'batch', stats: {count: 11, incomplete: 0}}];
  State.unbatchedCount = 3;
  const previous = State.batches;
  globalThis.Api = {
    listBatches: async () => {throw new Error('读取失败');},
    listEntries: async () => [{id: 'entry'}],
    invoiceRecognitionNotice: async () => ({}),
  };
  refreshTitleOptions = async () => {};
  currentFilters = () => ({});
  renderEntries = syncFilterControlStates = () => {};
  renderBatchFolders = () => {throw new Error('不应清空批次栏');};
  toast = message => errors.push(message);
  await refreshEntries();
  assert.deepEqual(State.entries.map(entry => entry.id), ['entry']);
  assert.equal(State.batches, previous);
  assert.equal(State.unbatchedCount, 3);
  await loadBatches();
  assert.equal(State.batches, previous);
  assert.equal(State.unbatchedCount, 3);
  assert.deepEqual(errors, ['批次统计刷新失败：读取失败', '批次统计刷新失败：读取失败']);
})().catch(e => {console.error(e); process.exitCode = 1;});
""")


def test_parser_update_notice_scopes_actions_and_persists_dismissal():
    run_selection(r"""
(async () => {
  const saved = [], opened = [];
  globalThis.Api = {dismissInvoiceRecognitionNotice: async version => {
    saved.push(version); return {version, dismissed: true};
  }};
  batchReparse = async (...args) => opened.push(args);
  State.entries = [{id: 'old', invoice_recognition_outdated: true}, {id: 'current'}];
  State.selected = new Set(['current']);
  State.invoiceRecognitionNotice = {version: 'v1', dismissed: false};
  const node = document.querySelector('#invoiceRecognitionNotice');
  renderInvoiceRecognitionNotice();
  assert.equal(node.classList.contains('hidden'), false);
  assert.ok(document.querySelector('#invoiceRecognitionNoticeText').textContent.includes('1 张'));
  await document.querySelector('#invoiceRecognitionNoticeRun').onclick();
  assert.deepEqual(opened, [[['old'], true]]);
  assert.deepEqual([...State.selected], ['current']);
  await document.querySelector('#invoiceRecognitionNoticeDismiss').onclick();
  assert.deepEqual(saved, ['v1']);
  assert.equal(node.classList.contains('hidden'), true);
  renderInvoiceRecognitionNotice();
  assert.equal(node.classList.contains('hidden'), true);
  State.invoiceRecognitionNotice = {version: 'v2', dismissed: false};
  renderInvoiceRecognitionNotice();
  assert.equal(node.classList.contains('hidden'), false);
  State.entries = [{id: 'current'}];
  renderInvoiceRecognitionNotice();
  assert.equal(node.classList.contains('hidden'), true);
})().catch(e => {console.error(e); process.exitCode = 1;});
""")


def test_notice_dismissal_failure_remains_visible_and_retryable():
    run_selection(r"""
(async () => {
  let errors = [];
  globalThis.Api = {dismissInvoiceRecognitionNotice: async () => {throw new Error('写入失败');}};
  toast = message => errors.push(message);
  State.entries = [{id: 'old', invoice_recognition_outdated: true}];
  State.invoiceRecognitionNotice = {version: 'v1', dismissed: false};
  renderInvoiceRecognitionNotice();
  const button = document.querySelector('#invoiceRecognitionNoticeDismiss');
  await button.onclick();
  assert.equal(button.disabled, false);
  assert.equal(document.querySelector('#invoiceRecognitionNotice').classList.contains('hidden'), false);
  assert.deepEqual(errors, ['写入失败']);
})().catch(e => {console.error(e); process.exitCode = 1;});
""")


def test_theme_follows_system_and_persists_only_when_requested():
    run_selection(r"""
document.documentElement.style = {};
globalThis.localStorage = {setItem: (key, value) => saved.push([key, value])};
const saved = [];
systemThemeMedia.matches = true;
applyTheme('system');
assert.equal(State.themeMode, 'system');
assert.equal(document.documentElement.dataset.theme, 'dark');
assert.equal(saved.length, 0);
applyTheme('light', {persist: true});
assert.equal(document.documentElement.style.colorScheme, 'light');
assert.deepEqual(saved, [['tidoc.themeMode', 'light']]);
applyTheme('unknown');
assert.equal(State.themeMode, 'system');
""")


def test_filters_keep_working_archived_and_unbatched_scopes_separate():
    run_selection(r"""
for (const id of ['filterTitle', 'filterCheck', 'filterProfile', 'filterKeyword',
  'filterAmountMin', 'filterAmountMax', 'filterDateFrom', 'filterDateTo', 'sortSelect']) {
  document.querySelector('#' + id).value = '';
}
State.quickView = 'all'; State.batchFilter = '';
assert.equal(currentFilters().active_only, true);
State.batchFilter = ARCHIVED_BATCH_ID;
assert.equal(currentFilters().archived_only, true);
assert.equal(currentFilters().active_only, undefined);
State.batchFilter = UNBATCHED_BATCH_ID;
assert.equal(currentFilters().unbatched, true);
State.batchFilter = 'batch-7'; State.paymentCountFilter = 'multiple';
State.quickView = 'warning';
document.querySelector('#filterKeyword').value = '  samples  ';
const f = currentFilters();
assert.equal(f.batch_id, 'batch-7');
assert.equal(f.payment_count, 'multiple');
assert.equal(f.check_status, 'warning');
assert.equal(f.check_open, undefined);
assert.equal(f.keyword, 'samples');
assert.equal(f.active_only, undefined);
""")


def test_payment_amount_mismatch_is_confirmed_and_manual_amount_is_preserved():
    run_selection(r"""
(async () => {
  State.paymentAiEnabled = true;
  const writes = [], prompts = [];
  const entry = {total: '100.00', fields: {paid_amount: {current: '100.00'}}};
  globalThis.Api = {getEntry: async () => entry,
    setRecognizedPaidAmount: async (...args) => writes.push(args)};
  askUseRecognizedPaymentAmount = async (...args) => { prompts.push(args); return 'keep'; };
  await settlePaymentAmountAfterAdd('e', [{paid_amount: '90.00'}]);
  assert.equal(prompts.length, 1);
  assert.equal(writes.length, 0);
  await settlePaymentAmountAfterAdd('e', [{paid_amount: '100.00'}]);
  assert.deepEqual(writes, [['e', '100.00']]);
  entry.fields.paid_amount = {current: '80.00', value_source: 'manual'};
  await settlePaymentAmountAfterAdd('e', [{paid_amount: '90.00'}]);
  assert.equal(prompts.length, 1);
  assert.equal(writes.length, 1);
})().catch(e => {console.error(e); process.exitCode = 1;});
""")


def test_loose_materials_match_globally_and_keep_unresolved_files_for_manual_binding():
    run_selection(r"""
(async () => {
  let scope, cleaned;
  const manual = {path: '/stage/manual.png'}, auto = {path: '/stage/auto.png'};
  autoBindMaterialInfos = async (infos, entries) => {scope = entries; return {manual: [manual], auto: [auto]};};
  cleanupDroppedPaths = async paths => {cleaned = paths;};
  refreshEntries = async () => {};
  toast = () => {};
  assert.equal(await handleLooseMaterialInfos([auto, manual], [auto.path, manual.path]), true);
  assert.deepEqual(scope, []);
  assert.deepEqual(cleaned, [auto.path]);
})().catch(e => {console.error(e); process.exitCode = 1;});
""")


def test_export_timestamp_uses_local_calendar_and_release_links_handle_prereleases():
    run_selection(r"""
const date = {getFullYear: () => 2026, getMonth: () => 0, getDate: () => 2,
  getHours: () => 3, getMinutes: () => 4};
assert.equal(filenameTimestamp(date), '2026-01-02-03-04');
assert.equal(changelogUrl('v0.1.40'), 'https://tidoc.bitfsae.com/update/changelog.html#v0.1.40');
for (const version of ['0.1.41-beta.1', '']) {
  assert.equal(changelogUrl(version), 'https://tidoc.bitfsae.com/update/changelog.html');
}
""")


def test_export_name_uses_one_common_batch_and_falls_back_for_mixed_selection():
    run_selection(r"""
State.batches = [{id:'a',name:'十月采购'}, {id:'b',name:'十一月采购'}];
State.entries = [{id:'one',batch_id:'a'}, {id:'two',batches:[{id:'a'}]}, {id:'three',batch_id:'b'}, {id:'loose'}];
assert.equal(exportDefaultName(['one','two']), '十月采购');
assert.ok(exportDefaultName(['one','three']).startsWith('报账导出-'));
assert.ok(exportDefaultName(['one','loose']).startsWith('报账导出-'));
assert.ok(exportDefaultName(['missing']).startsWith('报账导出-'));
""")


def test_card_title_tooltip_explains_missing_and_unconfigured_titles():
    run_selection(r"""
State.titleProfiles = [{name: '示例大学'}];
assert.equal(entryTitleTooltip({}), '抬头：未填写');
assert.equal(entryTitleTooltip({title: '示例大学'}), '抬头：示例大学');
assert.equal(entryTitleTooltip({title: '其他单位'}), '抬头：其他单位（方案里没有这个抬头）');
""")


def test_manual_amount_equal_to_invoice_and_refunds_still_require_deliberate_use():
    run_selection(r"""
(async () => {
  State.paymentAiEnabled = true;
  const writes = [], prompts = [];
  const entry = {total:'27.00', fields:{paid_amount:{current:'27.00', value_source:'manual'}}};
  globalThis.Api = {getEntry:async () => entry, setRecognizedPaidAmount:async (...args) => writes.push(args)};
  askUseRecognizedPaymentAmount = async (...args) => {prompts.push(args); return 'keep';};
  await settlePaymentAmountAfterAdd('e', [{paid_amount:'27.00'}]);
  assert.equal(writes.length, 0);
  assert.equal(prompts.length, 0);
  entry.fields.paid_amount.value_source = '';
  await settlePaymentAmountAfterAdd('e', [{paid_amount:'27.00',payment_ai:{needs_review:true,reason:'有退款，核对净支出'}}]);
  assert.equal(writes.length, 0);
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0][4], '有退款，核对净支出');
  assert.equal(moneyText('0.00'), '0.00');
  assert.equal(moneyText(''), '');
})().catch(e => {console.error(e); process.exitCode = 1;});
""")


def test_sort_direction_follows_field_default_and_date_shortcuts_use_local_calendar():
    run_selection(r"""
document.querySelector('#sortSelect').value = 'seller';
State.sortDir = SORT_DEFAULT_DIR.seller;
syncSortDirButton();
assert.equal(currentFilters().sort, 'seller');
assert.equal(currentFilters().sort_dir, 'asc');
assert.equal(document.querySelector('#sortDirBtn').getAttribute('aria-label'), '按名称正序');
document.querySelector('#sortSelect').value = 'amount';
State.sortDir = 'asc';
syncSortDirButton();
assert.equal(currentFilters().sort_dir, 'asc');
assert.equal(document.querySelector('#sortDirBtn').getAttribute('aria-label'), '从低到高');
document.querySelector('#sortSelect').value = '';
assert.equal(currentFilters().sort, 'updated');
const today = new Date(2026, 0, 15);
assert.deepEqual(dateRangeOf('this_month', today), ['2026-01-01', '2026-01-31']);
assert.deepEqual(dateRangeOf('last_month', today), ['2025-12-01', '2025-12-31']);
assert.deepEqual(dateRangeOf('this_year', today), ['2026-01-01', '2026-12-31']);
""")


def test_entry_material_roles_follow_the_scheme_and_skip_hidden_roles():
    run_selection(r"""
const material = (id, label, order, presentation = 'visible') => ({id, label, order, presentation, quick_action: true});
const scheme = {materials: [
  material('invoice', '发票', 0),
  material('inspection_pdf', '查验单', 1),
  material('payment_screenshot', '付款截图', 2, 'hidden'),
  material('physical_image', '实物图', 3),
  material('custom:contract', '合同', 4),
]};
// 只保留新建条目能直接添加的三类材料，隐藏的角色不出现，顺序按方案。
assert.deepEqual(entryMaterialRoles(scheme).map((role) => role.id),
  ['inspection_pdf', 'physical_image']);
// 方案没有声明的内置角色（协议仍会注入）不显示；必需的角色即使没写声明也保留。
const injected = {declared_materials: ['invoice'], materials: [
  material('invoice', '发票', 0),
  material('payment_screenshot', '付款截图', 1),
  material('physical_image', '实物图', 2),
  material('inspection_pdf', '查验单', 3),
]};
assert.deepEqual(entryMaterialRoles(injected).map((role) => role.id), []);
const required = {...injected, materials: injected.materials.map((role) =>
  role.id === 'inspection_pdf' ? {...role, min_count: 1} : role)};
assert.deepEqual(entryMaterialRoles(required).map((role) => role.id), ['inspection_pdf']);
assert.deepEqual(entryMaterialRoles({materials: []}).map((role) => role.id), []);
// 没有方案定义时退回默认的三项（旧条目和未绑定方案仍能建条目）。
assert.deepEqual(entryMaterialRoles(null).map((role) => role.id),
  ['payment_screenshot', 'physical_image', 'inspection_pdf']);
assert.deepEqual(entryMaterialRoles(undefined).map((role) => role.label),
  ['付款截图', '实物图', '查验单 PDF']);
""")


def test_detail_modal_prev_next_buttons_and_arrow_shortcuts():
    run_selection(r"""
document.createElement = () => {
  const attrs = new Map();
  return {
    className: '', innerHTML: '', textContent: '', disabled: false, dataset: {}, children: [],
    setAttribute(k, v) { attrs.set(k, v); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    append(...items) { this.children.push(...items); },
    onclick: null,
  };
};
assert.equal(typeof detailEntryIds, 'function');
assert.equal(typeof buildDetailNav, 'function');
assert.deepEqual(detailEntryIds(), Array.from({ length: 2000 }, (_, i) => 'entry-' + i));
const steps = [];
const firstNav = buildDetailNav('entry-0', (delta, fromBtn) => steps.push([delta, fromBtn]));
assert.ok(firstNav && firstNav.children.length === 3);
assert.equal(firstNav.children[0].disabled, true);
assert.equal(firstNav.children[1].innerHTML, '1 / 2000');
assert.equal(firstNav.children[2].disabled, false);
firstNav.children[2].onclick();
assert.deepEqual(steps, [[1, true]]);
const lastNav = buildDetailNav('entry-1999', (delta, fromBtn) => steps.push([delta, fromBtn]));
assert.equal(lastNav.children[0].disabled, false);
assert.equal(lastNav.children[1].innerHTML, '2000 / 2000');
assert.equal(lastNav.children[2].disabled, true);
lastNav.children[0].onclick();
assert.deepEqual(steps, [[1, true], [-1, true]]);
// Verify single-entry list omits pager.
entryCardOrder.length = 1;
assert.equal(buildDetailNav('entry-0', () => {}), null);
""", railway=True)


def test_detail_pager_follows_grouped_visible_order():
    run_selection(r"""
document.createElement = () => {
  const attrs = new Map();
  return {
    className: '', innerHTML: '', textContent: '', disabled: false, dataset: {}, children: [],
    setAttribute(k, v) { attrs.set(k, v); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    append(...items) { this.children.push(...items); },
    onclick: null,
  };
};
// 分组视图里折叠的组不进入详情翻页，翻页顺序就是屏幕上卡片的顺序。
State.groupBy = 'passenger';
entrySelectionGroups.set('entry-1', { collapsed: true });
entrySelectionGroups.set('entry-2', { collapsed: false });
const ids = detailEntryIds();
assert.equal(ids.includes('entry-1'), false);
assert.equal(ids[0], 'entry-0');
assert.equal(ids[1], 'entry-2');
const nav = buildDetailNav('entry-0', () => {});
assert.equal(nav.children[1].innerHTML, `1 / ${ids.length}`);
State.groupBy = 'none';
entrySelectionGroups.clear();
assert.equal(detailEntryIds().length, 2000);
""", railway=True)


def test_detail_save_completion_does_not_reopen_closed_or_navigated_dialog():
    run_selection(r"""
(async () => {
  let resolveEntry;
  globalThis.Api = { getEntry: () => new Promise(resolve => { resolveEntry = resolve; }) };
  const updates = [], opened = [];
  syncEntryAfterChange = async (id) => updates.push(id);
  openEntryDetail = async (...args) => opened.push(args);
  const old = { mask: { isConnected: true }, close() { throw new Error('should replace in place'); } };
  State.activeDetailModal = old;
  let pending = reopenEntryDetail(old, 'entry-0');
  old.mask.isConnected = false;
  resolveEntry({ id: 'entry-0' });
  await pending;
  assert.equal(opened.length, 0);
  assert.deepEqual(updates, ['entry-0']);

  old.mask.isConnected = true;
  pending = reopenEntryDetail(old, 'entry-0');
  // 下一条还在加载，旧弹窗暂时仍连接着，也不能在保存后抢回显示。
  detailOpenSequence++;
  resolveEntry({ id: 'entry-0' });
  await pending;
  assert.equal(opened.length, 0);

  pending = reopenEntryDetail(old, 'entry-0');
  resolveEntry({ id: 'entry-0' });
  await pending;
  assert.equal(opened.length, 1);
  assert.equal(opened[0][0], 'entry-0');
  assert.equal(opened[0][2].replaceModal, old);
})().catch(error => { console.error(error); process.exitCode = 1; });
""")


def test_scoped_filter_options_keep_global_titles_available_for_entry_creation():
    run_selection(r"""
(async () => {
  configuredTitleNames = () => ['方案抬头'];
  State.activeTitle = '';
  State.allTags = ['全库标签'];
  globalThis.Api = {
    scopeFilterOptions: async () => ({ titles: ['本批抬头'], profile_ids: [], tags: ['本批标签'] }),
    listTitles: async () => ['本批抬头', '其他批次抬头'],
  };
  await refreshTitleOptions();
  const options = document.querySelector('#filterTitle').innerHTML;
  assert.ok(options.includes('本批抬头'));
  assert.ok(!options.includes('其他批次抬头'));
  assert.ok(knownTitleValues().includes('其他批次抬头'));
  assert.deepEqual(State.allTags, ['全库标签']);
})().catch(error => { console.error(error); process.exitCode = 1; });
""")


def test_detail_close_restores_last_card_without_changing_selection_or_stealing_modal_focus():
    run_selection(r"""
const root = document.querySelector('#modalRoot');
const first = entryCardNodes.get('entry-0'), last = entryCardNodes.get('entry-3');
for (const card of [first, last]) {
  card.isConnected = true;
  card.focus = () => { document.activeElement = card; };
  card.scrollIntoView = () => {};
}
State.selected.add('entry-0');
restoreEntryDetailFocus('entry-3');
assert.equal(document.activeElement, last);
assert.equal(State.focusedEntryId, 'entry-3');
assert.equal(last.classList.contains('detail-return-focus'), true);
assert.deepEqual([...State.selected], ['entry-0']);

// 有上层或来源弹窗时不把焦点抢回背景列表。
root.lastChild = {};
restoreEntryDetailFocus('entry-0');
assert.equal(document.activeElement, last);
assert.equal(first.classList.contains('detail-return-focus'), false);
root.lastChild = null;
entrySelectionGroups.set('entry-0', { collapsed: true });
restoreEntryDetailFocus('entry-0');
assert.equal(document.activeElement, last);
entrySelectionGroups.clear();
first.isConnected = false;
restoreEntryDetailFocus('entry-0');
assert.equal(document.activeElement, last);
restoreEntryDetailFocus('deleted-entry');
assert.equal(document.activeElement, last);
""")


def test_batch_reimbursement_summary_menu_dialog_and_permissions():
    run_selection(r"""
(async () => {
  const mkEl = (tag = 'div', cls = '', html = '') => {
    const children = new Map();
    const attrs = new Map();
    const listeners = {};
    const node = {
      tagName: tag.toUpperCase(), className: cls, innerHTML: html, textContent: '',
      value: '', checked: false, disabled: false, open: false, dataset: {}, children: [],
      style: {},
      classList: {
        _set: new Set(cls ? cls.split(/\s+/) : []),
        toggle(k, on) { if (on === undefined ? !this._set.has(k) : on) this._set.add(k); else this._set.delete(k); },
        add(...ks) { ks.forEach(k => this._set.add(k)); },
        remove(...ks) { ks.forEach(k => this._set.delete(k)); },
        contains(k) { return this._set.has(k); },
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      appendChild(c) { this.children.push(c); return c; },
      append(...cs) { this.children.push(...cs); },
      replaceChildren(...cs) { this.children = cs; },
      addEventListener(ev, fn) { (listeners[ev] ||= []).push(fn); },
      dispatch(ev) { (listeners[ev] || []).forEach(fn => fn()); },
      querySelector(sel) {
        if (!children.has(sel)) children.set(sel, mkEl());
        return children.get(sel);
      },
      querySelectorAll() { return []; },
      getBoundingClientRect: () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }),
      scrollLeft: 0, scrollWidth: 0, clientWidth: 0,
      focus() {},
    };
    return node;
  };
  let curModal, menuNode, confirmCalls = 0;
  const apiCalls = [], toasts = [];
  document.createElement = (tag) => mkEl(tag);
  globalThis.el = mkEl;
  globalThis.esc = s => String(s ?? '');
  globalThis.mkBtn = (textContent, style, onclick) => Object.assign(mkEl('button'), {textContent, style, onclick});
  globalThis.toast = (msg, kind) => toasts.push([msg, kind]);
  globalThis.refreshEntries = async () => {};
  globalThis.loadBatches = async () => {};
  globalThis.confirmDialog = async () => { confirmCalls += 1; return true; };
  globalThis.iconEdit = () => '<svg/>';
  globalThis.iconCheck = () => '<svg/>';
  globalThis.iconNote = () => '<svg/>';
  globalThis.uiIcon = () => '<svg/>';
  globalThis.showContextMenu = (m) => { menuNode = m; };
  globalThis.closeEntryMenu = () => {};
  globalThis.syncHorizontalScrollers = () => {};
  globalThis.verificationVisible = () => false;
  globalThis.cloudRecognitionVisible = () => false;
  globalThis.AdapterUI = { schemeBadgeHtml: () => '', cardActions: () => [], bindCardActions: () => {} };
  document.querySelector('#batchFolders').querySelector = () => mkEl();
  globalThis.modal = (opts) => {
    curModal = {...opts, mask: {isConnected: true}, close() {
      this.closed = true; this.mask.isConnected = false; opts.onClose?.();
    }};
    return curModal;
  };

  const batchObj = {
    id: 'b-1', name: '七月采购', archived: false, count: 2, entry_ids: ['e-1', 'e-2'],
    stats: {count: 2, total: '100.00', draft: 0, partial: 0, complete: 2, check_blocked: 0, check_warning: 0, by_profile: []},
    reimbursement_stage: 'organizing', reimbursement_date: '', reimbursement_note: '',
  };
  State.batches = [batchObj];
  State.batchFilter = 'b-1';
  State.entries = [];
  State.selected = new Set();

  let hubConnected = false, hubIsAdmin = false, hubShared = null;
  globalThis.HubUI = {
    isConnected: () => hubConnected,
    isAdmin: () => hubIsAdmin,
    batchInfo: () => hubShared,
    batchIndicatorHtml: () => '',
    badgeHtml: () => '',
    cardNoteHtml: () => '',
    renderBatchBar: () => {},
    refreshState: async () => {},
  };
  globalThis.Api = {
    getBatch: async () => ({...batchObj}),
    updateBatchReimbursement: async (...args) => { apiCalls.push(['localSave', ...args]); return {batch: batchObj}; },
    batchReimbursementHistory: async (id) => { apiCalls.push(['localHist', id]); return {history: [{from_stage: 'organizing', to_stage: 'reimbursed', stage_date: '2026-07-05', note: '已打款', actor_name: '本机', changed_at: '2026-07-05T10:00:00'}]}; },
    hubUpdateBatchReimbursement: async (...args) => { apiCalls.push(['hubSave', ...args]); return {batch: batchObj}; },
    hubBatchReimbursementHistory: async (id) => { apiCalls.push(['hubHist', id]); return {history: []}; },
  };

  // 1. Summary bar shows 整理中 for organizing and legacy submitted_finance; green 已报销 · 日期 for reimbursed
  updateListSummary();
  assert.match(document.querySelector('#stats').innerHTML, /<span>整理中<\/span>/);
  batchObj.reimbursement_stage = 'submitted_finance';
  updateListSummary();
  assert.match(document.querySelector('#stats').innerHTML, /<span>整理中<\/span>/);

  // Batch menu for organizing shows 标为已报销…
  openBatchMenu(10, 10, batchObj);
  assert.ok(menuNode.children.some(it => String(it.innerHTML || '').includes('标为已报销…')));

  // 2. Reimbursed batch: folder chip shows .batch-reimb-mark (not 已交财务), card badge has is-reimbursed, summary shows 已报销 · 日期
  batchObj.reimbursement_stage = 'reimbursed';
  batchObj.reimbursement_date = '2026-07-05';
  batchObj.reimbursement_note = '已打款';
  renderBatchFolders();
  const folderHtml = document.querySelector('#batchFolders').innerHTML;
  assert.match(folderHtml, /class="batch-reimb-mark"/);
  assert.doesNotMatch(folderHtml, /已交财务/);

  updateListSummary();
  assert.match(document.querySelector('#stats').innerHTML, /batch-stage-pill is-reimbursed/);
  assert.match(document.querySelector('#stats').innerHTML, /已报销 · 2026-07-05/);

  State.batchFilter = '';
  const cardNode = entryCard({
    id: 'e-1', profile_id: 'p-1', profile_name: '张三', seller: '测试店', total: '50.00',
    invoice_date: '2026-07-01', invoice_no: 'INV-1', status: 'complete', attachments: [],
    fields: { paid_amount: { current: '50.00' }, actual_item: { current: '耗材' }, notes: { current: '' } },
    batches: [{ id: 'b-1', name: '七月采购', archived: false, reimbursement_stage: 'reimbursed', reimbursement_date: '2026-07-05' }],
    tags: [], check_lines: [],
  });
  State.batchFilter = 'b-1';
  const cardHtml = cardNode.children.map(c => c.innerHTML || '').join('');
  assert.match(cardHtml, /badge batch badge-action is-reimbursed/);

  // Batch menu for reimbursed shows 报销状态 / 撤回… and disables 删除批次
  openBatchMenu(10, 10, batchObj);
  assert.ok(menuNode.children.some(it => String(it.innerHTML || '').includes('报销状态 / 撤回…')));
  const delBtn = menuNode.children.find(it => String(it.innerHTML || '').includes('删除批次'));
  assert.ok(delBtn && delBtn.className.includes('is-disabled') && delBtn.getAttribute('aria-disabled') === 'true');

  // Entry menu on reimbursed entry keeps notes/tags/batch-note and omits move/delete actions
  openEntryMenu(10, 10, {
    id: 'e-1',
    batches: [{ id: 'b-1', name: '七月采购', archived: false, reimbursement_stage: 'reimbursed', reimbursement_date: '2026-07-05' }],
    check_lines: [],
  });
  const entryMenuLabels = menuNode.children.map(it => String(it.innerHTML || ''));
  assert.ok(entryMenuLabels.some(s => s.includes('编辑条目备注')));
  assert.ok(entryMenuLabels.some(s => s.includes('打标签')));
  assert.ok(entryMenuLabels.some(s => s.includes('批次催办备注')));
  assert.ok(!entryMenuLabels.some(s => s.includes('移动到其他批次')));
  assert.ok(!entryMenuLabels.some(s => s.includes('移出当前批次')));
  assert.ok(!entryMenuLabels.some(s => s.includes('删除条目')));

  // 3. Offline dialog for organizing: has #reimbAlsoArchive, empty-batch guard, and saves with alsoArchive
  batchObj.reimbursement_stage = 'organizing';
  batchObj.reimbursement_date = '';
  batchObj.reimbursement_note = '';
  batchObj.count = 0;
  batchObj.entry_ids = [];
  batchObj.stats.count = 0;
  await openBatchReimbursementDialog(batchObj);
  assert.equal(curModal.footer[1].disabled, true);
  assert.match(curModal.body.innerHTML, /空批次不能标记为已报销/);
  curModal.close();

  batchObj.count = 2;
  batchObj.entry_ids = ['e-1', 'e-2'];
  batchObj.stats.count = 2;
  const originalGetBatch = Api.getBatch;
  let resolveBatch, batchReads = 0;
  Api.getBatch = () => { batchReads += 1; return new Promise(resolve => { resolveBatch = resolve; }); };
  const firstOpen = openBatchReimbursementDialog(batchObj);
  const duplicateOpen = openBatchReimbursementDialog(batchObj);
  assert.equal(batchReads, 1);
  resolveBatch({...batchObj});
  await Promise.all([firstOpen, duplicateOpen]);
  Api.getBatch = originalGetBatch;
  assert.equal(curModal.footer.length, 2);
  assert.match(curModal.body.innerHTML, /id="reimbAlsoArchive"/);
  curModal.body.querySelector('#reimbDate').value = '2026-07-12';
  curModal.body.querySelector('#reimbNote').value = '已到账';
  curModal.body.querySelector('#reimbAlsoArchive').checked = true;
  const details = curModal.body.querySelector('#reimbHistoryDetails');
  details.open = true;
  await details.dispatch('toggle');
  await new Promise(r => setTimeout(r, 0));
  assert.equal(apiCalls[0][0], 'localHist');
  assert.match(curModal.body.querySelector('#reimbHistoryBox').innerHTML, /整理中 → 已报销/);
  await curModal.footer[1].onclick();
  assert.deepEqual(apiCalls[1], ['localSave', 'b-1', 'reimbursed', '2026-07-12', '已到账', true, false]);
  assert.equal(curModal.closed, true);

  // 4. Shared archived reimbursed batch: member is read-only; admin can one-step 撤回已报销 with unarchiveIfNeeded=true
  batchObj.reimbursement_stage = 'reimbursed';
  batchObj.reimbursement_date = '2026-07-12';
  batchObj.archived = true;
  hubConnected = true;
  hubIsAdmin = false;
  hubShared = {space_id: 'sp-1', reimbursement_revision: 3};
  await openBatchReimbursementDialog(batchObj);
  assert.equal(curModal.footer.length, 1);
  assert.match(curModal.body.innerHTML, /由管理员统一更新，队员只读/);

  curModal.close();
  hubIsAdmin = true;
  await openBatchReimbursementDialog(batchObj);
  assert.equal(curModal.footer.length, 2);
  const revokeBtn = curModal.footer.find(b => b.textContent === '撤回已报销');
  assert.ok(revokeBtn);
  curModal.body.querySelector('#reimbNote').value = '退回补图';
  await revokeBtn.onclick();
  assert.equal(confirmCalls, 1);
  assert.deepEqual(apiCalls.at(-1), ['hubSave', 'b-1', 'organizing', '', '退回补图', 3, false, true]);
})().catch(error => { console.error(error); process.exitCode = 1; });
""")


def test_archived_search_match_hint_and_jump():
    run_selection(r"""
(async () => {
  const mkEl = (tag = 'div', cls = '', html = '') => {
    const attrs = new Map();
    const listeners = {};
    const children = [];
    const node = {
      tagName: tag.toUpperCase(), className: cls, innerHTML: html, textContent: '',
      value: '', hidden: false, dataset: {}, children, style: {},
      classList: {
        _set: new Set(cls ? cls.split(/\s+/) : []),
        toggle(k, on) { if (on === undefined ? !this._set.has(k) : on) this._set.add(k); else this._set.delete(k); },
        add(...ks) { ks.forEach(k => this._set.add(k)); },
        remove(...ks) { ks.forEach(k => this._set.delete(k)); },
        contains(k) { return this._set.has(k); },
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      appendChild(c) { children.push(c); return c; },
      replaceChildren(...cs) { this.children = cs; },
      addEventListener(ev, fn) { (listeners[ev] ||= []).push(fn); },
      querySelector(sel) {
        if (sel === '[data-jump-archived]') return this._jumpBtn ||= mkEl('button');
        return mkEl();
      },
      querySelectorAll() { return []; },
      getBoundingClientRect: () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }),
      scrollLeft: 0, scrollWidth: 0, clientWidth: 0,
      focus() {},
    };
    return node;
  };
  document.createElement = (tag) => mkEl(tag);
  globalThis.el = mkEl;
  globalThis.esc = s => String(s ?? '');
  globalThis.showSearchHintIfEmpty = () => {};
  globalThis.updateQuickViewButtons = () => {};
  globalThis.syncHorizontalScrollers = () => {};
  globalThis.syncFilterControlStates = () => {};
  globalThis.renderBatchFolders = () => {};

  const focused = [];
  globalThis.refreshEntries = async () => { focused.push([State.batchFilter, document.querySelector('#filterKeyword').value, document.querySelector('#filterProfile').value]); };

  document.querySelector('#filterKeyword').value = '示波器';
  document.querySelector('#filterProfile').value = 'p-1';
  State.batchFilter = '';
  State.selected = new Set(['e-1']);
  State.tagFilter = '设备';

  // Case 1: matched_with_filters > 0 -> shows '查看已归档', keeps filters and switches to ARCHIVED_BATCH_ID
  const bar1 = buildArchivedMatchBar({ keyword: '示波器', matched_with_filters: 2, matched_keyword_only: 2 });
  assert.ok(bar1);
  assert.match(bar1.innerHTML, /已归档中还有 <b>2<\/b> 条匹配/);
  assert.match(bar1.innerHTML, /查看已归档/);
  bar1.querySelector('[data-jump-archived]').onclick();
  assert.equal(State.selected.size, 0);
  assert.equal(State.batchFilter, ARCHIVED_BATCH_ID);
  assert.equal(document.querySelector('#filterKeyword').value, '示波器');
  assert.equal(document.querySelector('#filterProfile').value, 'p-1');

  // Case 2: matched_with_filters === 0 & matched_keyword_only === 3 -> shows '清空筛选并查看已归档', clears extra filters while keeping keyword
  State.batchFilter = '';
  State.selected = new Set(['e-2']);
  document.querySelector('#filterProfile').value = 'p-1';
  State.tagFilter = '设备';
  const bar2 = buildArchivedMatchBar({ keyword: '示波器', matched_with_filters: 0, matched_keyword_only: 3 });
  assert.ok(bar2);
  assert.match(bar2.innerHTML, /已归档中有 <b>3<\/b> 条匹配「示波器」（被当前筛选隐藏）/);
  assert.match(bar2.innerHTML, /清空筛选并查看已归档/);
  bar2.querySelector('[data-jump-archived]').onclick();
  assert.equal(State.selected.size, 0);
  assert.equal(State.batchFilter, ARCHIVED_BATCH_ID);
  assert.equal(document.querySelector('#filterKeyword').value, '示波器');
  assert.equal(document.querySelector('#filterProfile').value, '');
  assert.equal(State.tagFilter, '');
})().catch(error => { console.error(error); process.exitCode = 1; });
""")
