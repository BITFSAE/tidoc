"""Dedicated frontend tests for detail/, workspace/detail, workspace/create/, and SettingsDialog."""
from tests.test_selection_performance import run_selection


def test_detail_profile_picker_renders_native_options_and_creates_profile():
    run_selection(r"""
(async () => {
  const EntryDetailModal = loadComponent('detail/EntryDetailModal');
  profileState.profiles = [
    { id: 'p1', name: '张三', reviewer: '李四', is_default: true, created_at: '' },
    { id: 'p2', name: '王五', reviewer: '赵六', is_default: false, created_at: '' },
  ];
  profileState.currentProfileId = 'p1';

  const profileUpdates = [];
  const reopens = [];
  const toasts = [];
  let failNextUpdate = false;
  toast = (msg, kind) => toasts.push([msg, kind]);
  globalThis.Api = {
    updateEntryProfile: async (entryId, profileId, actorId) => {
      if (failNextUpdate) {
        failNextUpdate = false;
        throw new Error('更新报账人失败');
      }
      profileUpdates.push([entryId, profileId, actorId]);
      return {};
    },
  };
  globalThis.openQuickProfileCreate = async (onCreated) => {
    const created = { id: 'p3', name: '新成员', reviewer: '审核甲', is_default: false, created_at: '' };
    profileState.profiles = [...profileState.profiles, created];
    await onCreated(created);
  };

  const baseEntry = {
    id: 'e1',
    profile_id: 'p1',
    title: '',
    invoice_no: '1001',
    invoice_date: '2026-10-01',
    seller: '测试公司',
    seller_tax_id: '',
    total: '120.00',
    buyer_name: '测试单位',
    buyer_tax_id: '',
    category: '',
    tags: [],
    status: 'draft',
    check_status: 'pass',
    check_message: '',
    check_lines: [],
    check_open: [],
    source: 'pdf',
    scheme_id: null,
    scheme_revision_id: null,
    title_profile_id: '',
    created_at: '',
    updated_at: '',
    invoice_type: 'general',
    railway: {},
    fields: {
      paid_amount: { origin: '', current: '120.00', modified: false, value_source: '' },
      actual_item_name: { origin: '器材', current: '器材', modified: false, value_source: '' },
      notes: { origin: '', current: '', modified: false, value_source: '' },
    },
    inspection: null,
    batches: [],
    adapter_sources: [],
    has_invoice: true,
    has_payment: false,
    has_physical: false,
    has_inspection: false,
    completeness: { ready: false, status: 'draft', missing: ['payment_screenshot'] },
    diagnostics: [],
    paid_required: true,
    modified_fields: [],
    hub: null,
    items: [],
    attachments: [],
    history: [],
    batch_id: null,
    batch_name: '',
  };

  const host = document.body.appendChild(document.createElement('div'));
  const app = Vue.createApp(EntryDetailModal, {
    entry: baseEntry,
    reimbBatch: null,
    reimbLocked: false,
    railway: false,
    banner: null,
    showOcrSection: false,
    showPayAiSection: false,
    payAiFlagged: false,
    trackDetailSave: (fn) => fn(),
    getModal: () => ({ mask: host, body: host, foot: host, close() {}, async requestClose() {} }),
    onReopen: async (opts) => { reopens.push(opts); },
    onOnlineVerification: () => {},
  });
  app.mount(host);

  const trigger = host.querySelector('#deProfile');
  assert.ok(trigger && trigger.classList.contains('select-trigger'));
  assert.equal(host.querySelector('select'), null);

  async function openSelectMenu(btn) {
    btn.click();
    await Vue.nextTick();
    const menu = document.getElementById('selectMenu');
    assert.ok(menu && !menu.hidden);
    return menu;
  }
  async function chooseOption(btn, value) {
    const menu = await openSelectMenu(btn);
    const opt = menu.querySelector(`[data-value="${encodeURIComponent(value)}"]`);
    assert.ok(opt, `missing option ${value}`);
    opt.click();
    await Vue.nextTick();
    await new Promise((r) => setTimeout(r, 0));
  }

  let menu = await openSelectMenu(trigger);
  assert.deepEqual(
    [...menu.querySelectorAll('.select-menu-option .select-menu-label')].map((o) => o.textContent.trim()),
    ['张三 · 李四', '王五 · 赵六'],
  );
  assert.equal(trigger.querySelector('[data-select-value]').textContent.trim(), '张三 · 李四');
  trigger.click();
  await Vue.nextTick();

  // 失败时回滚选择值
  failNextUpdate = true;
  await chooseOption(trigger, 'p2');
  assert.equal(trigger.querySelector('[data-select-value]').textContent.trim(), '张三 · 李四');
  assert.equal(toasts.at(-1)[1], 'err');

  // 正常切换报账人
  await chooseOption(trigger, 'p2');
  assert.equal(trigger.querySelector('[data-select-value]').textContent.trim(), '王五 · 赵六');
  assert.deepEqual(profileUpdates, [['e1', 'p2', 'p1']]);
  assert.deepEqual(reopens, [{ relist: true }]);

  // 点击新建按钮后响应式刷新选项并提交
  const createBtn = host.querySelector('.profile-create-btn');
  assert.ok(createBtn);
  createBtn.click();
  await new Promise((r) => setTimeout(r, 0));
  await Vue.nextTick();
  menu = await openSelectMenu(trigger);
  assert.deepEqual(
    [...menu.querySelectorAll('.select-menu-option')].map((o) => decodeURIComponent(o.dataset.value)),
    ['p1', 'p2', 'p3'],
  );
  trigger.click();
  await Vue.nextTick();
  assert.equal(trigger.querySelector('[data-select-value]').textContent.trim(), '新成员 · 审核甲');
  assert.deepEqual(profileUpdates.at(-1), ['e1', 'p3', 'p1']);
  app.unmount();
  host.remove();

  // 铁路且已报销锁定时：位于 railway-owner，下拉禁用且不显示新建按钮
  const lockedHost = document.body.appendChild(document.createElement('div'));
  const lockedApp = Vue.createApp(EntryDetailModal, {
    entry: { ...baseEntry, invoice_type: 'railway', railway: { ticket_number: 'T999' } },
    reimbBatch: { id: 'b1', name: '9 月批次', archived: false, reimbursement_stage: 'reimbursed', reimbursement_date: '2026-10-02' },
    reimbLocked: true,
    railway: true,
    banner: null,
    showOcrSection: false,
    showPayAiSection: false,
    payAiFlagged: false,
    trackDetailSave: (fn) => fn(),
    getModal: () => ({ mask: lockedHost, body: lockedHost, foot: lockedHost, close() {}, async requestClose() {} }),
    onReopen: async () => {},
    onOnlineVerification: () => {},
  });
  lockedApp.mount(lockedHost);
  const lockedTrigger = lockedHost.querySelector('.railway-owner #deProfile');
  assert.ok(lockedTrigger && lockedTrigger.disabled);
  assert.equal(lockedHost.querySelector('.railway-owner .profile-create-btn'), null);
  assert.match(lockedHost.querySelector('.reimb-detail-lock-notice').textContent, /9 月批次/);
  lockedApp.unmount();
  lockedHost.remove();
})().catch((err) => { console.error(err); process.exitCode = 1; });
""", railway=True)


