"""批量导入选择/预览与汇总/导出弹窗的 Vue 前端专属测试。"""

from tests.frontend_helper import run_node_script


def run_transfer(script: str) -> None:
    harness = r"""
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);

const ctx = createTsSandbox({ assert }, {
  html: '<!doctype html><html><body><div id="app"></div><div id="modalRoot"></div><div id="toastRoot"></div></body></html>',
});

const startupDir = path.join(FRONTEND_SRC, 'workspace', 'startup');
if (fs.existsSync(startupDir)) {
  for (const file of fs.readdirSync(startupDir).filter((f) => f.endsWith('.ts')).sort()) {
    ctx.loadTsFile(path.join(startupDir, file));
  }
}
for (const name of ['qr-ticket.ts', 'bindle-ui.ts', 'payment-ai-ui.ts', 'app.ts']) {
  ctx.loadTsFile(path.join(FRONTEND_SRC, name));
}
ctx.sandbox.loadComponent = (name) => ctx.loadSubModule(path.join(FRONTEND_SRC, name + '.vue')).default;
ctx.run(process.argv[2], '<transfer-test>');
"""
    result = run_node_script(harness, script, check=False)
    assert result.returncode == 0, result.stderr


def test_batch_import_choice_dismisses_qr_tip_reactively_and_triggers_pickers():
    run_transfer(r"""
(async () => {
  const notices = [];
  const profileCalls = [];
  const apiCalls = [];
  const previews = [];
  toast = (message, kind) => notices.push([message, kind]);
  openProfileManager = (flag) => profileCalls.push(flag);
  openBatchImportPreview = (scan, label, options) => previews.push({ scan, label, options });
  globalThis.Api = {
    setAppPreference: async (key, val) => { apiCalls.push(['pref', key, val]); },
    pickFolder: async () => ({ path: '/tmp/invoices' }),
    scanFolder: async (folder) => ({ groups: [], total_files: 3, folder }),
    pickFiles: async () => ({ paths: ['/tmp/a.pdf', '/tmp/a.xml'] }),
    scanFiles: async (paths) => ({ groups: [], total_files: paths.length }),
  };

  profileState.currentProfileId = '';
  await openBatchImport();
  assert.deepEqual(notices.at(-1), ['请先创建报账人', 'err']);
  assert.deepEqual(profileCalls, [true]);
  assert.equal(document.querySelector('#modalRoot .modal'), null);

  profileState.currentProfileId = 'p1';
  preferenceState.qrTipDismissed = false;
  await openBatchImport();

  const tip = document.querySelector('#biQrTip .qr-tip');
  assert.ok(tip);
  const choiceBody = document.querySelector('#modalRoot .modal-body');
  assert.equal(choiceBody.firstElementChild.className, 'import-choice-grid');
  assert.equal(choiceBody.children[1].id, 'biQrTip');
  document.querySelector('#biQrTip .qr-tip-close').click();
  await Vue.nextTick();
  assert.equal(preferenceState.qrTipDismissed, true);
  assert.equal(document.querySelector('#biQrTip .qr-tip'), null);
  assert.deepEqual(apiCalls, [['pref', 'tidoc.hint.qrTicket.dismissed', '1']]);

  document.querySelector('#biFolder').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(previews.length, 1);
  assert.equal(previews[0].label, '/tmp/invoices');
  assert.equal(document.querySelector('#modalRoot .modal'), null);

  await openBatchImport();
  document.querySelector('#biFiles').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(previews.length, 2);
  assert.equal(previews[1].label, '2 个文件');
})().catch((e) => { console.error(e); process.exitCode = 1; });
""")


