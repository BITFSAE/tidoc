<script setup lang="ts">
import { railwayBarState } from './state';
import { RAILWAY_BUSINESS_OPTIONS, type RailwayBarFieldId } from './types';

const props = defineProps<{
  onFilterChange: () => void;
  onClear: () => void;
}>();

function onFieldChange(id: RailwayBarFieldId, event: Event): void {
  const target = event.target as HTMLSelectElement | HTMLInputElement;
  railwayBarState.values[id] = target.value;
  props.onFilterChange();
}

function isBusinessHidden(optionValue: string): boolean {
  const allowed = railwayBarState.allowedBusinessTypes;
  if (!allowed) return false;
  return optionValue !== railwayBarState.values.filterRailwayBusiness && !allowed.includes(optionValue);
}
</script>

<template>
  <span class="railway-filter-label">铁路客票</span>
  <label class="railway-filter" :class="{ 'is-filtered': !!railwayBarState.values.filterPassenger }">
    <span>乘车人</span>
    <select
      id="filterPassenger"
      aria-label="乘车人"
      :value="railwayBarState.values.filterPassenger"
      @change="onFieldChange('filterPassenger', $event)"
    >
      <option value="" :selected="railwayBarState.values.filterPassenger === ''">全部</option>
      <option
        v-for="item in railwayBarState.passengerOptions"
        :key="item"
        :value="item"
        :selected="railwayBarState.values.filterPassenger === item"
      >{{ item }}</option>
      <option
        v-if="railwayBarState.passengerRetained"
        :value="railwayBarState.passengerRetained"
        :selected="railwayBarState.values.filterPassenger === railwayBarState.passengerRetained"
      >{{ railwayBarState.passengerRetained }}（当前范围无此项）</option>
      <option
        v-if="railwayBarState.passengerMissing"
        value="__missing__"
        :selected="railwayBarState.values.filterPassenger === '__missing__'"
      >未识别乘车人</option>
    </select>
  </label>
  <label class="railway-filter" :class="{ 'is-filtered': !!railwayBarState.values.filterRailwayBusiness }">
    <span>业务</span>
    <select
      id="filterRailwayBusiness"
      aria-label="客票业务类型"
      :value="railwayBarState.values.filterRailwayBusiness"
      @change="onFieldChange('filterRailwayBusiness', $event)"
    >
      <option value="">全部</option>
      <option
        v-for="opt in RAILWAY_BUSINESS_OPTIONS"
        :key="opt.value"
        :value="opt.value"
        :hidden="isBusinessHidden(opt.value)"
        :disabled="isBusinessHidden(opt.value)"
      >{{ opt.label }}</option>
    </select>
  </label>
  <label class="railway-filter" :class="{ 'is-filtered': !!railwayBarState.values.filterDeparture }">
    <span>出发站</span>
    <select
      id="filterDeparture"
      aria-label="出发站"
      :value="railwayBarState.values.filterDeparture"
      @change="onFieldChange('filterDeparture', $event)"
    >
      <option value="" :selected="railwayBarState.values.filterDeparture === ''">全部</option>
      <option
        v-for="item in railwayBarState.departureOptions"
        :key="item"
        :value="item"
        :selected="railwayBarState.values.filterDeparture === item"
      >{{ item }}</option>
      <option
        v-if="railwayBarState.departureRetained"
        :value="railwayBarState.departureRetained"
        :selected="railwayBarState.values.filterDeparture === railwayBarState.departureRetained"
      >{{ railwayBarState.departureRetained }}（当前范围无此项）</option>
    </select>
  </label>
  <label class="railway-filter" :class="{ 'is-filtered': !!railwayBarState.values.filterArrival }">
    <span>到达站</span>
    <select
      id="filterArrival"
      aria-label="到达站"
      :value="railwayBarState.values.filterArrival"
      @change="onFieldChange('filterArrival', $event)"
    >
      <option value="" :selected="railwayBarState.values.filterArrival === ''">全部</option>
      <option
        v-for="item in railwayBarState.arrivalOptions"
        :key="item"
        :value="item"
        :selected="railwayBarState.values.filterArrival === item"
      >{{ item }}</option>
      <option
        v-if="railwayBarState.arrivalRetained"
        :value="railwayBarState.arrivalRetained"
        :selected="railwayBarState.values.filterArrival === railwayBarState.arrivalRetained"
      >{{ railwayBarState.arrivalRetained }}（当前范围无此项）</option>
    </select>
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
      @change="onFieldChange('filterTravelFrom', $event)"
    />
    <span>至</span>
    <input
      id="filterTravelTo"
      type="date"
      aria-label="乘车日期止"
      :value="railwayBarState.values.filterTravelTo"
      @change="onFieldChange('filterTravelTo', $event)"
    />
  </div>
  <button type="button" class="link-btn" id="clearRailwayFilters" @click="props.onClear()">清空客票条件</button>
</template>