def test_detail_fields_items_attachments_and_payment_ai_interactions():
    run_selection(r"""
(async () => {
  const EditableField = loadComponent('detail/EditableField');
  const LockedField = loadComponent('detail/LockedField');
  const DetailItemsTable = loadComponent('detail/DetailItemsTable');
  const DetailAttachments = loadComponent('detail/DetailAttachments');
  const DetailPaymentAi = loadComponent('detail/DetailPaymentAi');

  // 1. EditableField：人工修改标记以原生模板 + HtmlFragment 渲染，锁定时仅备注可改
  const editCalls = [];
  const editHost = document.body.appendChild(document.createElement('div'));
  const editApp = Vue.createApp({
    render() {
      return Vue.h('div', [
        Vue.h(EditableField, {
          label: '实付金额',
          field: 'paid_amount',
          fieldValue: { origin: '10', current: '20', modified: true, value_source: '' },
          reimbLocked: true,
          onCommit: async (field, val) => { editCalls.push([field, val]); return true; },
        }),
        Vue.h(EditableField, {
          label: '条目备注',
          field: 'notes',
          fieldValue: { origin: '', current: '旧备注', modified: false, value_source: '' },
          reimbLocked: true,
          onCommit: async (field, val) => { editCalls.push([field, val]); return true; },
        }),
      ]);
    },
  });
  editApp.mount(editHost);
  const mark = editHost.querySelector('.field-modified-mark');
  assert.ok(mark && mark.querySelector('svg') && mark.textContent.includes('已人工修改'));
  const paidInput = editHost.querySelector('[data-edit="paid_amount"]');
  const notesInput = editHost.querySelector('[data-edit="notes"]');
  assert.equal(paidInput.disabled, true);
  assert.equal(notesInput.disabled, false);
  notesInput.value = '新备注';
  notesInput.dispatchEvent(new Event('input', { bubbles: true }));
  notesInput.dispatchEvent(new Event('change', { bubbles: true }));
  assert.deepEqual(editCalls, [['notes', '新备注']]);
  editApp.unmount();
  editHost.remove();

  // 2. LockedField：点击进入编辑，Esc 取消不提交，Enter 提交
  const lockCalls = [];
  const lockHost = document.body.appendChild(document.createElement('div'));
  const lockApp = Vue.createApp(LockedField, {
    label: '价税合计',
    field: 'total',
    value: '88.00',
    mono: true,
    money: true,
    reimbLocked: false,
    onCommit: async (field, val) => { lockCalls.push([field, val]); return true; },
  });
  lockApp.mount(lockHost);
  assert.ok(lockHost.querySelector('.lock-icon svg'));
  lockHost.querySelector('.locked-val').click();
  await Vue.nextTick();
  const lockInput = lockHost.querySelector('.locked-input');
  lockInput.value = '99.00';
  lockInput.dispatchEvent(new Event('input', { bubbles: true }));
  lockInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await Vue.nextTick();
  assert.equal(lockCalls.length, 0);
  lockHost.querySelector('.locked-val').click();
  await Vue.nextTick();
  lockInput.value = '100.00';
  lockInput.dispatchEvent(new Event('input', { bubbles: true }));
  lockInput.dispatchEvent(new Event('blur'));
  assert.deepEqual(lockCalls, [['total', '100.00']]);
  lockApp.unmount();
  lockHost.remove();

  // 3. DetailItemsTable：Tab 切换到下一单元格并复用 startEdit，支持删除
  const itemUpdates = [];
  const itemDeletes = [];
  syncEntryAfterChange = async () => {};
  toast = () => {};
  globalThis.Api = {
    updateItem: async (id, fields) => { itemUpdates.push([id, fields]); return {}; },
    deleteItem: async (id) => { itemDeletes.push(id); return {}; },
    addItem: async () => ({}),
  };
  const itemsHost = document.body.appendChild(document.createElement('div'));
  const itemsApp = Vue.createApp(DetailItemsTable, {
    entryId: 'e1',
    items: [{ id: 11, entry_id: 'e1', name: '扳手', actual_name: '套筒扳手', unit: '把', quantity: '2', unit_price: '15', total: '30', spec: '', ordinal: 0 }],
    reimbLocked: false,
    trackDetailSave: (fn) => fn(),
    onReopen: async () => {},
  });
  itemsApp.mount(itemsHost);
  const firstCell = itemsHost.querySelector('td .cell-val');
  firstCell.click();
  await Vue.nextTick();
  const firstInp = itemsHost.querySelector('input[data-item-field="actual_name"]');
  firstInp.value = '新扳手';
  firstInp.dispatchEvent(new Event('input', { bubbles: true }));
  firstInp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
  await Vue.nextTick();
  const unitTd = itemsHost.querySelector('input[data-item-field="unit"]').closest('td');
  assert.ok(unitTd.classList.contains('editing'));
  assert.deepEqual(itemUpdates, [[11, { actual_name: '新扳手' }]]);
  itemsHost.querySelector('[data-del-item="11"]').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(itemDeletes, [11]);
  itemsApp.unmount();
  itemsHost.remove();

  // 4. DetailAttachments & DetailAttachmentRow：分组、SelectField 材料类型/角色切换与删除回调
  const deletedAtts = [];
  const updatedAtts = [];
  const reclassifiedAtts = [];
  const reopenCalls = [];
  const toastMsgs = [];
  toast = (m, k) => toastMsgs.push([m, k]);
  setupMaterialDrop = () => {};
  globalThis.AdapterUI = { settings: () => ({}), attachRole: () => {} };
  globalThis.Api = {
    deleteAttachment: async (id) => {
      deletedAtts.push(id);
      return { deleted: id, paid_amount_reset: { reset: true, value: '50.00' } };
    },
    updateAttachment: async (id, patch) => {
      updatedAtts.push([id, patch]);
      return {};
    },
    openAttachment: async () => ({}),
    revealAttachment: async () => ({}),
    pickFiles: async () => ({ paths: [] }),
    reclassifyAttachment: async (id, roleId, jobId) => {
      reclassifiedAtts.push([id, roleId, jobId]);
      return {};
    },
  };
  const attHost = document.body.appendChild(document.createElement('div'));
  const attApp = Vue.createApp(DetailAttachments, {
    entry: {
      id: 'e1',
      invoice_no: '1001',
      scheme_revision_id: 'rev1',
      material_roles: [
        { id: 'invoice', label: '发票', order: 0, required: true },
        { id: 'payment_screenshot', label: '付款截图', order: 1, required: true },
        { id: 'custom:contract', label: '合同', order: 2, required: false },
      ],
      attachments: [
        { id: 'att1', entry_id: 'e1', type: 'payment_screenshot', role_id: 'payment_screenshot', original_name: 'pay.png', stored_path: '', sha256: '', note: '', recognition_version: '', recognition_status: 'recognized', recognized_value: '50', recognition_message: '', added_at: '' },
        { id: 'att2', entry_id: 'e1', type: 'other', role_id: 'custom:old', role_definition_revision_id: 'rev0', original_name: 'old.pdf', stored_path: '', sha256: '', note: '', recognition_version: '', recognition_status: '', recognized_value: '', recognition_message: '', added_at: '' },
      ],
      diagnostics: [],
    },
    railway: false,
    reimbLocked: false,
    getModal: () => ({ mask: attHost, body: attHost, foot: attHost, close() {}, async requestClose() {} }),
    onReopen: async (opts) => { reopenCalls.push(opts); },
    onOnlineVerification: () => {},
  });
  attApp.mount(attHost);
  assert.ok(attHost.querySelector('#materialDrop'));
  assert.ok(attHost.querySelector('.att-group-loose'));
  assert.equal(attHost.querySelector('select'), null);

  const typeTrigger = attHost.querySelector('[data-att-type="att1"] .select-trigger');
  assert.equal(typeTrigger.querySelector('[data-select-value]').textContent.trim(), '付款截图');
  typeTrigger.click();
  await Vue.nextTick();
  document.getElementById('selectMenu').querySelector('[data-value="physical_image"]').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(updatedAtts, [['att1', { type: 'physical_image', payment_ai_job_id: undefined }]]);

  const roleTrigger = attHost.querySelector('[data-att-role="att2"] .select-trigger');
  assert.equal(roleTrigger.querySelector('[data-select-value]').textContent.trim(), '调整材料角色');
  roleTrigger.click();
  await Vue.nextTick();
  document.getElementById('selectMenu').querySelector(`[data-value="${encodeURIComponent('custom:contract')}"]`).click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(reclassifiedAtts, [['att2', 'custom:contract', null]]);

  attHost.querySelector('[data-del-att="att1"]').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(deletedAtts, ['att1']);
  assert.equal(reopenCalls.length, 3);
  assert.ok(toastMsgs.some(([msg]) => msg.includes('¥50.00')));
  attApp.unmount();
  attHost.remove();

  // 5. DetailPaymentAi：加载与采纳识别结果
  const adopted = [];
  globalThis.Api = {
    paymentAiResult: async () => ({
      items: [{ name: 'pay.png', amount: '88.50', status: 'recognized', message: '' }],
      compare_to: 'paid',
      recognized_total: '88.50',
      paid: '50.00',
      invoice_total: '88.50',
      mismatch: true,
      settled: true,
      enabled: true,
      available: true,
    }),
    applyPaymentAiTotal: async (id) => { adopted.push(id); return {}; },
  };
  const payHost = document.body.appendChild(document.createElement('div'));
  const payApp = Vue.createApp(DetailPaymentAi, {
    entryId: 'e1',
    readonly: false,
    onReopen: async () => {},
  });
  payApp.mount(payHost);
  await new Promise((r) => setTimeout(r, 0));
  await Vue.nextTick();
  assert.match(payHost.querySelector('.pay-ai-compare').textContent, /不一致/);
  payHost.querySelector('#dePayAiAdopt').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(adopted, ['e1']);
  payApp.unmount();
  payHost.remove();
})().catch((err) => { console.error(err); process.exitCode = 1; });
""")