def test_batch_import_preview_handles_qr_report_inline_profile_partial_failure_and_completion():
    run_transfer(r"""
(async () => {
  const notices = [];
  const openedDetails = [];
  const openedUrls = [];
  const cleaned = [];
  const createdBatches = [];
  const refreshed = [];
  toast = (message, kind) => notices.push([message, kind]);
  openEntryDetail = async (id) => { openedDetails.push(id); };
  refreshEntries = async () => { refreshed.push(1); };
  cleanupDroppedPaths = async (paths) => { if (paths && paths.length) cleaned.push([...paths]); };
  autoBindMaterialInfos = async (infos, entries) => ({
    auto: infos.filter((x) => x.path.includes('auto')),
    manual: infos.filter((x) => x.path.includes('manual')),
  });
  openQuickProfileCreate = (onCreated) => {
    const profile = { id: 'p2', name: '李四', reviewer: '王审' };
    profileState.profiles = [...profileState.profiles, profile];
    onCreated(profile);
  };

  profileState.profiles = [{ id: 'p1', name: '张三', reviewer: '王审' }];
  profileState.currentProfileId = 'p1';
  profileState.schemes = [{ id: 's1', name: '方案一' }, { id: 's2', name: '方案二' }];
  profileState.scheme = profileState.schemes[0];
  batchState.batches = [
    { id: 'b-reimb', name: '已报销批次', archived: false, reimbursement_stage: 'reimbursed', stats: { count: 2 } },
    { id: 'b-open', name: '十月采购', archived: false, stats: { count: 1 } },
  ];
  batchState.batchFilter = 'b-reimb';

  let createAttempts = 0;
  let retryCalls = 0;
  globalThis.Api = {
    openExternalUrl: async (url) => { openedUrls.push(url); },
    fetchInvoiceByQr: async (_path, opts) => {
      retryCalls++;
      if (retryCalls === 1) throw new Error('网络超时');
      assert.equal(opts.retry_url, 'https://dppt.example.chinatax.gov.cn:8443/v/token');
      return { paths: ['/tmp/retried.pdf'] };
    },
    scanFiles: async (paths) => ({
      groups: [{ key: 'g-r', label: 'R', files: [{ path: paths[0], name: 'retried.pdf', type: 'invoice_pdf' }] }],
      total_files: 1,
      invoice_pdf_count: 1,
    }),
    batchCreateEntries: async (profileId, payload, _note, schemeId, batchId) => {
      createAttempts++;
      assert.equal(profileId, 'p2');
      assert.equal(schemeId, 's2');
      assert.equal(batchId, null);
      if (createAttempts === 1) {
        return {
          created: 1,
          created_entries: [{ group: 'g1', entry_id: 'e-ok' }],
          failed: [{
            key: 'g2',
            error: '发票已存在',
            existing_entry_id: 'e-dup',
            existing_batch_reimbursed: true,
            existing_batch_reimbursement_date: '2026-09-01',
          }],
        };
      }
      return {
        created: 1,
        created_entries: [{ group: 'g2', entry_id: 'e-fixed' }],
        failed: [],
      };
    },
    createBatch: async (name, _desc, ids) => {
      createdBatches.push([name, ids]);
      return { id: 'b-new', name };
    },
  };

  openBatchImportPreview({
    groups: [
      { key: 'g1', label: '1', files: [{ path: '/tmp/1.pdf', name: '1.pdf', type: 'invoice_pdf' }] },
      { key: 'g2', label: '2', warnings: ['缺 XML'], files: [{ path: '/tmp/2.pdf', name: '2.pdf', type: 'invoice_pdf' }] },
    ],
    ungrouped: [{ path: '/tmp/bad.xml', name: 'bad.xml', type: 'invoice_xml', warning: '无发票号' }],
    ignored: [{ path: '/tmp/other.txt', name: 'other.txt', type: 'other', warning: '忽略' }],
    total_files: 4,
    invoice_pdf_count: 2,
    matched_xml_count: 0,
  }, '示例文件夹', {
    pendingMaterialInfos: [
      { path: '/tmp/auto.png', name: 'auto.png', type: 'payment_screenshot', invoice_no: 'INV-1' },
      { path: '/tmp/manual.png', name: 'manual.png', type: 'payment_screenshot' },
    ],
    qrReport: {
      fetched: [{ name: 'ok.png', invoice_no: 'N1', warnings: [] }],
      failed: [{
        name: '<b>x</b>.png',
        invoice_no: 'N2',
        error: '被拦截',
        code: 'blocked',
        stage: 'download',
        open_url: 'https://dppt.example.chinatax.gov.cn:8443/v/token',
      }],
    },
  });

  const selectTrigger = (host) => (
    host.matches('button.select-trigger') ? host : host.querySelector('.select-trigger')
  );
  const selectLabel = (host) => selectTrigger(host).querySelector('[data-select-value]').textContent.trim();
  const chooseSelectOption = async (host, value) => {
    const trigger = selectTrigger(host);
    assert.ok(trigger, 'expected .select-trigger');
    trigger.click();
    await Vue.nextTick();
    const menu = document.getElementById('selectMenu');
    assert.ok(menu && !menu.hidden, 'expected #selectMenu open');
    const option = menu.querySelector(`.select-menu-option[data-value="${encodeURIComponent(value)}"]`);
    assert.ok(option, `expected option ${value}`);
    option.click();
    await Vue.nextTick();
  };

  // Focused reimbursed batch shows notice and keeps batch selection unbatched.
  assert.ok(notices.some(([msg]) => msg.includes('当前批次已报销锁定')));
  assert.equal(document.querySelector('#modalRoot select'), null, 'no native <select> in batch import preview');
  const previewBody = document.querySelector('#modalRoot .modal-body');
  assert.equal(previewBody.firstElementChild.tagName, 'LABEL');
  assert.equal(previewBody.children[1].className, 'batch-import-summary');
  const batchTrigger = document.querySelector('#biBatchSelect');
  assert.ok(batchTrigger.classList.contains('select-trigger'), 'id forwarded to SelectTrigger');
  assert.equal(selectLabel(batchTrigger), '未进批次');

  // QR report renders escaped text and handles open + retry failure/success.
  const qrReportEl = document.querySelector('.qr-report');
  assert.ok(qrReportEl);
  assert.ok(!qrReportEl.innerHTML.includes('<b>x</b>'));
  assert.ok(qrReportEl.textContent.includes('<b>x</b>.png'));
  assert.ok(!qrReportEl.innerHTML.includes('token'));
  document.querySelector('[data-qr-open="0"]').click();
  await Promise.resolve();
  assert.deepEqual(openedUrls, ['https://dppt.example.chinatax.gov.cn:8443/v/token']);

  const retryBtn = document.querySelector('[data-qr-retry="0"]');
  retryBtn.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(retryBtn.disabled, false);
  assert.equal(retryBtn.textContent.trim(), '重试');

  // Inline profile creation selects the new profile reactively.
  document.querySelector('.profile-create-btn').click();
  await Vue.nextTick();
  assert.equal(selectLabel(document.querySelector('[data-claimant-select]')), '李四 · 王审');

  // Select second scheme and switch to new batch creation.
  await chooseSelectOption(document.querySelector('[data-import-scheme]'), 's2');
  await chooseSelectOption(batchTrigger, '__new_batch__');
  const newBatchInput = document.querySelector('#biNewBatchName');
  assert.equal(newBatchInput.classList.contains('hidden'), false);
  assert.equal(document.activeElement, newBatchInput);

  // Empty new batch name blocks submit.
  const primaryBtn = document.querySelector('#modalRoot .modal-foot .btn.primary');
  primaryBtn.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(notices.at(-1)[0], '请填写新批次名称');
  assert.equal(createAttempts, 0);

  newBatchInput.value = '十一月第一批';
  newBatchInput.dispatchEvent(new Event('input', { bubbles: true }));

  // First submit partially fails.
  primaryBtn.click();
  await new Promise((r) => setTimeout(r, 0));
  await Vue.nextTick();

  const groupCards = [...document.querySelectorAll('.bi-group')];
  assert.equal(groupCards[0].classList.contains('created'), true);
  assert.equal(groupCards[1].classList.contains('failed'), true);
  assert.ok(groupCards[1].textContent.includes('2026-09-01'));
  assert.equal(primaryBtn.textContent, '完成已创建条目');

  document.querySelector('[data-bi-existing="e-dup"]').click();
  assert.deepEqual(openedDetails, ['e-dup']);

  // Re-checking the failed group clears its error reactively and allows retry.
  const secondCheckbox = document.querySelector('[data-bi-group="1"]');
  secondCheckbox.checked = true;
  secondCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
  await Vue.nextTick();
  assert.equal(document.querySelectorAll('.bi-group')[1].classList.contains('failed'), false);

  primaryBtn.click();
  await new Promise((r) => setTimeout(r, 0));
  await Vue.nextTick();

  assert.deepEqual(createdBatches, [['十一月第一批', ['e-ok', 'e-fixed']]]);
  assert.equal(refreshed.length, 3);
  // manual.png must not be cleaned up because autoBindMaterialInfos kept it for manual binding.
  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0].includes('/tmp/manual.png'), false);
  assert.equal(cleaned[0].includes('/tmp/auto.png'), true);
  assert.equal(document.querySelector('#modalRoot .modal'), null);

  // Also test successful QR retry + cancel cleanup.
  openBatchImportPreview({ groups: [], total_files: 0 }, '', {
    qrReport: {
      fetched: [],
      failed: [{
        name: 'retry.png',
        invoice_no: 'N9',
        error: '重试一次',
        code: 'blocked',
        stage: 'download',
        open_url: 'https://dppt.example.chinatax.gov.cn:8443/v/token',
      }],
    },
    cleanupPaths: ['/tmp/original.png'],
  });
  const okRetryBtn = document.querySelector('[data-qr-retry="0"]');
  okRetryBtn.click();
  await new Promise((r) => setTimeout(r, 0));
  await Vue.nextTick();
  assert.equal(okRetryBtn.disabled, true);
  assert.equal(okRetryBtn.textContent.trim(), '已取回');
  assert.equal(document.querySelectorAll('#modalRoot .modal').length, 2);

  // Cancelling top retry preview cleans up retry paths without double cleanup.
  const topCancel = [...document.querySelectorAll('#modalRoot .modal-foot .btn.ghost')].at(-1);
  topCancel.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(cleaned.at(-1), ['/tmp/retried.pdf']);
})().catch((e) => { console.error(e); process.exitCode = 1; });
""")


