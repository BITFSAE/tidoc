<script setup lang="ts">
import { computed } from 'vue';
import { RailwayUI, type RailwayEntry } from '../railway-ui';

const props = defineProps<{
  entry: RailwayEntry;
}>();

const ticket = computed(() => RailwayUI.facts(props.entry));
const routeText = computed(() => RailwayUI.route(props.entry));
const seatText = computed(() => [
  ticket.value.seat_class,
  ticket.value.carriage,
  ticket.value.seat_number,
].filter(Boolean).join(' '));
const isRefund = computed(() => ticket.value.business_type === 'refund');
</script>

<template>
  <section class="railway-detail-summary">
    <div class="railway-detail-route">
      <h3>{{ routeText }}</h3>
      <div class="railway-detail-amount">
        <slot name="amount" />
      </div>
    </div>
    <div class="railway-detail-facts">
      <span>乘车人 <b>{{ ticket.passenger_name || '未识别' }}</b></span>
      <span>
        乘车时间
        <b>{{ ticket.travel_date || '未识别' }}{{ ticket.departure_time ? ' ' + ticket.departure_time : '' }}</b>
      </span>
      <span v-if="ticket.train_number">车次 <b>{{ ticket.train_number }}</b></span>
      <span v-if="seatText">席位 <b>{{ seatText }}</b></span>
    </div>
    <p v-if="isRefund" class="railway-fee-note">此金额为退票手续费，不代表原票价或退款金额。</p>
  </section>
</template>