def test_detail_modal_flushes_pending_saves_and_navigates_with_arrow_keys():
    run_selection(r"""
(async () => {
  const events = [];
  let hubBeforeAction = null;
  let commitDeferred;
  const makeDetailEntry = (id) => ({
    id,
    profile_id: 'p1',
    title: '',
    invoice_no: id,
    invoice_date: '2026-10-01',
    seller: '供应商 ' + id,
    seller_tax_id: '',
    total: '10.00',
    buyer_name: '单位',
    buyer_tax_id: '',
    category: '',
    tags: [],
    status: 'draft',
    check_status: 'pass',
    check_message: '',
    check_lines: [],
    check_open: [],
    source: 'pdf',
    scheme_id: null,
    scheme_revision_id: null,
    title_profile_id: '',
    created_at: '',
    updated_at: '',
    invoice_type: 'general',
    railway: {},
    fields: {
      paid_amount: { origin: '', current: '', modified: false, value_source: '' },
      actual_item_name: { origin: '', current: '物资', modified: false, value_source: '' },
      notes: { origin: '', current: '', modified: false, value_source: '' },
    },
    inspection: null,
    batches: [],
    adapter_sources: [],
    has_invoice: true,
    has_payment: false,
    has_physical: false,
    has_inspection: false,
    completeness: { ready: true, status: 'complete', missing: [] },
    diagnostics: [],
    paid_required: false,
    modified_fields: [],
    hub: null,
    items: [],
    attachments: [],
    history: [],
    batch_id: null,
    batch_name: '',
  });

  profileState.profiles = [{ id: 'p1', name: '甲', reviewer: '乙', is_default: true, created_at: '' }];
  profileState.currentProfileId = 'p1';
  entryState.entries = [makeDetailEntry('entry-0'), makeDetailEntry('entry-1')];
  entryCards = () => [];
  syncEntryAfterChange = async () => {};
  toast = () => {};
  globalThis.HubUI = {
    detailBanner: (_entry, _onChanged, opts) => { hubBeforeAction = opts.beforeAction; return null; },
    detailHeaderAction: () => null,
  };
  globalThis.AdapterUI = { settings: () => ({}) };
  globalThis.Api = {
    getEntry: async (id) => { events.push(['getEntry', id]); return makeDetailEntry(id); },
    correctLocked: async () => new Promise((resolve) => { commitDeferred = () => { events.push(['committed']); resolve({}); }; }),
  };

  await openEntryDetail('entry-0');
  const mask = document.querySelector('#modalRoot .modal-mask');
  assert.ok(mask);
  mask.querySelector('.locked-val').click();
  await Vue.nextTick();
  const lockedInput = mask.querySelector('.locked-input');
  lockedInput.value = 'NEW-NO';
  lockedInput.dispatchEvent(new Event('input', { bubbles: true }));
  lockedInput.focus();

  let flushed = false;
  const flushPromise = hubBeforeAction().then((ok) => { flushed = ok; return ok; });
  await Promise.resolve();
  assert.equal(flushed, false);
  commitDeferred();
  const ok = await flushPromise;
  assert.equal(ok, true);
  assert.equal(flushed, true);
  assert.ok(events.some(([kind]) => kind === 'committed'));

  // 点击下一条导航按钮切换到下一条（此前锁定字段保存已通过 reopen 替换弹窗）
  const nextBtn = document.querySelector('#modalRoot .modal-mask [data-detail-nav="next"]');
  assert.ok(nextBtn && !nextBtn.disabled);
  nextBtn.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(entryState.activeDetailEntryId, 'entry-1');
  entryState.activeDetailModal?.close();
})().catch((err) => { console.error(err); process.exitCode = 1; });
""")


