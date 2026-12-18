"""绑定包前端逻辑、组件拆分与方案选择交互测试。"""
import json

import pytest

from tests.frontend_helper import run_node_script


@pytest.mark.parametrize('payload, expected', [
    ({'profiles': [
        {'id': 'current', 'name': '当前报账人', 'reviewer': '审核甲'},
        {'id': 'other', 'name': '另一报账人', 'reviewer': '审核乙'},
        {'id': 'history-only', 'name': '历史修改人', 'reviewer': '审核丙'},
    ], 'entries': [{'profile_id': 'current'}, {'profile_id': 'other'}, {'profile_id': 'other'}]},
     [('current', '当前报账人', '审核甲'), ('other', '另一报账人', '审核乙')]),
    ({'entries': [{'profile_id': 'legacy', 'profile_name': '旧包报账人', 'reviewer': '旧包审核人'}, {}]},
     [('legacy', '旧包报账人', '旧包审核人'), ('__fallback__', '本机报账人', '本机审核人')]),
    ({'profiles': [{'id': 'history-only', 'name': '历史修改人'}], 'entries': []}, []),
])
def test_profile_choices_follow_actual_entries(payload, expected):
    script = r"""
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);
const ctx = createTsSandbox();
ctx.loadTsFile(path.join(FRONTEND_SRC, 'bindle-ui.ts'));
const profiles = ctx.run(`BindlePreview.profiles(${process.argv[2]}, {name:'本机报账人', reviewer:'本机审核人'})`);
console.log(JSON.stringify(profiles.map(p=>[p.sourceId,p.name,p.reviewer])));
"""
    result = run_node_script(script, json.dumps(payload))
    assert json.loads(result.stdout) == [list(profile) for profile in expected]


def test_bindle_ui_conflict_helpers_and_batch_review_reasons():
    script = r"""
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);
const ctx = createTsSandbox();
ctx.loadTsFile(path.join(FRONTEND_SRC, 'bindle-ui.ts'));
const out = ctx.run(`(() => {
  const preview = BindlePreview;
  const batch = BindleBatch;
  const entry = {
    import_action: 'conflict',
    merge_preview: {
      has_conflicts: true,
      has_changes: true,
      archived: true,
      items: [
        { key: 'att:payment_screenshot', kind: 'attachment_group', status: 'conflict', default_choice: 'keep_local',
          choices: [{value: 'keep_local', label: '保留本机'}, {value: 'replace', label: '替换'}, {value: 'merge', label: '合并'}] },
        { key: 'field:paid_amount', kind: 'field', status: 'conflict', default_choice: 'keep_local', local_value: '50', incoming_value: '43.20',
          choices: [{value: 'keep_local', label: '保留本机'}, {value: 'use_incoming', label: '采用包内'}] },
      ],
    },
  };
  const defaults = preview.defaultDecisions(entry);
  const incomingAtt = preview.incomingChoiceFor(entry.merge_preview.items[0]);
  const incomingField = preview.incomingChoiceFor(entry.merge_preview.items[1]);
  const stats = preview.summarizeDecisions(entry, {
    'att:payment_screenshot': incomingAtt,
    'field:paid_amount': incomingField,
  });
  const insp = { verified: true, entries: [entry], profiles: [] };
  const reasons = batch.reviewReasons(insp);
  const summary = batch.summarize(insp);
  return {
    isExisting: preview.isExisting(entry),
    label: preview.actionLabel(entry),
    defaults,
    incomingAtt,
    incomingField,
    stats,
    reasons,
    summary,
  };
})()`);
console.log(JSON.stringify(out));
"""
    result = run_node_script(script)
    data = json.loads(result.stdout)
    assert data['isExisting'] is True
    assert data['label'] == '已有·待确认'
    assert data['defaults'] == {'att:payment_screenshot': 'keep_local', 'field:paid_amount': 'keep_local'}
    assert data['incomingAtt'] == 'replace'
    assert data['incomingField'] == 'use_incoming'
    assert data['stats'] == {'addCount': 0, 'replaceCount': 1, 'updateCount': 1, 'keepCount': 0, 'remainingConflicts': 0}
    assert any('不同' in r for r in data['reasons'])
    assert any('已归档' in r for r in data['reasons'])
    assert data['summary']['conflictCount'] == 1
    assert data['summary']['allUnchanged'] is False


