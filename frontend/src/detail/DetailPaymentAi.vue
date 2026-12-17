<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { PaymentAiUI } from '../payment-ai-ui';
import { Api } from '../api';
import { fmtMoney, toast } from '../workspace/common';
import { sameMoney } from '../workspace/entries';
import { PAY_AI_STATUS } from './helpers';
import type { DetailReopenFn, PaymentAiResultView } from './types';

const props = withDefaults(defineProps<{
  entryId: string;
  readonly?: boolean;
  initialView?: PaymentAiResultView | null;
  initialError?: string;
  onReopen: DetailReopenFn;
}>(), {
  readonly: false,
  initialView: null,
  initialError: '',
});

const loading = ref(!props.initialView && !props.initialError);
const errorMsg = ref(props.initialError);
const view = ref<PaymentAiResultView | null>(props.initialView);
const adopting = ref(false);
const running = ref(false);

const items = computed(() => view.value?.items || []);
const targetLabel = computed(() => (view.value?.compare_to === 'paid' ? '实付' : '发票金额'));
const unsettled = computed(() => items.value.some((item) => ['pending', 'error', 'unrecognized'].includes(item.status)));
const canAdopt = computed(() => (
  !props.readonly
  && !!view.value?.settled
  && !sameMoney(view.value?.paid || '', view.value?.recognized_total ?? '')
));
const canRun = computed(() => !props.readonly && !!view.value?.available && unsettled.value);

async function load(): Promise<void> {
  if (props.initialView || props.initialError) return;
  loading.value = true;
  errorMsg.value = '';
  try {
    view.value = await Api.paymentAiResult(props.entryId);
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err);
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void load();
});

async function onAdopt(): Promise<void> {
  if (adopting.value || !view.value) return;
  adopting.value = true;
  try {
    await Api.applyPaymentAiTotal(props.entryId);
    toast(`实付已改为 ${fmtMoney(view.value.recognized_total)}，已记入修改记录`, 'ok');
    await props.onReopen({ relist: true });
  } catch (err) {
    toast((err as Error).message, 'err');
    adopting.value = false;
  }
}

async function onRun(): Promise<void> {
  if (running.value) return;
  running.value = true;
  try {
    const job = await PaymentAiUI.run({ entryIds: [props.entryId] });
    const row = job.entries?.[0];
    toast(
      row?.applied
        ? `已识别，实付填为 ${fmtMoney(row.applied)}`
        : row?.notes?.length
          ? '已识别，有需要核对的地方'
          : '已识别',
      row?.notes?.length ? '' : 'ok',
    );
    await props.onReopen({ relist: true });
  } catch (err) {
    toast((err as Error).message, 'err');
    running.value = false;
  }
}
</script>

<template>
  <div v-if="loading" class="hint">正在读取识别结果…</div>
  <div v-else-if="errorMsg" class="hint warn">{{ errorMsg }}</div>
  <template v-else-if="view">
    <div v-if="items.length > 1" class="hint">多张付款截图按金额累加后与实付比对。</div>
    <table class="ocr-diff-table pay-ai-table">
      <thead>
        <tr>
          <th class="num">#</th>
          <th>截图</th>
          <th class="num">识别金额</th>
          <th>状态</th>
          <th>说明</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(item, index) in items" :key="index">
          <td class="num">{{ index + 1 }}</td>
          <td class="pay-ai-name" :data-tooltip-overflow="item.name">{{ item.name }}</td>
          <td class="num">{{ item.amount ? fmtMoney(item.amount) : '—' }}</td>
          <td><span class="pay-ai-status" :class="item.status">{{ PAY_AI_STATUS[item.status] || item.status }}</span></td>
          <td>{{ item.message || '' }}</td>
        </tr>
      </tbody>
    </table>
    <div v-if="view.recognized_total != null" class="pay-ai-compare">
      <span>识别合计 <b>{{ fmtMoney(view.recognized_total) }}</b></span>
      <span>实付 <b>{{ view.paid ? fmtMoney(view.paid) : '未填' }}</b></span>
      <span>发票金额 <b>{{ view.invoice_total ? fmtMoney(view.invoice_total) : '—' }}</b></span>
      <span v-if="view.mismatch" class="mismatch">识别合计与{{ targetLabel }}不一致</span>
      <span v-else>与{{ targetLabel }}一致</span>
    </div>
    <div v-if="canAdopt || canRun" class="ocr-detail-actions">
      <button v-if="canAdopt" class="btn small" id="dePayAiAdopt" :disabled="adopting" @click="onAdopt">用识别合计作实付</button>
      <button v-if="canRun" class="btn small ghost" id="dePayAiRun" :disabled="running" @click="onRun">识别付款截图</button>
    </div>
  </template>
</template>
