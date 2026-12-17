"""Railway operator decisions in the real frontend, using fictional data."""
from tests.test_selection_performance import run_selection


SETUP = r"""
const sale = {id:'sale', invoice_type:'railway', total:'492.50', invoice_date:'2026-11-27',
  invoice_no:'26999000000000000001', profile_id:'owner', railway:{passenger_name:'示例旅客',
  departure_station:'合肥南', arrival_station:'北京南', travel_date:'2026-11-23',
  departure_time:'11:41', train_number:'G56', business_type:'sale', seat_class:'二等座'}};
const refund = {...sale, id:'fee', total:'49.00', railway:{...sale.railway, business_type:'refund'}};

function mountUiComponent(name) {
  globalThis.HubUI = {
    ...globalThis.HubUI,
    isConnected: () => false,
    renderBatchBar() {},
    batchReviewAvailable: () => false,
  };
  const host = document.body.appendChild(document.createElement('div'));
  const app = Vue.createApp(loadComponent(name));
  app.mount(host);
  return {
    host,
    unmount() {
      app.unmount();
      host.remove();
    },
  };
}

function mountFilterToolbar() {
  return mountUiComponent('workspace/FilterToolbar');
}

function mountApp() {
  return mountUiComponent('App');
}

async function openSelectOptions(id) {
  const trigger = document.getElementById(id);
  assert.ok(trigger, 'missing select trigger: ' + id);
  trigger.click();
  await Vue.nextTick();
  const menu = document.getElementById('selectMenu');
  assert.ok(menu && !menu.hidden, 'select menu did not open: ' + id);
  const values = [...menu.querySelectorAll('[role="option"]')].map((el) =>
    decodeURIComponent(el.dataset.value || ''),
  );
  trigger.click();
  await Vue.nextTick();
  return values;
}

async function chooseSelect(id, val) {
  const trigger = document.getElementById(id);
  assert.ok(trigger, 'missing select trigger: ' + id);
  trigger.click();
  await Vue.nextTick();
  const menu = document.getElementById('selectMenu');
  assert.ok(menu && !menu.hidden, 'select menu did not open: ' + id);
  const option = [...menu.querySelectorAll('[role="option"]')].find(
    (el) => decodeURIComponent(el.dataset.value || '') === val,
  );
  assert.ok(option, `missing option ${val} for ${id}`);
  option.click();
  await Vue.nextTick();
}
"""


def test_filters_keep_billing_travel_and_claimant_separate_and_clear_railway_only():
    run_selection(SETUP + r"""
(async () => {
  syncFilterControlStates = () => {};
  refreshEntries = async () => {};
  const toolbar = mountFilterToolbar();
  batchState.batchFilter = 'current-batch';
  filterState.profileFilter = 'owner';
  filterState.dateFrom = '2026-11-27';
  filterState.hasRailway = true;
  filterState.hasGeneral = true;
  filterState.railwayOptions = {
    has_railway: true,
    has_general: true,
    passenger_names: ['示例旅客'],
    departure_stations: ['合肥南'],
    arrival_stations: ['北京南'],
  };
  RailwayUI.syncView([sale]);
  await Vue.nextTick();

  await chooseSelect('filterInvoiceType', 'railway');
  await chooseSelect('filterPassenger', '示例旅客');
  await chooseSelect('filterDeparture', '合肥南');
  const travelTo = document.getElementById('filterTravelTo');
  travelTo.value = '2026-11-23';
  travelTo.dispatchEvent(new Event('change', { bubbles: true }));
  await Vue.nextTick();

  let f = currentFilters();
  assert.equal(f.batch_id, 'current-batch'); assert.equal(f.profile_id, 'owner');
  assert.equal(f.date_from, '2026-11-27'); assert.equal(f.travel_date_to, '2026-11-23');
  assert.equal(f.passenger_name, '示例旅客'); assert.equal(f.departure_station, '合肥南');

  RailwayUI.clearConditions();
  await Vue.nextTick();
  f = currentFilters();
  assert.equal(f.invoice_type, 'railway'); assert.equal(f.profile_id, 'owner');
  assert.equal(f.date_from, '2026-11-27'); assert.equal(f.passenger_name, undefined);
  assert.equal(f.travel_date_to, undefined); assert.equal(f.batch_id, 'current-batch');
  assert.equal(document.getElementById('filterPassenger').textContent.trim(), '全部');
  assert.equal(document.getElementById('filterTravelTo').value, '');
  assert.equal(document.getElementById('filterInvoiceType').textContent.trim(), '铁路客票');
  toolbar.unmount();
})().catch(error => {console.error(error); process.exitCode = 1;});
""", railway=True)