def test_recognition_summary_distinguishes_newer_and_unknown_results():
    script = r"""
const assert = require('node:assert');
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);
const ctx = createTsSandbox({ assert });
ctx.loadTsFile(path.join(FRONTEND_SRC, 'bindle-ui.ts'));
ctx.run(`(() => {
  const preview = BindlePreview;
  const entries = ['older', 'newer', 'newer', 'unknown', 'changed', 'current', 'missing']
    .map(invoice_recognition_state => ({invoice_recognition_state}));
  assert.equal(preview.recognitionSummary(entries),
    '1 张可用本机方法重新识别；2 张来自更新的识别方法；1 张的材料或识别设置已变化');
  assert.equal(preview.recognitionSummary([{invoice_recognition_state: 'unknown'}]), '');
  assert.equal(preview.recognitionSummary([{invoice_recognition_state: 'current'}]), '');
  assert.equal(preview.recognitionLabel(entries[3]), '');
  assert.equal(preview.recognitionLabel(entries[5]), '');
  assert.equal(preview.recognitionLabel(entries[6]), '');
})()`);
"""
    result = run_node_script(script, timeout=10, check=False)
    assert result.returncode == 0, result.stderr


def test_scheme_chooser_renders_pure_vue_without_html_concat_and_resets_on_failure():
    script = r"""
const assert = require('node:assert');
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);

const ctx = createTsSandbox({ assert });
const modals = [];
let toastMsgs = [];
Object.assign(ctx.sandbox, {
  profileState: {
    currentProfileId: 'p1',
    profileById: { p1: { id: 'p1', name: '报账甲', reviewer: '审核甲' } },
    scheme: { id: 's1', name: '方案一' },
    schemes: [
      { id: 's1', name: '方案一' },
      { id: 's2', name: '方案二' },
    ],
  },
  batchState: {
    batches: [],
    allTags: [],
  },
  Api: {
    listBatches: async () => [],
    listTags: async () => [],
    schemeDetails: async () => ({ definition: { materials: [] } }),
    inspectBindle: async (p, scheme) => ({
      verified: true,
      target_scheme_id: scheme || 's1',
      entries: [{ invoice_no: 'INV-1', total: '10', profile_id: 'p1', profile_name: '报账甲', reviewer: '审核甲' }],
      profiles: [{ id: 'p1', name: '报账甲', reviewer: '审核甲' }],
    }),
  },
  el: (tag, cls) => {
    const node = ctx.sandbox.document.createElement(tag);
    if (cls) node.className = cls;
    return node;
  },
  mkBtn: (text, cls, onclick) => {
    const btn = ctx.sandbox.document.createElement('button');
    btn.textContent = text;
    btn.className = `btn ${cls || ''}`;
    btn.onclick = onclick;
    return btn;
  },
  modal: (opts) => {
    assert.equal(opts.body, undefined, 'must pass bodyComponent instead of body');
    assert.ok(opts.bodyComponent, 'expected bodyComponent');
    if (opts.key && !opts.replace) {
      const existing = modals.find((item) => item.mask.isConnected && item.opts.key === opts.key);
      if (existing) return existing;
    }
    const mask = ctx.sandbox.document.createElement('div');
    const body = ctx.sandbox.document.createElement('div');
    const app = ctx.sandbox.Vue.createApp(opts.bodyComponent, opts.bodyProps || {});
    const vm = app.mount(body);
    mask.replaceChildren(body);
    ctx.sandbox.document.querySelector('#modalRoot').appendChild(mask);
    const handle = {
      mask,
      body,
      foot: opts.footer,
      opts,
      getBodyComponent: () => vm,
      close: () => {
        mask.remove();
        try {
          opts.onClose?.();
        } finally {
          app.unmount();
        }
      },
    };
    modals.push(handle);
    return handle;
  },
  toast: (msg, type) => { toastMsgs.push([msg, type]); },
  taskProgress: () => ({ update() {}, close() {} }),
  baseName: (p) => String(p || '').split('/').pop() || '',
  fmtMoney: (v) => String(v ?? ''),
  attachTypeLabel: (r) => r,
  cleanupDroppedPaths: async () => {},
  loadProfiles: async () => {},
  loadBatches: async () => {},
  refreshEntries: async () => {},
  refreshTagOptions: async () => {},
  openEntryDetail: async () => {},
  openUpdateDialog: () => {},
  droppedFilesToPaths: async (f) => f,
  handleSecondaryLaunch: async () => {},
});

ctx.loadTsFile(path.join(FRONTEND_SRC, 'bindle-ui.ts'));

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await ctx.sandbox.Vue.nextTick();
};

const selectTrigger = (el) => (
  el.matches('button.select-trigger') ? el : el.querySelector('.select-trigger')
);

const selectLabel = (el) => selectTrigger(el).querySelector('[data-select-value]').textContent.trim();

const chooseSelectOption = async (el, value) => {
  const trigger = selectTrigger(el);
  assert.ok(trigger, 'expected .select-trigger');
  trigger.click();
  await flush();
  const menu = ctx.sandbox.document.getElementById('selectMenu');
  assert.ok(menu && !menu.hidden, 'expected #selectMenu open');
  const option = menu.querySelector(`.select-menu-option[data-value="${encodeURIComponent(value)}"]`);
  assert.ok(option, `expected option ${value}`);
  option.click();
  await flush();
};

(async () => {
  // 1) Preview: 2 schemes -> renders SelectField[data-import-scheme], resets on error, updates on success
  let shouldFail = true;
  const reopenCalls = [];
  const baseInsp = {
    verified: true,
    target_scheme_id: 's1',
    entries: [{ invoice_no: 'INV-1', total: '10', profile_id: 'p1', profile_name: '报账甲', reviewer: '审核甲' }],
    profiles: [{ id: 'p1', name: '报账甲', reviewer: '审核甲' }],
  };
  await ctx.sandbox.openBindleImportPreview('/tmp/pkg.tidoc', baseInsp, {
    reopenWithScheme: async (schemeId) => {
      reopenCalls.push(schemeId);
      if (shouldFail) throw new Error('方案检查失败');
      return { ...baseInsp, target_scheme_id: schemeId };
    },
  });
  await flush();

  let previewModal = modals[modals.length - 1];
  let schemeSelect = previewModal.body.querySelector('[data-import-scheme]');
  assert.ok(schemeSelect, 'expected SelectField scheme chooser in preview');
  assert.equal(previewModal.body.querySelector('select'), null, 'no native <select> in preview');
  assert.equal(selectLabel(schemeSelect), '方案一');
  assert.ok(previewModal.body.querySelector('.bindle-import-options.has-scheme'));

  // Trigger failure -> select resets back to s1 and error toast is emitted
  await chooseSelectOption(schemeSelect, 's2');
  assert.deepEqual(reopenCalls, ['s2']);
  assert.equal(selectLabel(schemeSelect), '方案一');
  assert.equal(toastMsgs.at(-1)[0], '方案检查失败');

  // Trigger success -> replaces preview with s2 selected without firing onClose on old modal
  let previewCloseCount = 0;
  shouldFail = false;
  previewModal.opts.onClose = () => { previewCloseCount += 1; };
  await chooseSelectOption(schemeSelect, 's2');
  assert.equal(previewCloseCount, 1);
  previewModal = modals[modals.length - 1];
  schemeSelect = previewModal.body.querySelector('[data-import-scheme]');
  assert.equal(selectLabel(schemeSelect), '方案二');
  previewModal.close();
  await flush();

  // 2) Batch dialog: 2 schemes -> disables while inspecting, re-inspects on change, deduplicates key & wires getBodyComponent
  const inspectCalls = [];
  let releaseInspect;
  ctx.sandbox.Api.inspectBindle = async (p, scheme) => {
    inspectCalls.push([p, scheme]);
    if (inspectCalls.length === 1) {
      await new Promise((r) => { releaseInspect = r; });
    }
    return { verified: true, archive_digest: 'd-' + p + '-' + scheme, entries: [{ invoice_no: 'I1', total: '20' }] };
  };
  let batchClosedCount = 0;
  const cleanupCalls = [];
  ctx.sandbox.cleanupDroppedPaths = async (paths) => { cleanupCalls.push(paths); };
  const batchHandle = ctx.sandbox.openBindleBatch(['/tmp/a.tidoc'], {
    cleanupPaths: ['/tmp/a.tidoc'],
    onClose: () => { batchClosedCount += 1; },
  });
  const dupHandle = ctx.sandbox.openBindleBatch(['/tmp/b.tidoc']);
  assert.equal(dupHandle, batchHandle, 'duplicate key returns existing batch modal without remounting');
  assert.equal(ctx.sandbox.window.ActiveBindleBatch.mask, batchHandle.mask);
  await flush();
  const batchModal = modals[modals.length - 1];
  const batchSchemeSel = batchModal.body.querySelector('[data-import-scheme]');
  assert.ok(batchSchemeSel);
  assert.equal(batchModal.body.querySelector('select'), null, 'no native <select> in batch dialog');
  assert.equal(selectTrigger(batchSchemeSel).disabled, true, 'scheme select disabled while inspecting');
  assert.equal(batchModal.opts.guard(), true);

  releaseInspect();
  await flush();
  assert.equal(selectTrigger(batchSchemeSel).disabled, false, 'scheme select re-enabled after inspect');
  assert.equal(ctx.sandbox.window.ActiveBindleBatch.addPaths(['/tmp/c.tidoc'], ['/tmp/c.tidoc']), 1);
  await flush();
  assert.deepEqual(inspectCalls.slice(0, 2), [['/tmp/a.tidoc', 's1'], ['/tmp/c.tidoc', 's1']]);

  await chooseSelectOption(batchSchemeSel, 's2');
  assert.deepEqual(inspectCalls.slice(2), [['/tmp/a.tidoc', 's2'], ['/tmp/c.tidoc', 's2']]);
  batchModal.opts.footer[1].onclick();
  await flush();
  assert.equal(batchClosedCount, 1);
  assert.equal(ctx.sandbox.window.ActiveBindleBatch, null);
  assert.deepEqual(cleanupCalls, [['/tmp/a.tidoc', '/tmp/c.tidoc']]);

  // 3) <= 1 scheme -> neither preview nor batch renders scheme chooser
  ctx.sandbox.profileState.schemes = [{ id: 's1', name: '方案一' }];
  await ctx.sandbox.openBindleImportPreview('/tmp/pkg.tidoc', baseInsp);
  await flush();
  const singleModal = modals[modals.length - 1];
  assert.equal(singleModal.body.querySelector('[data-import-scheme]'), null);
  assert.equal(singleModal.body.querySelector('.bindle-import-options.has-scheme'), null);
})().catch((err) => { console.error(err); process.exitCode = 1; });
"""
    result = run_node_script(script, timeout=15, check=False)
    assert result.returncode == 0, result.stderr