def test_export_dialog_summary_and_result_use_reactive_vue_components():
    run_transfer(r"""
(async () => {
  const calls = [];
  const openedPaths = [];
  const notices = [];
  let finishBindle;
  toast = (message, kind) => notices.push([message, kind]);
  exportDefaultName = () => '十月报账';
  taskProgress = () => ({ update() {}, close() {} });

  globalThis.Api = {
    buildSummary: async () => ({
      count: 14,
      total: '1234.50',
      by_title: { '示例大学': 14 },
      entries: Array.from({ length: 14 }, (_, i) => ({
        invoice_no: `INV-${i + 1}`,
        seller: `销售方 ${i + 1}`,
        total: '10.00',
        status: 'complete',
      })),
    }),
    previewBindleTransfer: async () => ({
      ask_fields: [{ key: 'notes', label: '记账备注', record_count: 3 }],
    }),
    exportBindle: async (ids, name, opts) => {
      calls.push(['bindle', ids, name, opts]);
      return new Promise((resolve) => { finishBindle = resolve; });
    },
    exportOverviewExcel: async (ids, name) => {
      calls.push(['excel', ids, name]);
      throw new Error('总览保存失败');
    },
    openPath: async (target) => { openedPaths.push(target); },
  };

  // Summary dialog caps preview at 12 rows and renders hint directly in .modal-body.
  await exportSummary(['e1']);
  await Vue.nextTick();
  assert.equal(document.querySelector('#modalRoot .modal-body').firstElementChild.className, 'summary-strip');
  assert.equal(document.querySelectorAll('.summary-table tbody tr').length, 12);
  assert.ok(document.querySelector('.summary-strip').textContent.includes('¥1234.50'));
  assert.ok(document.querySelector('#modalRoot .modal-body .hint').textContent.includes('前 12 条'));
  document.querySelector('#modalRoot .modal-close').click();
  await Vue.nextTick();

  // Export dialog uses real DOM & reactive format checkboxes.
  const pendingMask = document.createElement('div');
  document.querySelector('#modalRoot').appendChild(pendingMask);
  await buildExportDialog(['e1', 'e2'], { mask: pendingMask });
  await Vue.nextTick();

  const exportBody = document.querySelector('#modalRoot .modal-body');
  assert.equal(exportBody.firstElementChild.className, 'export-options');
  const bindleBox = document.querySelector('[data-export="bindle"]');
  const excelBox = document.querySelector('[data-export="excel"]');
  const bindleName = document.querySelector('[data-export-name="bindle"]');
  const excelName = document.querySelector('[data-export-name="excel"]');
  assert.equal(bindleBox.checked, true);
  assert.equal(bindleName.disabled, false);
  assert.equal(excelBox.checked, false);
  assert.equal(excelName.disabled, true);
  assert.equal(excelName.closest('.export-filename-row').hidden, true);

  // Empty filename focuses the missing filename input via dialog.getBodyComponent().
  const savedBindleName = bindleName.value;
  bindleName.value = '   ';
  bindleName.dispatchEvent(new Event('input', { bubbles: true }));
  const submitBtn = document.querySelector('#modalRoot .modal-foot .btn.primary');
  await submitBtn.onclick();
  assert.deepEqual(notices.at(-1), ['请填写文件名', 'err']);
  assert.equal(document.activeElement, bindleName);
  assert.equal(exportBody.inert, false);
  bindleName.value = savedBindleName;
  bindleName.dispatchEvent(new Event('input', { bubbles: true }));

  // Check Excel and optional ask_field.
  excelBox.checked = true;
  excelBox.dispatchEvent(new Event('change', { bubbles: true }));
  await Vue.nextTick();
  assert.equal(excelName.disabled, false);
  assert.equal(excelName.closest('.export-filename-row').hidden, false);

  const askBox = document.querySelector('[data-transfer-field="notes"]');
  askBox.checked = true;
  askBox.dispatchEvent(new Event('change', { bubbles: true }));

  const cancelBtn = document.querySelector('#modalRoot .modal-foot .btn.ghost');
  const firstSubmit = submitBtn.onclick();
  assert.equal(submitBtn.disabled, true);
  assert.equal(exportBody.inert, true);
  // Duplicate click & cancel while submitting are ignored.
  await submitBtn.onclick();
  cancelBtn.click();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ['bindle', ['e1', 'e2'], '十月报账-绑定包', { include_ask_fields: ['notes'] }]);

  finishBindle({ path: '/exports/十月报账-绑定包.tidoc' });
  await firstSubmit;
  await Vue.nextTick();

  // Partial failure keeps completed file in ExportResultDialog and unchecks bindle only.
  assert.equal(calls.length, 2);
  assert.equal(bindleBox.checked, false);
  assert.equal(bindleName.disabled, true);
  assert.equal(excelBox.checked, true);
  assert.equal(submitBtn.disabled, false);
  assert.equal(exportBody.inert, false);
  assert.match(notices.at(-1)[0], /总览保存失败/);

  assert.equal([...document.querySelectorAll('#modalRoot .modal-body')].at(-1).firstElementChild.className, 'attach-list');

  const openBtn = document.querySelector('[data-open-export="/exports/十月报账-绑定包.tidoc"]');
  const dirBtn = document.querySelector('[data-open-export-dir="/exports"]');
  assert.ok(openBtn);
  assert.ok(dirBtn);
  openBtn.click();
  dirBtn.click();
  await Promise.resolve();
  assert.deepEqual(openedPaths, ['/exports/十月报账-绑定包.tidoc', '/exports']);
})().catch((e) => { console.error(e); process.exitCode = 1; });
""")