def test_passenger_groups_do_not_mix_claimant_missing_or_ordinary_and_fees_are_positive():
    run_selection(SETUP + r"""
filterState.groupBy = 'passenger';
const missing = {...sale, railway:{...sale.railway, passenger_name:''}};
const ordinary = {id:'ordinary', profile_id:'owner', total:'10.00'};
assert.equal(entryGroupKey(sale), entryGroupKey(refund));
assert.notEqual(entryGroupKey(sale), entryGroupKey(missing));
assert.notEqual(entryGroupKey(missing), entryGroupKey(ordinary));
assert.equal(entryGroupKey({...sale, profile_id:'someone-else'}), entryGroupKey(sale));
// 首尾空白与筛选、下拉选项一样忽略，同名乘车人只成一组。
assert.equal(entryGroupKey({...sale, railway:{...sale.railway, passenger_name:' 示例旅客 '}}), entryGroupKey(sale));
assert.equal(RailwayUI.feeTotal([sale, refund, ordinary]), 49);
globalThis.AdapterUI = { cardActions: () => '', settings: () => ({}), bindCardActions() {} };
entryState.entries = [sale, refund];
updateListSummary = updateOcrSuggestBar = () => {};
renderEntries();
const meta = document.querySelector('#entryList').querySelector('.group-meta');
assert.ok(meta.textContent.includes('¥541.50'));
assert.ok(meta.textContent.includes('含 1 笔退票费'));
const RailwayCardMain = loadComponent('railway/RailwayCardMain');
const RailwayDetailSummary = loadComponent('railway/RailwayDetailSummary');
function renderTicket(component, entry) {
  const host = document.createElement('div');
  Vue.render(Vue.h(component, { entry }), host);
  const html = host.innerHTML;
  Vue.render(null, host);
  return html;
}
const html = renderTicket(RailwayCardMain, sale);
assert.ok(html.includes('合肥南 → 北京南'));
assert.ok(html.includes('示例旅客') && html.includes('2026-11-23') && html.includes('11:41'));
assert.ok(html.includes('G56') && html.includes('二等座'));
assert.ok(!html.includes('开票') && !html.includes('2026-11-27'));
// 乘车票本身不再重复标「铁路」，只有退票费和类型待核对需要标记。
assert.ok(!html.includes('railway-kind'));
assert.ok(renderTicket(RailwayCardMain, refund).includes('铁路·退票费'));
// 「乘车人」只作为提示，不出现在可见文字里。
assert.equal(html.split('乘车人').length - 1, 1);
assert.ok(html.includes('data-tooltip="乘车人：示例旅客"'));
assert.ok(html.includes('data-tooltip="乘车时间"'));
assert.ok(renderTicket(RailwayDetailSummary, refund).includes('不代表原票价或退款金额'));
assert.ok(renderTicket(RailwayDetailSummary, sale).includes('乘车人') && renderTicket(RailwayDetailSummary, sale).includes('乘车时间'));
const unsafe = {...sale, railway:{...sale.railway, passenger_name:'<img src=x onerror=bad()>'}};
const passengerCard = document.createElement('div');
passengerCard.innerHTML = renderTicket(RailwayCardMain, unsafe);
assert.equal(passengerCard.querySelector('img, [onerror]'), null);
assert.equal(passengerCard.querySelector('.railway-passenger b').textContent, unsafe.railway.passenger_name);
""", railway=True)


