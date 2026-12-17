<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue';
import { railwayBarState } from './state';
import { RAILWAY_BUSINESS_OPTIONS, type RailwayBarFieldId } from './types';

const props = defineProps<{
  onFilterChange: () => void;
  onClear: () => void;
}>();

onMounted(() => {
  railwayBarState.mounted = true;
});

onBeforeUnmount(() => {
  railwayBarState.mounted = false;
});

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
      v-model="railwayBarState.values.filterPassenger"
      aria-label="乘车人"
      @change="onFieldChange('filterPassenger', $event)"
    >
      <option value="">全部</option>
      <option
        v-for="item in railwayBarState.passengerOptions"
        :key="item"
        :value="item"
      >{{ item }}</option>
      <option
        v-if="railwayBarState.passengerRetained"
        :value="railwayBarState.passengerRetained"
      >{{ railwayBarState.passengerRetained }}（当前范围无此项）</option>
      <option
        v-if="railwayBarState.passengerMissing"
        value="__missing__"
      >未识别乘车人</option>
    </select>
  </label>
  <label class="railway-filter" :class="{ 'is-filtered': !!railwayBarState.values.filterRailwayBusiness }">
    <span>业务</span>
    <select
      id="filterRailwayBusiness"
      v-model="railwayBarState.values.filterRailwayBusiness"
      aria-label="客票业务类型"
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
      v-model="railwayBarState.values.filterDeparture"
      aria-label="出发站"
      @change="onFieldChange('filterDeparture', $event)"
    >
      <option value="">全部</option>
      <option
        v-for="item in railwayBarState.departureOptions"
        :key="item"
        :value="item"
      >{{ item }}</option>
      <option
        v-if="railwayBarState.departureRetained"
        :value="railwayBarState.departureRetained"
      >{{ railwayBarState.departureRetained }}（当前范围无此项）</option>
    </select>
  </label>
  <label class="railway-filter" :class="{ 'is-filtered': !!railwayBarState.values.filterArrival }">
    <span>到达站</span>
    <select
      id="filterArrival"
      v-model="railwayBarState.values.filterArrival"
      aria-label="到达站"
      @change="onFieldChange('filterArrival', $event)"
    >
      <option value="">全部</option>
      <option
        v-for="item in railwayBarState.arrivalOptions"
        :key="item"
        :value="item"
      >{{ item }}</option>
      <option
        v-if="railwayBarState.arrivalRetained"
        :value="railwayBarState.arrivalRetained"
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
