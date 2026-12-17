import { createApp, nextTick } from 'vue';
import { Api } from './api';
import { State, currentScopeFilters, esc, renderEntries, setEntryGrouping, syncSortDirButton } from './app';
import RailwayFiltersBar from './railway/RailwayFiltersBar.vue';
import { railwayBarState } from './railway/state';
import type {
  RailwayBarFieldId,
  RailwayEntry,
  RailwayFacts,
  RailwayFilterConditions,
  RailwayFilterOptions,
} from './railway/types';

export type {
  RailwayEntry,
  RailwayFacts,
  RailwayFilterConditions,
  RailwayFilterOptions,
};

interface RailwayHostElement extends HTMLElement {
  __railwayApp?: ReturnType<typeof createApp>;
}

/* 铁路客票的展示与筛选；实际筛选条件仍交给仓储层。 */
export const RailwayUI = (() => {
  const filters: Record<string, keyof RailwayFilterConditions> = {
    filterPassenger: 'passenger_name',
    filterRailwayBusiness: 'railway_business_type',
    filterDeparture: 'departure_station',
    filterArrival: 'arrival_station',
    filterTravelFrom: 'travel_date_from',
    filterTravelTo: 'travel_date_to',
    filterTrain: 'train_number',
  };
  const isBarMounted = (): boolean => typeof railwayBarState !== 'undefined' && railwayBarState.mounted;
  const isRailway = (entry: RailwayEntry | null | undefined): boolean => entry?.invoice_type === 'railway';
  const facts = (entry: RailwayEntry | null | undefined): RailwayFacts => (isRailway(entry) ? (entry?.railway || {}) : {});
  const value = (id: string): string => {
    const domVal = (document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null)?.value;
    if (domVal !== undefined && domVal !== '') return domVal;
    if (isBarMounted() && id in railwayBarState.values) {
      return railwayBarState.values[id as RailwayBarFieldId] || '';
    }
    return domVal || '';
  };
  const conditions = (): RailwayFilterConditions => Object.fromEntries(
    Object.entries(filters)
      .filter(([id]) => value(id))
      .map(([id, key]) => [key, value(id)]),
  );
  const active = (): boolean => !!value('filterInvoiceType') || Object.keys(conditions()).length > 0;
  const route = (entry: RailwayEntry | null | undefined): string => {
    const ticket = facts(entry);
    if (!ticket.departure_station && !ticket.arrival_station) return '行程未识别';
    return `${ticket.departure_station || '出发站未识别'} → ${ticket.arrival_station || '到达站未识别'}`;
  };
  const label = (entry: RailwayEntry | null | undefined): string => (
    facts(entry).business_type === 'refund'
      ? '铁路·退票费'
      : facts(entry).business_type === 'sale'
        ? '铁路'
        : '铁路·类型待核对'
  );
  const cents = (amount: string | number | null | undefined): number => Math.round((Number(amount) || 0) * 100);
  const feeTotal = (entries: RailwayEntry[]): number => (
    entries
      .filter((e) => isRailway(e) && facts(e).business_type === 'refund')
      .reduce((sum, e) => sum + cents(e.total), 0) / 100
  );

  // 只归并明确的同城站名；未知站名保留，不能把地名里的方位字当作车站后缀。
  const stationCities = new Map<string, string>(
    ([
      ['北京', ['北京东', '北京西', '北京南', '北京北', '北京丰台', '北京朝阳']],
      ['上海', ['上海南', '上海虹桥']],
      ['天津', ['天津西', '天津南', '天津北']],
      ['重庆', ['重庆北', '重庆西']],
      ['合肥', ['合肥南']],
      ['济南', ['济南西', '济南东']],
      ['哈尔滨', ['哈尔滨西', '哈尔滨东', '哈尔滨北']],
    ] as Array<[string, string[]]>).flatMap(([city, stations]) => [city, ...stations].map((station): [string, string] => [station, city])),
  );
  const stationCity = (station: string | null | undefined): string => {
    let name = String(station || '').trim();
    if (!name) return '';
    if (name.endsWith('站')) name = name.slice(0, -1);
    return stationCities.get(name) || name;
  };
  const corridorKey = (entry: RailwayEntry | null | undefined): string => {
    if (!isRailway(entry)) return 'railway:nonrailway';
    const t = facts(entry);
    const from = stationCity(t.departure_station);
    const to = stationCity(t.arrival_station);
    if (!from || !to) return 'railway:nocity';
    return 'corridor:' + JSON.stringify([from, to]);
  };
  const corridorLabel = (key: string): string => {
    if (key === 'railway:nonrailway') return '非铁路发票';
    if (!key.startsWith('corridor:')) return '行程未识别';
    const [from, to] = JSON.parse(key.slice('corridor:'.length)) as [string, string];
    return `${from} → ${to}`;
  };

  function clearConditions(): void {
    State.trainFilter = '';
    Object.keys(filters).forEach((id) => {
      if (isBarMounted() && id in railwayBarState.values) {
        railwayBarState.values[id as RailwayBarFieldId] = '';
      }
      const node = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
      if (node) node.value = '';
    });
  }

  function appendFilters(target: RailwayFilterConditions): void {
    if (value('filterInvoiceType')) target.invoice_type = value('filterInvoiceType');
    Object.assign(target, conditions());
  }

  function fillOptions(id: string, options: string[] | undefined, missing = false): void {
    const current = value(id);
    const values = [...new Set(options || [])];
    const retained = current && current !== '__missing__' && !values.includes(current) ? current : '';
    if (isBarMounted()) {
      if (id === 'filterPassenger') {
        railwayBarState.passengerOptions = values;
        railwayBarState.passengerRetained = retained;
        railwayBarState.passengerMissing = missing;
        railwayBarState.values.filterPassenger = current;
      } else if (id === 'filterDeparture') {
        railwayBarState.departureOptions = values;
        railwayBarState.departureRetained = retained;
        railwayBarState.values.filterDeparture = current;
      } else if (id === 'filterArrival') {
        railwayBarState.arrivalOptions = values;
        railwayBarState.arrivalRetained = retained;
        railwayBarState.values.filterArrival = current;
      }
      nextTick(() => {
        const select = document.getElementById(id) as HTMLSelectElement | null;
        if (select && select.value !== current) select.value = current;
      });
      return;
    }
    const select = document.getElementById(id) as HTMLSelectElement | null;
    if (!select) return;
    select.innerHTML = '<option value="">全部</option>' + values.map((item) => (
      `<option value="${esc(item)}">${esc(item)}</option>`
    )).join('') + (retained ? `<option value="${esc(retained)}">${esc(retained)}（当前范围无此项）</option>` : '')
      + (missing ? '<option value="__missing__">未识别乘车人</option>' : '');
    select.value = current;
  }

  function syncBusinessOptions(availableTypes: string[] | null): void {
    if (isBarMounted()) {
      railwayBarState.allowedBusinessTypes = Array.isArray(availableTypes) ? [...availableTypes] : null;
      return;
    }
    const select = document.getElementById('filterRailwayBusiness') as HTMLSelectElement | null;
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

  async function refreshOptions(isCurrent: () => boolean): Promise<void> {
    if (typeof Api.railwayFilterOptions !== 'function') return;
    try {
      // 与列表请求共用批次 / 归档口径，避免「全部」列表和铁路选项取自不同的范围。
      const options = await Api.railwayFilterOptions(currentScopeFilters()) as RailwayFilterOptions;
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
        const type = document.getElementById('filterInvoiceType') as HTMLSelectElement | null;
        if (type && type.value) type.value = '';
        if (State.groupBy === 'passenger' || State.groupBy === 'corridor') State.groupBy = 'none';
        const sort = document.getElementById('sortSelect') as HTMLSelectElement | null;
        if (sort && sort.value === 'travel_date') {
          sort.value = State.sortField = 'updated';
          State.sortDir = 'desc';
          if (typeof syncSortDirButton === 'function') syncSortDirButton();
        }
      } else if (!State.hasGeneral) {
        const type = document.getElementById('filterInvoiceType') as HTMLSelectElement | null;
        if (type && type.value === 'general') type.value = '';
      }
      fillOptions(
        'filterPassenger',
        options.passenger_names,
        !!scopeStats.has_missing_passenger || value('filterPassenger') === '__missing__',
      );
      fillOptions('filterDeparture', options.departure_stations);
      fillOptions('filterArrival', options.arrival_stations);
      syncBusinessOptions(businessTypes);
      syncControls();
    } catch (error) {
      // 选项读取失败时保留界面上已显示的条件；列表本身仍以条目请求为准。
      if (isCurrent() && document.getElementById('railwayFilters')) syncControls();
    }
  }

  function syncView(entries: RailwayEntry[]): void {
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
    const opts = (State.railwayOptions || {}) as RailwayFilterOptions;
    const scopeStats = State.scopeOptions || {};
    if (State.viewHasRailway) {
      const viewPassengers = [...new Set(railEntries.map((e) => (facts(e).passenger_name || '').trim()).filter(Boolean))].sort();
      const viewMissing = railEntries.some((e) => !(facts(e).passenger_name || '').trim());
      const viewDepartures = [...new Set(railEntries.map((e) => (facts(e).departure_station || '').trim()).filter(Boolean))].sort();
      const viewArrivals = [...new Set(railEntries.map((e) => (facts(e).arrival_station || '').trim()).filter(Boolean))].sort();
      const viewBusiness = [...new Set(railEntries.map((e) => facts(e).business_type || 'unknown'))];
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

  function syncControls(): void {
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
    (['passenger', 'corridor'] as const).forEach((mode) => {
      const option = document.querySelector?.(`#entryGroupSelect option[value="${mode}"]`) as HTMLOptionElement | null;
      if (option) { option.hidden = !showRailwayGroup; option.disabled = !showRailwayGroup; }
    });
    const open = !document.getElementById('advancedPanel')?.classList.contains('hidden');
    const railwayFiltersEligible = (viewHasRailway || filterType === 'railway' || hasConditions) && filterType !== 'general';
    const show = railwayFiltersEligible && (filterType === 'railway' || open || hasConditions);
    document.getElementById('railwayFilters')?.classList.toggle('hidden', !show);
    document.getElementById('railwayExtraFilters')?.classList.toggle('hidden', !railwayFiltersEligible);
    const sort = document.getElementById('sortSelect') as HTMLSelectElement | null;
    const entriesLoaded = Array.isArray(State.entries) && State.entries.length > 0;
    if (sort && sort.value === 'travel_date' && (!scopeHasRailway || filterType === 'general' || (State.viewTypesKnown && entriesLoaded && !viewHasRailway && !active()))) {
      sort.value = State.sortField = 'updated';
      State.sortDir = 'desc';
      if (typeof syncSortDirButton === 'function') syncSortDirButton();
    }
    const sortOption = document.querySelector?.('#sortSelect option[value="travel_date"]') as HTMLOptionElement | null;
    const showTravelSort = viewHasRailway || (sort?.value === 'travel_date');
    if (sortOption) { sortOption.hidden = !showTravelSort; sortOption.disabled = !showTravelSort; }
    const grouping = document.getElementById('entryGroupSelect') as HTMLSelectElement | null;
    if (grouping) grouping.value = State.groupBy;
    const type = document.getElementById('filterInvoiceType') as HTMLSelectElement | null;
    type?.closest('.chip-select')?.classList.toggle('is-filtered', !!type.value);
    Object.keys(filters).forEach((id) => {
      if (isBarMounted() && id in railwayBarState.values) return;
      const node = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
      node?.closest('.railway-filter')?.classList.toggle('is-filtered', !!node?.value);
    });
    document.getElementById('filterKeyword')?.setAttribute('placeholder', available
      ? '搜索姓名、车站、车次、发票号、金额、备注、物资'
      : '搜索发票号、销售方、金额、备注、物资');
  }

  function bind(relist: () => void): void {
    const type = document.getElementById('filterInvoiceType') as HTMLSelectElement | null;
    if (!type) return;
    type.onchange = () => {
      if (type.value === 'general') {
        clearConditions();
        if (State.groupBy === 'passenger' || State.groupBy === 'corridor') State.groupBy = 'none';
      }
      syncControls();
      relist();
    };
    const filtersHost = document.getElementById('railwayFilters') as RailwayHostElement | null;
    const canMountVue = typeof document.createElement === 'function'
      && !!filtersHost
      && typeof filtersHost.insertBefore === 'function';
    if (canMountVue && filtersHost) {
      if (filtersHost.__railwayApp) {
        filtersHost.__railwayApp.unmount();
        filtersHost.__railwayApp = undefined;
      }
      const app = createApp(RailwayFiltersBar, {
        onFilterChange: () => {
          syncControls();
          relist();
        },
        onClear: () => {
          clearConditions();
          syncControls();
          relist();
        },
      });
      filtersHost.__railwayApp = app;
      app.mount(filtersHost);
      railwayBarState.mounted = true;
      const trainNode = document.getElementById('filterTrain') as HTMLInputElement | null;
      if (trainNode) trainNode.onchange = () => { syncControls(); relist(); };
    } else {
      Object.keys(filters).forEach((id) => {
        const node = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
        if (node) node.onchange = () => { syncControls(); relist(); };
      });
      const clearBtn = document.getElementById('clearRailwayFilters');
      if (clearBtn) clearBtn.onclick = () => { clearConditions(); syncControls(); relist(); };
    }
    // 下拉和工具条的分组按钮都走列表层的 setEntryGrouping，不各自维护一套分组状态。
    const groupSelect = document.getElementById('entryGroupSelect') as HTMLSelectElement | null;
    if (groupSelect) {
      groupSelect.onchange = (event) => {
        const nextGroup = (event.target as HTMLSelectElement).value;
        if (typeof setEntryGrouping === 'function') setEntryGrouping(nextGroup);
        else { State.groupBy = nextGroup; renderEntries(); }
      };
    }
    syncControls();
  }

  return {
    isRailway,
    facts,
    route,
    label,
    cents,
    feeTotal,
    stationCity,
    corridorKey,
    corridorLabel,
    active,
    conditions,
    appendFilters,
    clearConditions,
    refreshOptions,
    syncView,
    syncControls,
    bind,
  };
})();