def test_corridor_groups_keep_each_travel_direction_separate():
    run_selection(SETUP + r"""
const ticket = (from, to) => ({...sale, railway:{...sale.railway, departure_station:from, arrival_station:to}});
const key = (from, to) => RailwayUI.corridorKey(ticket(from, to));
const label = (from, to) => RailwayUI.corridorLabel(key(from, to));

// 同城不同站归入同一方向，反向行程各自成组，不合并成一条往返。
assert.equal(key('合肥南', '北京南'), key('合肥', '北京丰台'));
assert.notEqual(key('合肥南', '北京南'), key('北京丰台', '合肥'));
assert.notEqual(key('合肥', '六安'), key('合肥南', '北京南'));
assert.notEqual(key('北京南', '北京丰台'), key('合肥南', '北京南'));

// 已知同城站归并，未知站名不按方位字或直辖市前缀猜测。
assert.equal(RailwayUI.stationCity('北京丰台'), '北京');
assert.equal(RailwayUI.stationCity('北京南站'), '北京');
assert.equal(RailwayUI.stationCity('上海虹桥'), '上海');
assert.equal(RailwayUI.stationCity('重庆北'), '重庆');
assert.equal(RailwayUI.stationCity('合肥南'), '合肥');
assert.equal(RailwayUI.stationCity('济南西'), '济南');
assert.equal(RailwayUI.stationCity('哈尔滨西'), '哈尔滨');
assert.equal(RailwayUI.stationCity('济南'), '济南');
assert.equal(RailwayUI.stationCity('淮南'), '淮南');
assert.equal(RailwayUI.stationCity('海南'), '海南');
assert.equal(RailwayUI.stationCity('未知城南'), '未知城南');
assert.equal(RailwayUI.stationCity('北京示例站'), '北京示例');
assert.equal(RailwayUI.stationCity(''), '');
assert.equal(RailwayUI.stationCity('  合肥南  '), '合肥');

assert.equal(RailwayUI.corridorKey({id:'ordinary', invoice_type:'general'}), 'railway:nonrailway');
assert.equal(RailwayUI.corridorLabel('railway:nonrailway'), '非铁路发票');
assert.equal(key('合肥南', ''), 'railway:nocity');
assert.equal(RailwayUI.corridorLabel(key('合肥南', '')), '行程未识别');

assert.equal(label('北京南', '北京丰台'), '北京 → 北京');
assert.equal(label('合肥南', '北京南'), '合肥 → 北京');
assert.equal(label('北京南', '合肥南'), '北京 → 合肥');

// 分组键走同一套规则，普通发票单独一组。
filterState.groupBy = 'corridor';
assert.equal(entryGroupKey(ticket('合肥', '北京丰台')), entryGroupKey(ticket('合肥南', '北京南')));
assert.equal(entryGroupKey({id:'ordinary', invoice_type:'general'}), 'railway:nonrailway');
filterState.groupBy = 'none';

// 站名里的标记不能原样进入组标题 HTML。
const unsafeLabel = RailwayUI.corridorLabel(RailwayUI.corridorKey(ticket('<img src=x onerror=bad()>', '北京南')));
assert.ok(unsafeLabel.includes('<img'));
assert.ok(!esc(unsafeLabel).includes('<') && esc(unsafeLabel).includes('&lt;img'));
""", railway=True)


def test_options_response_respects_current_scope_and_stale_results():
    run_selection(SETUP + r"""
(async () => {
  batchState.batchFilter = 'selected-batch';
  const pending = []; let requested;
  globalThis.Api = {railwayFilterOptions: filters => {requested = filters; return new Promise(resolve => pending.push(resolve));}};
  const first = RailwayUI.refreshOptions(() => false);
  pending.shift()({has_railway:true, passenger_names:['stale']}); await first;
  assert.equal(filterState.railwayOptions, null);
  const second = RailwayUI.refreshOptions(() => true);
  pending.shift()({has_railway:true, has_general:true, passenger_names:['示例旅客'], departure_stations:['合肥南'], arrival_stations:['北京南']});
  await second;
  assert.deepEqual(requested, {batch_id:'selected-batch'});
  assert.equal(filterState.hasRailway, true);
  assert.equal(filterState.hasGeneral, true);
  assert.deepEqual(filterState.railwayOptions.passenger_names, ['示例旅客']);
})().catch(error => {console.error(error); process.exitCode = 1;});
""", railway=True)