def test_new_entry_modal_native_claimant_options_tiles_and_preview():
    run_selection(r"""
(async () => {
  const NewEntryModal = loadComponent('workspace/create/NewEntryModal');
  profileState.profiles = [
    { id: 'p1', name: '甲', reviewer: '审甲', is_default: true, created_at: '' },
    { id: 'p2', name: '乙', reviewer: '审乙', is_default: false, created_at: '' },
  ];
  profileState.currentProfileId = 'p1';

  const pickQueue = [['/tmp/invoice.pdf'], ['/tmp/pay1.png', '/tmp/pay2.png']];
  const parseCalls = [];
  toast = () => {};
  taskProgress = () => ({ update() {}, fraction() {}, cancelable() {}, close() {} });
  globalThis.Api = {
    pickFiles: async () => ({ paths: pickQueue.shift() || [] }),
    parseFiles: async (xml, pdf, scheme) => {
      parseCalls.push([xml, pdf, scheme]);
      return {
        parsed: {
          invoice_no: '8888',
          invoice_date: '2026-10-05',
          seller: '五金店',
          buyer_name: '北京理工大学',
          total: '256.00',
          items: [{ name: '螺丝' }],
        },
        check: { status: 'warning', message: '[抬头税号]需核对税号' },
      };
    },
  };
  globalThis.openQuickProfileCreate = async (onCreated) => {
    const created = { id: 'p3', name: '丙', reviewer: '审丙', is_default: false, created_at: '' };
    profileState.profiles = [...profileState.profiles, created];
    await onCreated(created);
  };

  const schemeA = {
    id: 's1',
    name: '方案 A',
    package_id: 'pkg-a',
    package_version: '1.0.0',
    revision_id: 'r1',
    definition: {
      manifest: { name: '方案 A' },
      scheme: { titles: [], settings: {} },
      effective_settings: {},
      declared_materials: ['invoice', 'payment_screenshot', 'inspection_pdf'],
      materials: [
        { id: 'invoice', label: '发票', order: 0 },
        { id: 'payment_screenshot', label: '付款截图', order: 1, min_count: 1 },
        { id: 'inspection_pdf', label: '查验单', order: 2 },
      ],
      outputs: [],
      rules: [],
      fields: [],
    },
  };
  const schemeB = {
    id: 's2',
    name: '方案 B',
    package_id: 'pkg-b',
    package_version: '1.0.0',
    revision_id: 'r2',
    definition: {
      manifest: { name: '方案 B' },
      scheme: { titles: [], settings: {} },
      effective_settings: {},
      declared_materials: ['invoice'],
      materials: [{ id: 'invoice', label: '发票', order: 0 }],
      outputs: [],
      rules: [],
      fields: [],
    },
  };

  const host = document.body.appendChild(document.createElement('div'));
  let modalVm = null;
  const app = Vue.createApp({
    render() {
      return Vue.h(NewEntryModal, {
        ref: (el) => { modalVm = el; },
        schemes: [schemeA, schemeB],
        fallbackDefinition: null,
        initialSchemeId: 's1',
        initialTitle: '',
        titleChoices: [{ value: '北京理工大学', label: '北理工' }],
        initialProfileId: 'p1',
      });
    },
  });
  app.mount(host);

  assert.equal(host.querySelector('select'), null);
  const claimantTrigger = host.querySelector('[data-claimant-select] .select-trigger');
  assert.ok(claimantTrigger);
  claimantTrigger.click();
  await Vue.nextTick();
  let menu = document.getElementById('selectMenu');
  assert.deepEqual(
    [...menu.querySelectorAll('.select-menu-option .select-menu-label')].map((o) => o.textContent.trim()),
    ['甲 · 审甲', '乙 · 审乙'],
  );
  assert.equal(claimantTrigger.querySelector('[data-select-value]').textContent.trim(), '甲 · 审甲');
  claimantTrigger.click();
  await Vue.nextTick();

  // 新建报账人后刷新下拉选项并自动选中
  host.querySelector('.profile-create-btn').click();
  await new Promise((r) => setTimeout(r, 0));
  await Vue.nextTick();
  claimantTrigger.click();
  await Vue.nextTick();
  menu = document.getElementById('selectMenu');
  assert.deepEqual(
    [...menu.querySelectorAll('.select-menu-option')].map((o) => decodeURIComponent(o.dataset.value)),
    ['p1', 'p2', 'p3'],
  );
  claimantTrigger.click();
  await Vue.nextTick();
  assert.equal(modalVm.getValues().profileId, 'p3');

  // 选发票 PDF 并触发预览与抬头自动匹配
  host.querySelector('[data-pick="pdf"]').click();
  await new Promise((r) => setTimeout(r, 0));
  await Vue.nextTick();
  assert.equal(parseCalls.length, 1);
  assert.deepEqual(parseCalls[0], [null, '/tmp/invoice.pdf', 's1']);
  assert.equal(modalVm.getValues().title, '北京理工大学');
  assert.equal(host.querySelector('#neTitle [data-select-value]').textContent.trim(), '北理工');
  assert.match(host.querySelector('#nePreview').textContent, /8888/);
  assert.match(host.querySelector('#nePreview').textContent, /需核对税号/);

  // 选付款截图后切换至不含付款截图的方案 B：清空已选隐藏材料
  host.querySelector('[data-pick="payment"]').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(modalVm.getValues().picks.payments.length, 2);

  const schemeTrigger = host.querySelector('[data-import-scheme] .select-trigger');
  schemeTrigger.click();
  await Vue.nextTick();
  document.getElementById('selectMenu').querySelector('[data-value="s2"]').click();
  await new Promise((r) => setTimeout(r, 0));
  await Vue.nextTick();
  assert.deepEqual(modalVm.getValues().picks.payments, []);
  assert.equal(host.querySelectorAll('[data-material-tile]').length, 0);

  app.unmount();
  host.remove();
})().catch((err) => { console.error(err); process.exitCode = 1; });
""")