def test_different_invoice_drop_keeps_origin_assignment_and_cleans_up_on_cancel_or_create():
    run_transfer(r"""
(async () => {
  const cleaned = [], writes = [];
  const file = {path:'/stage/new.xml', name:'new.xml', type:'invoice_xml'};
  profileState.profiles = [{id:'p1',name:'甲'}, {id:'p2',name:'乙'}];
  profileState.currentProfileId = 'p1';
  batchState.batches = [{id:'b1',name:'当前批次'}, {id:'b2',name:'原批次'}];
  batchState.batchFilter = 'b1';
  globalThis.Api = {
    getEntry: async () => ({id:'source',invoice_no:'100',profile_id:'p2',batches:[{id:'b2'}]}),
    parseFiles: async (xml,pdf) => {
      assert.equal(xml,file.path); assert.equal(pdf,null);
      return {parsed:{invoice_no:'200'}};
    },
    scanFiles: async paths => {
      assert.deepEqual(paths,[file.path]);
      return {total_files:1, invoice_xml_only_count:1, groups:[{key:'xml',label:'200',invoice_no:'200',files:[file]}]};
    },
    listEntries: async () => [{id:'unrelated',invoice_no:'1200'}],
    addAttachment: async () => writes.push('add'),
    batchCreateEntries: async (profile, groups, note, scheme, batch) => {
      writes.push([profile, groups[0].files, batch]);
      return {created:1,created_entries:[{entry_id:'new',group:'xml'}],failed:[]};
    },
    setEntriesBatch: async (ids,batch) => writes.push([ids,batch]),
    cleanupDroppedFiles: async paths => cleaned.push(...paths),
  };
  materialInfosForPaths = async () => [file];
  const pending = addDroppedMaterialFiles('source',[file]);
  await new Promise(resolve => setTimeout(resolve,0));
  const ok = document.querySelector('.modal.compact .btn.primary');
  assert.equal(ok.textContent,'新建条目');
  ok.click();
  assert.equal(await pending,false);
  assert.deepEqual(cleaned,[]);
  assert.deepEqual(writes,[]);
  const preview = document.querySelector('.modal.wide');
  assert.match(preview.querySelector('[data-claimant-select]').textContent,/乙/);
  assert.match(preview.querySelector('#biBatchSelect').textContent,/原批次/);
  assert.match(preview.querySelector('.batch-import-summary').textContent,/XML1/);
  assert.match(preview.textContent,/new.xml/);
  preview.querySelector('.modal-close').click();
  await Vue.nextTick();
  assert.deepEqual(cleaned,[file.path]);
  assert.deepEqual(writes,[]);

  refreshEntries = async () => {};
  confirmDialog = async () => true;
  await addDroppedMaterialFiles('source',[file]);
  assert.deepEqual(cleaned,[file.path]);
  document.querySelector('.modal.wide .btn.primary').click();
  await new Promise(resolve => setTimeout(resolve,0));
  assert.deepEqual(writes,[['p2',[{path:file.path,type:file.type}],'b2'],[['new'],'b2']]);
  assert.deepEqual(cleaned,[file.path,file.path]);
  assert.equal(document.querySelector('#modalRoot .modal'),null);
})().catch(e => { console.error(e); process.exitCode=1; });
""")


