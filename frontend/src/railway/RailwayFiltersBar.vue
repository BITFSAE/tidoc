<script setup lang="ts">
import { computed } from 'vue';
import SelectField from '../select/SelectField.vue';
import type { SelectOptionItem } from '../select/types';
import { railwayBarState } from './state';
import { RAILWAY_BUSINESS_OPTIONS, type RailwayBarFieldId } from './types';

const props = defineProps<{
  onFilterChange: () => void;
  onClear: () => void;
}>();

function stationOptions(list: readonly string[], retained: string): SelectOptionItem[] {
  const items: SelectOptionItem[] = [
    { value: '', label: '全部' },
    ...list.map((item) => ({ value: item, label: item })),
  ];
  if (retained) {
    items.push({ value: retained, label: `${retained}（当前范围无此项）` });
  }
  return items;
}

const passengerOptions = computed<SelectOptionItem[]>(() => {
  const items = stationOptions(railwayBarState.passengerOptions, railwayBarState.passengerRetained);
  if (railwayBarState.passengerMissing) {
    items.push({ value: '__missing__', label: '未识别乘车人' });
  }
  return items;
});

const businessOptions = computed<SelectOptionItem[]>(() => {
  const allowed = railwayBarState.allowedBusinessTypes;
  const current = railwayBarState.values.filterRailwayBusiness;
  return [
    { value: '', label: '全部' },
    ...RAILWAY_BUSINESS_OPTIONS.filter((opt) => !allowed || opt.value === current || allowed.includes(opt.value)),
  ];
});

const departureOptions = computed<SelectOptionItem[]>(() => (
  stationOptions(railwayBarState.departureOptions, railwayBarState.departureRetained)
));

const arrivalOptions = computed<SelectOptionItem[]>(() => (
  stationOptions(railwayBarState.arrivalOptions, railwayBarState.arrivalRetained)
));

function onSelectChange(id: RailwayBarFieldId, value: string): void {
  railwayBarState.values[id] = value;
  props.onFilterChange();
}

function onDateChange(id: RailwayBarFieldId, event: Event): void {
  railwayBarState.values[id] = (event.target as HTMLInputElement).value;
  props.onFilterChange();
}
</script>

<template>
  <span class="railway-filter-label">铁路客票</span>
  <label class="railway-filter" :class="{ 'is-filtered': !!railwayBarState.values.filterPassenger }">
    <span>乘车人</span>
    <SelectField
      id="filterPassenger"
      v-model="railwayBarState.values.filterPassenger"
      :options="passengerOptions"
      aria-label="乘车人"
      @change="onSelectChange('filterPassenger', $event)"
    />
  </label>
  <label class="railway-filter" :class="{ 'is-filtered': !!railwayBarState.values.filterRailwayBusiness }">
    <span>业务</span>
    <SelectField
      id="filterRailwayBusiness"
      v-model="railwayBarState.values.filterRailwayBusiness"
      :options="businessOptions"
      aria-label="客票业务类型"
      @change="onSelectChange('filterRailwayBusiness', $event)"
    />
  </label>
  <label class="railway-filter" :class="{ 'is-filtered': !!railwayBarState.values.filterDeparture }">
    <span>出发站</span>
    <SelectField
      id="filterDeparture"
      v-model="railwayBarState.values.filterDeparture"
      :options="departureOptions"
      aria-label="出发站"
      @change="onSelectChange('filterDeparture', $event)"
    />
  </label>
  <label class="railway-filter" :class="{ 'is-filtered': !!railwayBarState.values.filterArrival }">
    <span>到达站</span>
    <SelectField
      id="filterArrival"
      v-model="railwayBarState.values.filterArrival"
      :options="arrivalOptions"
      aria-label="到达站"
      @change="onSelectChange('filterArrival', $event)"
    />
  </label>
  <div
    class="railway-filter railway-date-range"
    :class="{ 'is-filtered': !!(railwayBarState.values.filterTravelFrom || railwayBarState.values.filterTravelTo) }"
  >
    <span>乘车日期</span>
    <input
      id="filterTravelFrom"
      type="date"
      aria-label="乘车日期起"
      :value="railwayBarState.values.filterTravelFrom"
      @change="onDateChange('filterTravelFrom', $event)"
    />
    <span>至</span>
    <input
      id="filterTravelTo"
      type="date"
      aria-label="乘车日期止"
      :value="railwayBarState.values.filterTravelTo"
      @change="onDateChange('filterTravelTo', $event)"
    />
  </div>
  <button type="button" class="link-btn" id="clearRailwayFilters" @click="props.onClear()">清空客票条件</button>
</template>