def test_type_chip_and_passenger_group_visibility_follow_scope_and_view():
    run_selection(SETUP + r"""
(async () => {
  syncFilterControlStates = () => {};
  refreshEntries = async () => {};
  const app = mountApp();

  const invoiceTypeChip = () => document.getElementById('invoiceTypeChip');
  const ordinary = { id: 'ord', invoice_type: 'general' };
  const refreshWith = async (opts, entries) => {
    globalThis.Api = { railwayFilterOptions: async () => opts };
    await RailwayUI.refreshOptions(() => true);
    if (entries) RailwayUI.syncView(entries);
    await Vue.nextTick();
  };

  // Mixed batch + mixed view: both type chip and passenger grouping option are visible.
  await refreshWith({ has_railway: true, has_general: true, passenger_names: ['示例旅客'] }, [sale, ordinary]);
  assert.equal(invoiceTypeChip().classList.contains('hidden'), false);
  const mixedGroups = await openSelectOptions('entryGroupSelect');
  assert.equal(mixedGroups.includes('passenger'), true);
  assert.equal(mixedGroups.includes('corridor'), true);
  assert.match(document.getElementById('filterKeyword').getAttribute('placeholder'), /车站、车次/);

  // Opening advanced panel shows railway filters when eligible.
  document.getElementById('advancedToggle').click();
  await Vue.nextTick();
  assert.equal(document.getElementById('railwayFilters').classList.contains('hidden'), false);
  assert.equal(document.getElementById('railwayExtraFilters').classList.contains('hidden'), false);

  // Switch into an ordinary-only batch: clears/hides passenger option, railway filters, and type chip.
  filterState.groupBy = 'passenger';
  await chooseSelect('filterInvoiceType', 'railway');
  await refreshWith({ has_railway: false, has_general: true, passenger_names: [] }, [ordinary]);
  assert.equal(filterState.hasRailway, false);
  assert.equal(filterState.groupBy, 'none');
  assert.equal(document.getElementById('filterInvoiceType').textContent.trim(), '全部');
  assert.equal(invoiceTypeChip().classList.contains('hidden'), true);
  const ordinaryGroups = await openSelectOptions('entryGroupSelect');
  assert.equal(ordinaryGroups.includes('passenger'), false);
  assert.equal(ordinaryGroups.includes('corridor'), false);
  assert.equal((await openSelectOptions('sortSelect')).includes('travel_date'), false);
  assert.equal(document.getElementById('railwayFilters').classList.contains('hidden'), true);
  assert.doesNotMatch(document.getElementById('filterKeyword').getAttribute('placeholder'), /车站、车次/);

  // Railway-only batch: passenger group is visible, but top type chip stays hidden.
  await refreshWith({ has_railway: true, has_general: false, passenger_names: ['示例旅客'] }, [sale]);
  assert.equal(invoiceTypeChip().classList.contains('hidden'), true);
  const railOnlyGroups = await openSelectOptions('entryGroupSelect');
  assert.equal(railOnlyGroups.includes('passenger'), true);
  assert.equal(railOnlyGroups.includes('corridor'), true);

  // Mixed batch narrowed to ordinary-only current view: hides passenger option & unchosen type chip.
  filterState.groupBy = 'corridor';
  await refreshWith({ has_railway: true, has_general: true, passenger_names: ['示例旅客'] }, [ordinary]);
  assert.equal(filterState.groupBy, 'none');
  assert.equal(invoiceTypeChip().classList.contains('hidden'), true);
  const narrowedGroups = await openSelectOptions('entryGroupSelect');
  assert.equal(narrowedGroups.includes('passenger'), false);
  assert.equal(narrowedGroups.includes('corridor'), false);

  // Explicit filter selection keeps type chip visible so user can reset to 全部.
  await chooseSelect('filterInvoiceType', 'general');
  RailwayUI.syncView([ordinary]);
  await Vue.nextTick();
  assert.equal(invoiceTypeChip().classList.contains('hidden'), false);
  const explicitGroups = await openSelectOptions('entryGroupSelect');
  assert.equal(explicitGroups.includes('passenger'), false);
  assert.equal(explicitGroups.includes('corridor'), false);

  // Archive navigation must clear the query as well as the visible control.
  filterState.keyword = '示例';
  const destinations = [];
  focusBatch = id => destinations.push(id);
  jumpToArchivedMatches('clear');
  assert.deepEqual(destinations, [ARCHIVED_BATCH_ID]);
  assert.equal(filterState.keyword, '示例');
  assert.equal(RailwayUI.active(), false);
  await Vue.nextTick();
  assert.equal(document.getElementById('filterInvoiceType').textContent.trim(), '全部');

  await chooseSelect('filterInvoiceType', 'general');
  assert.equal(RailwayUI.active(), true);
  globalThis.renderBatchFolders = () => {};
  document.getElementById('clearFilters').click();
  await Vue.nextTick();
  assert.equal(document.getElementById('filterInvoiceType').textContent.trim(), '全部');
  app.unmount();
})().catch(error => {console.error(error); process.exitCode = 1;});
""", railway=True)