def test_invoice_picker_cancel_existing_unknown_and_matching_number():
    run_transfer(r"""
(async () => {
  const opened = [], added = [], prompts = [], errors = [];
  let number = '200', accept = false, closed = 0, refreshed = 0;
  const file = {path:'/new.pdf',type:'invoice_pdf'};
  globalThis.Api = {
    pickFiles: async () => ({paths:[file.path]}),
    getEntry: async () => ({id:'source',invoice_no:'100',profile_id:'p2',batches:[]}),
    parseFiles: async () => ({parsed:{invoice_no:number}}),
    scanFiles: async () => ({groups:[{invoice_no:number,files:[file]}]}),
    listEntries: async () => [{id:'existing',invoice_no:'200'}],
    addAttachment: async (...args) => { added.push(args);return {id:'a'}; },
  };
  toast = (msg,kind) => {if (kind==='err') errors.push(msg);};
  confirmDialog = async options => { prompts.push(options.confirmText);return accept; };
  openEntryDetail = async id => opened.push(id);
  const pick = () => pickAndAddAttachmentsToEntry('source',file.type,()=>refreshed++,()=>closed++);
  await pick();
  assert.deepEqual(opened,[]); assert.equal(closed,0);
  accept=true;
  await pick();
  assert.deepEqual(opened,['existing']); assert.equal(closed,1);
  number='';
  await pick();
  assert.equal(errors.length,1);
  assert.deepEqual(added,[]);
  number='100';
  await pick();
  assert.equal(added.length,1);
  assert.equal(refreshed,1);
  assert.deepEqual(prompts,['打开已有条目','打开已有条目']);
})().catch(e => { console.error(e); process.exitCode=1; });
""")