def test_bindle_import_preview_filters_conflicts_overrides_and_review_flow():
    script = r"""
const assert = require('node:assert');
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);

const ctx = createTsSandbox({ assert });
const modals = [];
const toastMsgs = [];
const importCalls = [];

Object.assign(ctx.sandbox, {
  profileState: {
    currentProfileId: 'p1',
    profileById: { p1: { id: 'p1', name: '报账甲', reviewer: '审核甲' } },
    scheme: { id: 's1', name: '默认方案' },
    schemes: [{ id: 's1', name: '默认方案' }],
  },
  batchState: {
    batches: [],
    allTags: [],
  },
  Api: {
    listBatches: async () => [
      { id: 'b1', name: '十月批次', archived: false, stats: { count: 2 } },
      { id: 'b2', name: '历史归档', archived: true, stats: { count: 1 } },
    ],
    listTags: async () => ['差旅'],
    schemeDetails: async () => ({
      definition: {
        materials: [
          { id: 'invoice', label: '发票' },
          { id: 'payment_screenshot', label: '付款截图' },
          { id: 'contract', label: '合同' },
        ],
      },
    }),
    importBindle: async (p, pid, allowTampered, options) => {
      importCalls.push({ p, pid, allowTampered, options });
      return { message: '导入成功', imported: 1, updated: 1 };
    },
  },
  el: (tag, cls) => {
    const node = ctx.sandbox.document.createElement(tag);
    if (cls) node.className = cls;
    return node;
  },
  mkBtn: (text, cls, onclick) => {
    const btn = ctx.sandbox.document.createElement('button');
    btn.textContent = text;
    btn.className = `btn ${cls || ''}`;
    btn.onclick = onclick;
    return btn;
  },
  modal: (opts) => {
    assert.equal(opts.body, undefined, 'must pass bodyComponent instead of body');
    assert.ok(opts.bodyComponent, 'expected bodyComponent');
    const mask = ctx.sandbox.document.createElement('div');
    const body = ctx.sandbox.document.createElement('div');
    const app = ctx.sandbox.Vue.createApp(opts.bodyComponent, opts.bodyProps || {});
    const vm = app.mount(body);
    mask.replaceChildren(body);
    ctx.sandbox.document.querySelector('#modalRoot').appendChild(mask);
    const handle = {
      mask,
      body,
      foot: opts.footer,
      opts,
      getBodyComponent: () => vm,
      close: () => {
        mask.remove();
        try {
          opts.onClose?.();
        } finally {
          app.unmount();
        }
      },
    };
    modals.push(handle);
    return handle;
  },
  toast: (msg, type) => { toastMsgs.push([msg, type]); },
  taskProgress: () => ({ update() {}, close() {} }),
  baseName: (p) => String(p || '').split('/').pop() || '',
  fmtMoney: (v) => (v == null ? '—' : String(v)),
  attachTypeLabel: (r) => ({ custom_doc: '自定义单据' }[r] || r),
  loadProfiles: async () => {},
  loadBatches: async () => {},
  refreshEntries: async () => {},
  refreshTagOptions: async () => {},
  openEntryDetail: async () => {},
  openUpdateDialog: () => {},
});

ctx.loadTsFile(path.join(FRONTEND_SRC, 'bindle-ui.ts'));

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await ctx.sandbox.Vue.nextTick();
};

const chooseSelectOption = async (host, value) => {
  const trigger = host.matches('button.select-trigger') ? host : host.querySelector('.select-trigger');
  assert.ok(trigger, 'expected .select-trigger');
  trigger.click();
  await flush();
  const menu = ctx.sandbox.document.getElementById('selectMenu');
  assert.ok(menu && !menu.hidden, 'expected #selectMenu open');
  const option = menu.querySelector(`.select-menu-option[data-value="${encodeURIComponent(value)}"]`);
  assert.ok(option, `expected option ${value}`);
  option.click();
  await flush();
};

(async () => {
  const insp = {
    verified: false,
    tampered: ['manifest.json'],
    target_scheme_id: 's1',
    profiles: [{ id: 'src-p1', name: '王小明', reviewer: '李审核' }],
    profile_mapping_preview: {
      'src-p1': {
        status: 'ambiguous',
        candidates: [{ id: 'local-p1', name: '王小明', reviewer: '李审核' }],
      },
    },
    entries: [
      {
        profile_id: 'src-p1',
        profile_name: '王小明',
        reviewer: '李审核',
        import_action: 'new',
        invoice_no: 'INV-NEW',
        seller: '测试公司A',
        total: '120',
        attachments: [{ type: 'invoice_pdf' }],
        role_mapping_preview: { requires_explicit_mapping: ['custom_doc'] },
      },
      {
        profile_id: 'src-p1',
        import_action: 'conflict',
        invoice_no: 'INV-CONF',
        seller: '测试公司B',
        total: '80',
        existing_entry_id: 'e-conf',
        existing_batches: [{ id: 'b1', name: '十月批次', archived: false }],
        merge_preview: {
          archived: false,
          has_conflicts: true,
          conflict_count: 1,
          items: [
            {
              key: 'field:paid_amount',
              label: '实付金额',
              kind: 'field',
              status: 'conflict',
              default_choice: 'keep_local',
              local_value: '70',
              incoming_value: '80',
              choices: [
                { value: 'keep_local', label: '保留本机' },
                { value: 'use_incoming', label: '采用包内' },
              ],
            },
          ],
        },
      },
      {
        profile_id: 'src-p1',
        import_action: 'conflict',
        invoice_no: 'INV-ARCH',
        seller: '归档公司C',
        total: '60',
        existing_entry_id: 'e-arch',
        existing_batches: [{ id: 'b2', name: '历史归档', archived: true }],
        merge_preview: {
          archived: true,
          archived_batches: ['历史归档'],
          has_conflicts: true,
          conflict_count: 1,
          items: [
            {
              key: 'field:notes',
              label: '备注',
              kind: 'notes',
              status: 'conflict',
              default_choice: 'keep_local',
              local_value: '旧备注',
              incoming_value: '新备注',
              choices: [
                { value: 'keep_local', label: '保留本机' },
                { value: 'merge', label: '合并' },
              ],
            },
          ],
        },
      },
    ],
  };

  await ctx.sandbox.openBindleImportPreview('/tmp/demo.tidoc', insp);
  await flush();
  const m = modals[0];
  const body = m.body;
  const confirmBtn = m.opts.footer[1];
  assert.equal(confirmBtn.textContent, '导入 3 条');

  // Filter to conflict + search narrows visible rows
  body.querySelector('[data-bind-filter="conflict"]').click();
  await flush();
  const rows = [...body.querySelectorAll('.bindle-entry-row')];
  assert.equal(rows[0].hidden, true);
  assert.equal(rows[1].hidden, false);
  assert.equal(rows[2].hidden, false);

  const search = body.querySelector('#bindleSearch');
  search.value = '归档公司C';
  search.dispatchEvent(new ctx.sandbox.Event('input', { bubbles: true }));
  await flush();
  assert.equal(rows[1].hidden, true);
  assert.equal(rows[2].hidden, false);

  // Clear filters
  search.value = '';
  search.dispatchEvent(new ctx.sandbox.Event('input', { bubbles: true }));
  body.querySelector('[data-bind-filter="all"]').click();
  await flush();

  // Bulk conflict preset: incoming updates non-archived only
  body.querySelector('#bindleConflictsUseIncoming').click();
  await flush();

  // Global batch SelectField forwards id to trigger and updates selection
  const globalBatchTrigger = body.querySelector('#bindleBatchSelect');
  assert.ok(globalBatchTrigger && globalBatchTrigger.classList.contains('select-trigger'));
  await chooseSelectOption(globalBatchTrigger, 'b2');
  assert.ok(globalBatchTrigger.querySelector('[data-select-value]').textContent.includes('历史归档'));

  // Set per-entry override on row 0 to new batch
  rows[0].querySelector('[data-bind-entry-adjust]').click();
  await flush();
  assert.equal(body.querySelector('select'), null, 'no native <select> in preview');
  const rowBatchSel = rows[0].querySelector('[data-bind-entry-batch]');
  await chooseSelectOption(rowBatchSel, 'new');
  const rowBatchName = rows[0].querySelector('[data-bind-entry-new-batch]');
  rowBatchName.value = '单独新批次';
  rowBatchName.dispatchEvent(new ctx.sandbox.Event('input', { bubbles: true }));

  // Map custom material role on row 0
  const roleSel = rows[0].querySelector('[data-bind-role-source="custom_doc"]');
  await chooseSelectOption(roleSel, 'contract');

  // Tampered check required before continuing
  await confirmBtn.onclick();
  assert.equal(toastMsgs.at(-1)[0], '请确认完整性异常后再导入');
  const tamperedCb = body.querySelector('#bindleAllowTampered');
  tamperedCb.checked = true;
  tamperedCb.dispatchEvent(new ctx.sandbox.Event('change', { bubbles: true }));
  await flush();

  // Ambiguous profile mapping required before continuing
  await confirmBtn.onclick();
  assert.equal(toastMsgs.at(-1)[0], '请选择对应的本机报账人');
  const mappingSel = body.querySelector('[data-bind-profile-mapping="src-p1"]');
  await chooseSelectOption(mappingSel, 'local-p1');

  // First click enters review mode (#bindleReview visible)
  await confirmBtn.onclick();
  await flush();
  const reviewEl = body.querySelector('#bindleReview');
  assert.equal(reviewEl.classList.contains('hidden'), false);
  assert.equal(confirmBtn.textContent, '确认导入 3 条');

  // Second click performs import
  await confirmBtn.onclick();
  await flush();
  assert.equal(importCalls.length, 1);
  const call = importCalls[0];
  assert.equal(call.allowTampered, true);
  assert.deepEqual(call.options.profile_mappings, { 'src-p1': 'local-p1' });
  assert.deepEqual(call.options.role_mappings['0'], { custom_doc: 'contract' });
  assert.deepEqual(call.options.entry_batch_overrides['0'], { mode: 'new', batch_name: '单独新批次' });
  assert.equal(call.options.entry_merge_decisions['1']['field:paid_amount'], 'use_incoming');
  assert.equal(call.options.entry_merge_decisions['2']['field:notes'], 'keep_local');
})().catch((err) => { console.error(err); process.exitCode = 1; });
"""
    result = run_node_script(script, timeout=15, check=False)
    assert result.returncode == 0, result.stderr