def test_bitfsae_railway_card_hides_optional_paid_payment_and_inspection_pills():
    run_selection(SETUP + r"""
// 两个报账人时代填模式开启，普通发票卡片会带报账人徽标；铁路卡片不应重复。
profileState.profileById = {
  owner: { id: 'owner', name: '张三', reviewer: '王老师' },
  other: { id: 'other', name: '李四', reviewer: '王老师' },
};
profileState.profiles = [
  { id: 'owner', name: '张三', reviewer: '王老师' },
  { id: 'other', name: '李四', reviewer: '王老师' },
];
batchState.batches = [];
batchState.currentBatch = null;
globalThis.Api = {};
globalThis.AdapterUI = { cardActions: () => '', settings: () => ({}), bindCardActions: () => {} };
globalThis.HubUI = { cardBadge: () => null };
const roles = (reqPay) => [
  { id: 'invoice', label: '发票', quick_action: true, presentation: 'visible', min_count: 1, required: true },
  { id: 'payment_screenshot', label: '付款截图', quick_action: true, presentation: 'visible', min_count: 0, required: reqPay },
  { id: 'inspection_pdf', label: '查验单', quick_action: true, presentation: 'visible', min_count: 0, required: false },
];
const railEntry = {
  ...sale,
  has_invoice: true, has_payment: false, has_inspection: false, has_physical: false,
  paid_required: false, verification_visible: true,
  material_roles: roles(false),
  attachment_types: { invoice_pdf: 1 },
  fields: { paid_amount: { current: '492.50', origin: '492.50' } },
  batches: [], tags: [],
};
const railCard = renderTestCard(railEntry);
const railCardHtml = railCard.innerHTML;
assert.ok(railCardHtml.includes('data-card-action="invoice"'));
assert.ok(!railCardHtml.includes('data-card-action="paid"'));
assert.ok(!railCardHtml.includes('data-card-action="pay"'));
assert.ok(!railCardHtml.includes('data-card-action="inspect"'));
// 铁路卡片不再渲染报账人徽标，报账人只出现在详情里。
assert.ok(!railCardHtml.includes('data-card-owner'));
assert.ok(!railCardHtml.includes('张三'));
// 详情按钮始终和材料按钮同排，窄卡片用短文案。
assert.ok(railCardHtml.includes('class="entry-inline-actions with-detail"'));
assert.ok(railCardHtml.includes('class="detail-label-full">打开详情</span><span class="detail-label-short">详情</span>'));

const genEntry = {
  id: 'gen-1', invoice_type: 'general', seller: '商店', invoice_no: '26999', invoice_date: '2026-11-27',
  total: '88.00', profile_id: 'owner',
  has_invoice: true, has_payment: false, has_inspection: false, has_physical: false,
  paid_required: true, verification_visible: true,
  material_roles: roles(true),
  attachment_types: { invoice_pdf: 1 },
  fields: { paid_amount: { current: '88.00', origin: '88.00' } },
  batches: [], tags: [],
};
const genActions = renderTestCard(genEntry).innerHTML;
assert.ok(genActions.includes('data-card-action="invoice"'));
assert.ok(genActions.includes('data-card-owner="owner"'));
assert.ok(genActions.includes('张三'));
assert.ok(genActions.includes('data-card-action="paid"'));
assert.ok(genActions.includes('data-card-action="pay"'));
assert.ok(genActions.includes('data-card-action="inspect"'));
assert.ok(genActions.includes('class="entry-inline-actions with-detail"'));
assert.ok(genActions.includes('data-card-action="detail"'));
""", railway=True)