def test_invoice_paste_keeps_other_materials_separate_and_cleans_up_on_cancel_or_error():
    run_transfer(r"""
(async () => {
  const cleaned = [], writes = [], previews = [], errors = [], prompts = [];
  const paths = ['/stage/other.pdf','/stage/pay.png'];
  let paste, accept = false, unreadable = false;
  document.addEventListener = (name, fn) => { if (name==='paste') paste=fn; };
  setupClipboardUpload();
  entryState.activeDetailEntryId = 'source';
  const event = { preventDefault() {}, clipboardData: {files:paths.map(path=>({name:path,path}))} };
  toast = (message, kind) => {if (kind==='err') errors.push(message);};
  confirmDialog = async options => { prompts.push(options.message);return accept; };
  openBatchImportPreview = (scan,label,options) => previews.push(options);
  materialInfosForPaths = async () => paths.map(path=>({path,type:classifyAttachmentByName(path)}));
  globalThis.Api = {
    getEntry: async () => ({id:'source',invoice_no:'100',profile_id:'p2',batches:[]}),
    parseFiles: async () => {
      if (unreadable) throw new Error('读取失败');
      return {parsed:{invoice_no:'200'}};
    },
    scanFiles: async files => {
      assert.deepEqual(files,[paths[0]]);
      return {groups:[{invoice_no:'200',files:[]}]};
    },
    listEntries: async () => [],
    addAttachment: async () => writes.push('add'),
    cleanupDroppedFiles: async files => cleaned.push(files),
  };
  await paste(event);
  assert.match(prompts[0],/其他材料/);
  assert.deepEqual(cleaned,[paths]);
  assert.equal(previews.length,0);
  accept = true;
  await paste(event);
  assert.deepEqual(previews,[{fromEntry:{profileId:'p2',batchId:''},cleanupPaths:paths}]);
  assert.equal(cleaned.length,1);
  unreadable = true;
  await paste(event);
  assert.equal(errors.length,1);
  assert.equal(prompts.length,2);
  assert.equal(cleaned.length,2);
  assert.deepEqual(writes,[]);
})().catch(e => { console.error(e); process.exitCode=1; });
""")