def test_settings_dialog_switches_ocr_keys_and_about_links():
    run_selection(r"""
(async () => {
  const SettingsDialog = loadComponent('settings/SettingsDialog');
  profileState.profiles = [{ id: 'p1', name: '张三', reviewer: '李四', is_default: true, created_at: '' }];
  updateState.updateStatus = { updates: [{ component: 'core', available: true }] };
  refreshOcrStatus = () => {};
  renderEntries = () => {};
  refreshEntries = () => {};
  toast = () => {};
  globalThis.confirmDialog = async () => true;

  let failToggle = false;
  const externalUrls = [];
  const savedPaymentAi = [];
  globalThis.Api = {
    setAppPreference: async (k, v) => {
      if (failToggle) { failToggle = false; throw new Error('保存失败'); }
      return { key: k, value: v };
    },
    savePaymentAiSettings: async (vals) => {
      savedPaymentAi.push(vals);
      return {
        ...vals,
        default_prompt: '',
        key_configured: false,
        enabled: false,
        available: false,
      };
    },
    saveOcrCredentials: async () => ({ configured: true, access_key_id_masked: 'LTAI***' }),
    clearOcrCredentials: async () => ({ configured: false }),
    ocrComponentStatus: async () => (
      externalUrls.length === -1 ? null : ocrNextStatus
    ),
    pickFolder: async () => ({ path: '/tmp/watch' }),
    setInvoiceVerificationPreferences: async (opts) => ({ watch_directory: opts.watch_directory || '' }),
    openExternalUrl: async (url) => { externalUrls.push(url); return { opened: url }; },
  };
  let ocrNextStatus = { available: true, credentials_configured: true, access_key_id_masked: 'LTAI***', total_calls: 5 };

  const state = Vue.reactive({
    appInfo: { name: 'Tidoc', version: '1.0.0', repository: 'https://example.com/repo' },
    paths: { root: '/tmp/data', exports: '/tmp/exports', is_default: true },
    printStatus: { available: true },
    ocrStatus: { available: true, credentials_configured: false, total_calls: 0 },
    paymentAi: { provider: 'deepseek', base_url: '', model: '', concurrency: 2, input_price: 0, output_price: 0, requirements: '', prompt: '', default_prompt: '', key_configured: false, enabled: false },
    usesPayee: false,
    hubSummary: '未连接',
    hubConnected: false,
    multiMode: false,
    titleOptions: ['北京理工大学'],
    defaultTitle: '',
    defaultDensity: 'comfortable',
    showCreatedAtMode: false,
    verificationWatchDir: '',
    verificationTrash: false,
    verificationAutoSupported: true,
    verificationAuto: false,
    verificationCaptchaCalls: 0,
    verificationCaptchaCost: 0,
    autoUpdateMode: false,
    betaChannel: false,
    schemeName: '默认方案',
    maintenance: { files: 0, size: 0, exports_size: 0, old_backups: 0, old_backups_size: 0 },
    maintenanceError: false,
  });

  const host = document.body.appendChild(document.createElement('div'));
  const app = Vue.createApp(SettingsDialog, {
    state,
    onCloseAndReopen: () => {},
    onOpenProfiles: () => {},
    onOpenUpdates: () => {},
    onOpenGuide: () => {},
    onOpenShortcuts: () => {},
  });
  app.mount(host);

  assert.equal(host.querySelector('select'), null);
  assert.match(host.querySelector('#setComponentsUpdate').textContent, /有可用更新/);
  profileState.scheme = {package_id: 'org.tidoc.generic'};
  await Vue.nextTick();
  assert.equal(host.querySelector('#setHubManage'), null);
  assert.ok(host.querySelector('#setDevOptions #setCustomHub'));
  state.hubConnected = true;
  await Vue.nextTick();
  assert.ok(host.querySelector('#setHubManage'));
  assert.equal(host.querySelector('#setCustomHub'), null);
  state.hubConnected = false;
  profileState.scheme = {package_id: 'org.bitfsae.reimbursement'};
  await Vue.nextTick();
  assert.ok(host.querySelector('#setHubManage'));

  // 偏好和 AI 服务商 SelectField 下拉切换
  const chooseById = async (id, value) => {
    const trigger = host.querySelector('#' + id);
    assert.ok(trigger && trigger.classList.contains('select-trigger'));
    trigger.click();
    await Vue.nextTick();
    document.getElementById('selectMenu').querySelector(`[data-value="${encodeURIComponent(value)}"]`).click();
    await Vue.nextTick();
    await new Promise((r) => setTimeout(r, 0));
  };
  await chooseById('setDefaultTitle', '北京理工大学');
  assert.equal(state.defaultTitle, '北京理工大学');
  assert.equal(filterState.activeTitle, '北京理工大学');
  await chooseById('setDefaultDensity', 'compact');
  assert.equal(state.defaultDensity, 'compact');
  assert.equal(preferenceState.density, 'compact');
  let appearance;
  observeDialogs(dialog => { if (dialog.key === 'appearance') appearance = dialog; });
  host.querySelector('#setAppearance').click();
  await Vue.nextTick();
  const chooseAppearance = async selector => {
    appearance.body.querySelector(selector).click();
    await new Promise(r => setTimeout(r, 0));
    await Vue.nextTick();
  };
  assert.equal(appearance.body.querySelectorAll('[data-preset]').length, 6);
  assert.equal(appearance.body.querySelectorAll('.palette-orb').length, 12);
  await chooseAppearance('[data-mode="dark"]');
  assert.equal(preferenceState.themeMode, 'dark');
  for (const id of ['grove', 'ocean', 'amber', 'iris', 'graphite', 'paper']) {
    await chooseAppearance('[data-preset="' + id + '"]');
    assert.equal(document.documentElement.dataset.palette, id);
    assert.equal(document.documentElement.dataset.theme, 'dark');
    assert.equal(appearance.body.querySelector('[data-preset][aria-pressed="true"]').dataset.preset, id);
  }
  failToggle = true;
  await chooseAppearance('[data-preset="iris"]');
  assert.equal(paletteValue(), 'paper');
  await chooseAppearance('[data-preset="iris"]');
  await chooseAppearance('[data-mode="system"]');
  assert.equal(paletteValue(), 'iris');
  assert.match(host.querySelector('#setAppearance').parentNode.textContent, /鸢尾 · 跟随系统/);
  const orb = (id, tone) => '[data-preset="' + id + '"] + .palette-pair [data-theme="' + tone + '"]';
  await chooseAppearance(orb('ocean', 'dark'));
  assert.equal(paletteValue(), 'iris:ocean');
  assert.equal(preferenceState.themeMode, 'system');
  assert.equal(appearance.body.querySelectorAll('.palette-choice[aria-pressed="true"]').length, 2);
  await chooseAppearance('[data-mode="dark"]');
  assert.equal(document.documentElement.dataset.palette, 'ocean');
  failToggle = true;
  await chooseAppearance(orb('amber', 'light'));
  assert.equal(paletteValue(), 'iris:ocean');
  await chooseAppearance(orb('grove', 'light'));
  assert.equal(document.documentElement.dataset.palette, 'ocean');
  await chooseAppearance('[data-mode="light"]');
  assert.equal(document.documentElement.dataset.palette, 'grove');
  await chooseAppearance('[data-preset="paper"]');
  assert.equal(paletteValue(), 'paper');
  appearance.close();
  await chooseById('paymentAiProvider', 'qwen');
  assert.equal(savedPaymentAi.at(-1).provider, 'qwen');

  // 开关成功与失败回滚
  const multiSwitch = host.querySelector('#setMultiClaimant');
  multiSwitch.checked = true;
  multiSwitch.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(state.multiMode, true);
  assert.equal(profileState.multiClaimantMode, true);

  failToggle = true;
  multiSwitch.checked = false;
  multiSwitch.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(multiSwitch.checked, true);
  assert.equal(state.multiMode, true);

  // 保存与清除 OCR 密钥同步状态
  const keyId = host.querySelector('#setOcrKeyId');
  const keySecret = host.querySelector('#setOcrKeySecret');
  keyId.value = 'LTAI123';
  keyId.dispatchEvent(new Event('input', { bubbles: true }));
  keySecret.value = 'SECRET';
  keySecret.dispatchEvent(new Event('input', { bubbles: true }));
  host.querySelector('#setOcrSaveKey').click();
  await new Promise((r) => setTimeout(r, 0));
  await Vue.nextTick();
  assert.match(host.querySelector('#setOcrKeyHint').textContent, /LTAI\*\*\*/);

  ocrNextStatus = { available: true, credentials_configured: false, total_calls: 5 };
  host.querySelector('#setOcrClearKey').click();
  await new Promise((r) => setTimeout(r, 0));
  await Vue.nextTick();
  assert.match(host.querySelector('#setOcrKeyHint').textContent, /未配置/);

  // 查验监测目录选择与清除
  host.querySelector('#setVerificationWatchPick').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(state.verificationWatchDir, '/tmp/watch');
  host.querySelector('#setVerificationWatchClear').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(state.verificationWatchDir, '');

  // 关于链接均渲染 SVG 图标并打开对应外链
  for (const id of ['setRepo', 'setDocsSite', 'setBilibili', 'setDocGuide']) {
    const btn = host.querySelector('#' + id);
    assert.ok(btn && btn.querySelector('svg'));
    btn.click();
  }
  assert.equal(externalUrls.length, 4);
  assert.equal(externalUrls[0], 'https://example.com/repo');

  app.unmount();
  host.remove();
})().catch((err) => { console.error(err); process.exitCode = 1; });
""")