def test_toolbar_title_profile_tag_and_sort_reset_adapt_to_current_entries():
    run_selection(SETUP + r"""
(async () => {
  const toolbar = mountFilterToolbar();
  profileState.profiles = [{ id: 'p1', name: '张三' }, { id: 'p2', name: '李四' }];
  filterState.scopeOptions = {
    titles: ['抬头甲', '抬头乙'],
    profile_ids: ['p1', 'p2'],
    tags: ['差旅', '办公'],
    has_railway: true,
    has_general: true,
    has_missing_passenger: false,
    business_types: ['sale'],
  };
  filterState.hasRailway = true;
  filterState.hasGeneral = true;
  filterState.railwayOptions = {
    has_railway: true, has_general: true,
    passenger_names: ['旅客甲', '旅客乙'],
    departure_stations: ['北京南', '合肥南'],
    arrival_stations: ['上海虹桥', '北京南'],
  };

  filterState.sortField = 'travel_date';
  filterState.sortDir = 'asc';
  await Vue.nextTick();

  // Narrow visible view to 1 general entry with only profile p1, title 抬头甲, no tags, pass check, no notes, 0 payment screenshots.
  const oneGeneral = [{
    id: 'e1', invoice_type: 'general', title: '抬头甲', profile_id: 'p1', tags: [],
    check_status: 'pass', fields: { notes: { current: '' } }, attachment_types: {},
  }];
  entryState.entries = oneGeneral;
  RailwayUI.syncView(oneGeneral);
  syncViewFilterControls(oneGeneral);
  await Vue.nextTick();

  assert.deepEqual(await openSelectOptions('filterTitle'), ['', '抬头甲']);
  assert.equal(document.getElementById('filterTag').closest('.chip-select').classList.contains('hidden'), true);
  assert.equal(document.getElementById('filterProfile').closest('.chip-select').classList.contains('hidden'), true);
  assert.equal(filterState.sortField, 'updated');
  assert.equal(document.getElementById('sortSelect').textContent.trim(), '最近更新');
  assert.equal(filterState.sortDir, 'desc');
  assert.equal(document.getElementById('sortDirBtn').dataset.dir, 'desc');
  assert.equal((await openSelectOptions('filterCheck')).includes('blocked'), false);
  assert.equal((await openSelectOptions('filterPaymentCount')).includes('multiple'), false);

  // 选项在取列表之前刷新：范围外的筛选值清掉，列表随后按新范围重新取，不留看不见的条件。
  filterState.scopeOptions = { titles: ['抬头甲'], profile_ids: ['p1'], tags: ['办公'] };
  filterState.profileFilter = 'p2';
  applyProfileOptions(filterState.scopeOptions, oneGeneral);
  await Vue.nextTick();
  assert.deepEqual(await openSelectOptions('filterProfile'), ['', 'p1']);
  assert.equal(document.getElementById('filterProfile').textContent.trim(), '全部');

  filterState.tagFilter = '差旅';
  applyTagOptions({ tags: ['办公'] }, oneGeneral);
  await Vue.nextTick();
  assert.equal(filterState.tagFilter, '');
  assert.deepEqual(await openSelectOptions('filterTag'), ['', '办公']);
  assert.equal(document.getElementById('filterTag').textContent.trim(), '全部');

  filterState.activeTitle = '抬头乙';
  applyTitleOptions(null, { titles: ['抬头甲'] }, oneGeneral);
  await Vue.nextTick();
  assert.deepEqual(await openSelectOptions('filterTitle'), ['', '抬头甲']);
  assert.equal(document.getElementById('filterTitle').textContent.trim(), '全部');

  // 仍在范围里的报账人保留选中值，可见列表里没有他的条目也不把筛选重置成「全部」。
  filterState.profileFilter = 'p1';
  applyProfileOptions({ profile_ids: ['p1', 'p2'] }, [{ ...oneGeneral[0], profile_id: 'p2' }]);
  await Vue.nextTick();
  assert.deepEqual(await openSelectOptions('filterProfile'), ['', 'p1', 'p2']);
  assert.equal(document.getElementById('filterProfile').textContent.trim(), '张三');
  toolbar.unmount();
})().catch(error => {console.error(error); process.exitCode = 1;});
""", railway=True)


def test_review_category_shows_reviewed_only_when_available_or_selected():
    run_selection(r"""
(async () => {
filterState.checkCategoryCounts = { '': 1, reviewed: 0, amount: 1 };
filterState.checkCategory = '';
const barNode = document.createElement('div');
Vue.createApp(loadComponent('workspace/ReviewNotices')).mount(barNode);
assert.ok(!barNode.textContent.includes('已核对'));
filterState.checkCategoryCounts = { ...filterState.checkCategoryCounts, reviewed: 2 };
await Vue.nextTick();
assert.ok(barNode.textContent.includes('已核对'));
filterState.checkCategory = 'reviewed';
filterState.checkCategoryCounts = { reviewed: 0 };
await Vue.nextTick();
assert.equal(barNode.querySelector('[data-check-category="reviewed"]').getAttribute('aria-pressed'), 'true');
})().catch(e => {console.error(e); process.exitCode = 1;});
""", railway=True)
