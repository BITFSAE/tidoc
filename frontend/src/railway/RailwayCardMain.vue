<script setup lang="ts">
import { computed } from 'vue';
import { RailwayUI, type RailwayEntry } from '../railway-ui';

const props = defineProps<{
  entry: RailwayEntry;
}>();

const ticket = computed(() => RailwayUI.facts(props.entry));
const routeText = computed(() => RailwayUI.route(props.entry));
const labelText = computed(() => RailwayUI.label(props.entry));
const passenger = computed(() => ticket.value.passenger_name || '未识别');
const timeText = computed(() => (
  ticket.value.travel_date
    ? (ticket.value.departure_time ? `${ticket.value.travel_date} ${ticket.value.departure_time}` : ticket.value.travel_date)
    : '时间未识别'
));
const showKind = computed(() => ticket.value.business_type !== 'sale');
const isRefund = computed(() => ticket.value.business_type === 'refund');
</script>

<template>
  <div class="entry-line1">
    <span class="entry-title-wrap">
      <slot name="title-dot" />
      <span class="entry-item-title" :data-tooltip-overflow="routeText">{{ routeText }}</span>
    </span>
    <span v-if="showKind" class="railway-kind" :class="{ 'is-refund': isRefund }">{{ labelText }}</span>
    <slot name="badges" />
  </div>
  <div class="entry-line2 railway-card-facts">
    <span class="railway-passenger">
      <b :data-tooltip="`乘车人：${passenger}`" :data-tooltip-overflow="passenger">{{ passenger }}</b>
    </span>
    <span data-tooltip="乘车时间">{{ timeText }}</span>
    <span v-if="ticket.train_number">{{ ticket.train_number }}</span>
    <span v-if="ticket.seat_class">{{ ticket.seat_class }}</span>
  </div>
  <div v-if="$slots.notes" class="railway-card-note">
    <slot name="notes" />
  </div>
</template>