def test_bindle_batch_and_preview_extracted_helpers():
    script = r"""
const assert = require('node:assert');
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);

const ctx = createTsSandbox({ assert });
ctx.sandbox.baseName = (p) => String(p || '').split('/').pop() || '';
const helpers = ctx.loadSubModule(path.join(FRONTEND_SRC, 'bindle', 'helpers.ts'));

const rowUnchanged = {
  path: '/tmp/u.tidoc',
  state: 'unchanged',
  checked: false,
  summary: { entryCount: 2, newCount: 0, mergeCount: 0, unchangedCount: 2, attachmentCount: 3, profiles: ['甲', '乙', '丙'] },
};
assert.equal(helpers.batchRowSummaryText(rowUnchanged), '2 条 · 甲、乙 等 3 人 · 3 份材料');
assert.match(helpers.batchRowDetailText(rowUnchanged, 'none', false, ''), /无需重复导入/);
assert.match(helpers.batchRowDetailText(rowUnchanged, 'existing', true, ''), /统一调整批次/);
assert.match(helpers.batchRowDetailText(rowUnchanged, 'none', false, '标签'), /添加标签/);

const reportText = helpers.buildBatchReportSummary(
  { stopped: true, importedPackages: 2, entriesNew: 3, entriesUpdated: 1, intoArchived: false, remainingSelected: 1 },
  1,
  2,
);
assert.equal(reportText, '已导入 2 个包（新增 3 条、补充 1 条）；1 个需单包预览；2 个未导入；剩余 1 个已暂停。');

const footerAllDone = helpers.buildBatchFooterState({
  importing: false,
  cancelRequested: false,
  runProgress: null,
  checkingCount: 0,
  allDone: true,
  doneCount: 2,
  reviewCount: 0,
  errorCount: 0,
  previewOpen: false,
  selectedRows: [],
});
assert.equal(footerAllDone.closeHidden, true);
assert.equal(footerAllDone.runText, '完成');

const footerRetry = helpers.buildBatchFooterState({
  importing: false,
  cancelRequested: false,
  runProgress: null,
  checkingCount: 0,
  allDone: false,
  doneCount: 0,
  reviewCount: 0,
  errorCount: 1,
  previewOpen: false,
  selectedRows: [{ state: 'failed' }],
});
assert.equal(footerRetry.runText, '重试未导入（1）');

const target = helpers.resolveEntryTarget(
  { import_action: 'new' },
  'default',
  '',
  'existing',
  'b1',
  '',
  false,
  [{ id: 'b1', name: '十月', archived: true }],
);
assert.deepEqual(target, { mode: 'existing', id: 'b1', label: '十月（已归档）', archived: true, unchanged: false });
assert.equal(helpers.formatEntryLocationSummary({ import_action: 'new' }, target), '导入到 · 十月（已归档）');
"""
    result = run_node_script(script, timeout=10, check=False)
    assert result.returncode == 0, result.stderr
