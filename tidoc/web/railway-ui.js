/* 铁路客票的展示与筛选；实际筛选条件仍交给仓储层。 */
const RailwayUI = (() => {
  const filters = {
    filterPassenger: 'passenger_name', filterRailwayBusiness: 'railway_business_type',
    filterDeparture: 'departure_station', filterArrival: 'arrival_station',
    filterTravelFrom: 'travel_date_from', filterTravelTo: 'travel_date_to', filterTrain: 'train_number',
  };
  const isRailway = (entry) => entry?.invoice_type === 'railway';
  const facts = (entry) => isRailway(entry) ? (entry.railway || {}) : {};
  const value = (id) => document.getElementById(id)?.value || '';
  const conditions = () => Object.fromEntries(Object.entries(filters)
    .filter(([id]) => value(id)).map(([id, key]) => [key, value(id)]));
  const active = () => !!value('filterInvoiceType') || Object.keys(conditions()).length > 0;
  const route = (entry) => {
    const ticket = facts(entry);
    if (!ticket.departure_station && !ticket.arrival_station) return '行程未识别';
    return `${ticket.departure_station || '出发站未识别'} → ${ticket.arrival_station || '到达站未识别'}`;
  };
  const label = (entry) => facts(entry).business_type === 'refund' ? '铁路·退票费'
    : facts(entry).business_type === 'sale' ? '铁路' : '铁路·类型待核对';
  const cents = (amount) => Math.round((Number(amount) || 0) * 100);
  const feeTotal = (entries) => entries.filter(e => isRailway(e) && facts(e).business_type === 'refund')
    .reduce((sum, e) => sum + cents(e.total), 0) / 100;

  // 只归并明确的同城站名；未知站名保留，不能把地名里的方位字当作车站后缀。
  const stationCities = new Map([
    ['北京', ['北京东', '北京西', '北京南', '北京北', '北京丰台', '北京朝阳']],
    ['上海', ['上海南', '上海虹桥']],
    ['天津', ['天津西', '天津南', '天津北']],
    ['重庆', ['重庆北', '重庆西']],
    ['合肥', ['合肥南']],
    ['济南', ['济南西', '济南东']],
    ['哈尔滨', ['哈尔滨西', '哈尔滨东', '哈尔滨北']],
  ].flatMap(([city, stations]) => [city, ...stations].map(station => [station, city])));
  const stationCity = (station) => {
    let name = String(station || '').trim();
    if (!name) return '';
    if (name.endsWith('站')) name = name.slice(0, -1);
    return stationCities.get(name) || name;
  };
  const corridorKey = (entry) => {
    if (!isRailway(entry)) return 'railway:nonrailway';
    const t = facts(entry);
    const from = stationCity(t.departure_station);
    const to = stationCity(t.arrival_station);
    if (!from || !to) return 'railway:nocity';
    return 'corridor:' + JSON.stringify([from, to]);
  };
  const corridorLabel = (key) => {
    if (key === 'railway:nonrailway') return '非铁路发票';
    if (!key.startsWith('corridor:')) return '行程未识别';
    const [from, to] = JSON.parse(key.slice('corridor:'.length));
    return `${from} → ${to}`;
  };

  function cardMain(entry, chrome) {
    const t = facts(entry);
    const time = t.travel_date
      ? (t.departure_time ? `${t.travel_date} ${t.departure_time}` : t.travel_date)
      : '时间未识别';
    const passenger = t.passenger_name || '未识别';
    // 乘车票不需要再标一次「铁路」；只有退票费和类型待核对才用标记补充说明。
    const kind = t.business_type === 'sale' ? ''
      : `<span class="railway-kind${t.business_type === 'refund' ? ' is-refund' : ''}">${label(entry)}</span>`;
    return `<div class="entry-line1">
      <span class="entry-title-wrap">${chrome.titleDot}<span class="entry-item-title" data-tooltip-overflow="${esc(route(entry))}">${esc(route(entry))}</span></span>
      ${kind}
      ${chrome.badges}
    </div>
    <div class="entry-line2 railway-card-facts">
      <span class="railway-passenger"><b data-tooltip="乘车人：${esc(passenger)}" data-tooltip-overflow="${esc(passenger)}">${esc(passenger)}</b></span>
      <span data-tooltip="乘车时间">${esc(time)}</span>
      ${t.train_number ? `<span>${esc(t.train_number)}</span>` : ''}
      ${t.seat_class ? `<span>${esc(t.seat_class)}</span>` : ''}
    </div>
    ${chrome.notes ? `<div class="railway-card-note">${chrome.notes}</div>` : ''}`;
  }

  function detailSummary(entry, amountHtml) {
    const t = facts(entry);
    return `<section class="railway-detail-summary">
      <div class="railway-detail-route"><h3>${esc(route(entry))}</h3><div class="railway-detail-amount">${amountHtml}</div></div>
      <div class="railway-detail-facts">
        <span>乘车人 <b>${esc(t.passenger_name || '未识别')}</b></span>
        <span>乘车时间 <b>${esc(t.travel_date || '未识别')}${t.departure_time ? ' ' + esc(t.departure_time) : ''}</b></span>
        ${t.train_number ? `<span>车次 <b>${esc(t.train_number)}</b></span>` : ''}
        ${t.seat_class || t.carriage || t.seat_number ? `<span>席位 <b>${esc([t.seat_class, t.carriage, t.seat_number].filter(Boolean).join(' '))}</b></span>` : ''}
      </div>
      ${t.business_type === 'refund' ? '<p class="railway-fee-note">此金额为退票手续费，不代表原票价或退款金额。</p>' : ''}
    </section>`;
  }

  function clearConditions() {
    Object.keys(filters).forEach(id => { const node = document.getElementById(id); if (node) node.value = ''; });
  }
  function appendFilters(target) {
    if (value('filterInvoiceType')) target.invoice_type = value('filterInvoiceType');
    Object.assign(target, conditions());
  }
  function fillOptions(id, options, missing = false) {
    const select = document.getElementById(id);
    if (!select) return;
    const current = select.value;
    const values = [...new Set(options || [])];
    const retained = current && current !== '__missing__' && !values.includes(current);
    select.innerHTML = '<option value="">全部</option>' + values.map(item =>
      `<option value="${esc(item)}">${esc(item)}</option>`).join('') +
      (retained ? `<option value="${esc(current)}">${esc(current)}（当前范围无此项）</option>` : '') +
      (missing ? '<option value="__missing__">未识别乘车人</option>' : '');
    select.value = current;
  }
  function syncBusinessOptions(availableTypes) {
    const select = document.getElementById('filterRailwayBusiness');
    if (!select || typeof select.querySelectorAll !== 'function') return;
    const current = select.value;
    const allowed = Array.isArray(availableTypes) ? new Set(availableTypes) : null;
    for (const opt of select.querySelectorAll('option')) {
      if (!opt.value) { opt.hidden = false; opt.disabled = false; continue; }
      const show = !allowed || opt.value === current || allowed.has(opt.value);
      opt.hidden = !show;
      opt.disabled = !show;
    }
  }
  async function refreshOptions(isCurrent) {
    if (typeof Api.railwayFilterOptions !== 'function') return;
    try {
      // 与列表请求共用批次 / 归档口径，避免「全部」列表和铁路选项取自不同的范围。
      const options = await Api.railwayFilterOptions(currentScopeFilters());
      if (!isCurrent()) return;
      State.railwayOptions = options;
      State.hasRailway = !!options.has_railway;
      State.hasGeneral = 'has_general' in options ? !!options.has_general : true;
      State.viewTypesKnown = false;
      // 业务类型与「未识别乘车人」只有按范围统计的接口会返回，列表刷新时一并取回。
      const scopeStats = State.scopeOptions || {};
      const businessTypes = scopeStats.business_types || null;
      if (!State.hasRailway) {
        clearConditions();
        const type = document.getElementById('filterInvoiceType');
        if (type && type.value) type.value = '';
        if (State.groupBy === 'passenger' || State.groupBy === 'corridor') State.groupBy = 'none';
        const sort = document.getElementById('sortSelect');
        if (sort && sort.value === 'travel_date') {
          sort.value = 'updated';
          State.sortDir = 'desc';
          if (typeof syncSortDirButton === 'function') syncSortDirButton();
        }
      } else if (!State.hasGeneral) {
        const type = document.getElementById('filterInvoiceType');
        if (type && type.value === 'general') type.value = '';
      }
      fillOptions('filterPassenger', options.passenger_names,
        !!scopeStats.has_missing_passenger || value('filterPassenger') === '__missing__');
      fillOptions('filterDeparture', options.departure_stations);
      fillOptions('filterArrival', options.arrival_stations);
      syncBusinessOptions(businessTypes);
      syncControls();
    } catch (error) {
      // 选项读取失败时保留界面上已显示的条件；列表本身仍以条目请求为准。
      if (isCurrent() && document.getElementById('railwayFilters')) syncControls();
    }
  }
  function syncView(entries) {
    const list = Array.isArray(entries) ? entries : [];
    const railEntries = list.filter(isRailway);
    State.viewHasRailway = railEntries.length > 0;
    State.viewHasGeneral = list.some((entry) => !isRailway(entry));
    State.viewTypesKnown = true;
    const scopeHasRailway = !!State.hasRailway;
    if ((!scopeHasRailway || (list.length > 0 && !State.viewHasRailway))
      && (State.groupBy === 'passenger' || State.groupBy === 'corridor')) {
      State.groupBy = 'none';
    }
    const opts = State.railwayOptions || {};
    const scopeStats = State.scopeOptions || {};
    if (State.viewHasRailway) {
      const viewPassengers = [...new Set(railEntries.map(e => (facts(e).passenger_name || '').trim()).filter(Boolean))].sort();
      const viewMissing = railEntries.some(e => !(facts(e).passenger_name || '').trim());
      const viewDepartures = [...new Set(railEntries.map(e => (facts(e).departure_station || '').trim()).filter(Boolean))].sort();
      const viewArrivals = [...new Set(railEntries.map(e => (facts(e).arrival_station || '').trim()).filter(Boolean))].sort();
      const viewBusiness = [...new Set(railEntries.map(e => facts(e).business_type || 'unknown'))];
      if (!value('filterPassenger')) fillOptions('filterPassenger', viewPassengers, viewMissing);
      else fillOptions('filterPassenger', opts.passenger_names, !!scopeStats.has_missing_passenger || value('filterPassenger') === '__missing__');
      if (!value('filterDeparture')) fillOptions('filterDeparture', viewDepartures);
      if (!value('filterArrival')) fillOptions('filterArrival', viewArrivals);
      if (!value('filterRailwayBusiness')) syncBusinessOptions(viewBusiness);
      else syncBusinessOptions(scopeStats.business_types || null);
    } else if (list.length > 0 || !scopeHasRailway) {
      if (!value('filterPassenger')) fillOptions('filterPassenger', [], false);
      if (!value('filterDeparture')) fillOptions('filterDeparture', []);
      if (!value('filterArrival')) fillOptions('filterArrival', []);
      if (!value('filterRailwayBusiness')) syncBusinessOptions([]);
    }
    syncControls();
  }
  function syncControls() {
    const scopeHasRailway = !!State.hasRailway;
    const scopeHasGeneral = State.hasGeneral !== false;
    const viewHasRailway = State.viewTypesKnown ? !!State.viewHasRailway : scopeHasRailway;
    const viewHasGeneral = State.viewTypesKnown ? !!State.viewHasGeneral : scopeHasGeneral;
    const hasConditions = Object.keys(conditions()).length > 0;
    const filterType = value('filterInvoiceType');
    const available = scopeHasRailway || active() || State.groupBy === 'passenger' || State.groupBy === 'corridor';
    // 「乘车人」与「往返」只在当前视图有铁路客票时出现；没有客票时同时收起并禁用。
    const showRailwayGroup = viewHasRailway || State.groupBy === 'passenger' || State.groupBy === 'corridor';
    const showTypeChip = !!filterType || (scopeHasRailway && scopeHasGeneral && viewHasRailway && viewHasGeneral);
    document.getElementById('invoiceTypeChip')?.classList.toggle('hidden', !showTypeChip);
    ['passenger', 'corridor'].forEach((mode) => {
      const option = document.querySelector?.(`#entryGroupSelect option[value="${mode}"]`);
      if (option) { option.hidden = !showRailwayGroup; option.disabled = !showRailwayGroup; }
    });
    const open = !document.getElementById('advancedPanel')?.classList.contains('hidden');
    const railwayFiltersEligible = (viewHasRailway || filterType === 'railway' || hasConditions) && filterType !== 'general';
    const show = railwayFiltersEligible &&
      (filterType === 'railway' || open || hasConditions);
    document.getElementById('railwayFilters')?.classList.toggle('hidden', !show);
    document.getElementById('railwayExtraFilters')?.classList.toggle('hidden', !railwayFiltersEligible);
    const sort = document.getElementById('sortSelect');
    const entriesLoaded = Array.isArray(State.entries) && State.entries.length > 0;
    if (sort && sort.value === 'travel_date' && (!scopeHasRailway || filterType === 'general' || (State.viewTypesKnown && entriesLoaded && !viewHasRailway && !active()))) {
      sort.value = 'updated';
      State.sortDir = 'desc';
      if (typeof syncSortDirButton === 'function') syncSortDirButton();
    }
    const sortOption = document.querySelector('#sortSelect option[value="travel_date"]');
    const showTravelSort = viewHasRailway || (sort?.value === 'travel_date');
    if (sortOption) { sortOption.hidden = !showTravelSort; sortOption.disabled = !showTravelSort; }
    const grouping = document.getElementById('entryGroupSelect');
    if (grouping) grouping.value = State.groupBy;
    const type = document.getElementById('filterInvoiceType');
    type?.closest('.chip-select')?.classList.toggle('is-filtered', !!type.value);
    Object.keys(filters).forEach(id => {
      const node = document.getElementById(id);
      node?.closest('.railway-filter')?.classList.toggle('is-filtered', !!node.value);
    });
    document.getElementById('filterKeyword')?.setAttribute('placeholder', available
      ? '搜索姓名、车站、车次、发票号、金额、备注、物资'
      : '搜索发票号、销售方、金额、备注、物资');
  }
  function bind(relist) {
    const type = document.getElementById('filterInvoiceType');
    if (!type) return;
    type.onchange = () => {
      if (type.value === 'general') {
        clearConditions();
        if (State.groupBy === 'passenger' || State.groupBy === 'corridor') State.groupBy = 'none';
      }
      syncControls(); relist();
    };
    Object.keys(filters).forEach(id => {
      const node = document.getElementById(id);
      if (node) node.onchange = () => { syncControls(); relist(); };
    });
    document.getElementById('clearRailwayFilters').onclick = () => { clearConditions(); syncControls(); relist(); };
    // 下拉和工具条的分组按钮都走列表层的 setEntryGrouping，不各自维护一套分组状态。
    document.getElementById('entryGroupSelect').onchange = event => {
      if (typeof setEntryGrouping === 'function') setEntryGrouping(event.target.value);
      else { State.groupBy = event.target.value; renderEntries(); }
    };
    syncControls();
  }
  return { isRailway, facts, route, label, cents, feeTotal, cardMain, detailSummary,
    stationCity, corridorKey, corridorLabel,
    active, conditions, appendFilters, clearConditions, refreshOptions, syncView, syncControls, bind };
})();
