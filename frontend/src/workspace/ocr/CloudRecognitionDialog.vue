<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { PaymentAiUI, type PaymentAiConfig } from '../../payment-ai-ui';
import type {
  CloudRecognitionSelection,
  OcrPreviewEntry,
  OcrStatus,
  PaymentRecognitionPreview,
} from './types';

const props = defineProps<{
  entries: OcrPreviewEntry[];
  status: OcrStatus;
  invoiceAllowed: boolean;
  payment: PaymentRecognitionPreview;
  paymentAi: PaymentAiConfig;
  idsCount: number;
  onOpenSettings: () => void;
  onInstallOcr: () => void;
  onOpenQuota: () => void;
  onCanRunChange: (canRun: boolean) => void;
}>();

const invoiceReady = computed(() => Boolean(
  props.status.available && props.status.credentials_configured && props.invoiceAllowed,
));
const paymentReady = computed(() => Boolean(props.paymentAi.available));

const railwayCount = computed(() => props.entries.filter((it) => it.is_railway).length);
const withPdf = computed(() => props.entries.filter((it) => it.has_invoice_pdf && !it.is_railway));
const xmlCount = computed(() => withPdf.value.filter((it) => it.has_invoice_xml).length);
const existingCount = computed(() => withPdf.value.filter((it) => it.existing_current_result).length);
const canSkipExisting = computed(() => props.idsCount > 1 && existingCount.value > 0);
const noPdfCount = computed(() => props.entries.filter((it) => !it.has_invoice_pdf).length);
// 只剩已识别过的发票时默认不勾，避免顺手点「开始识别」重复计费。
const invoiceFresh = computed(() => withPdf.value.length - existingCount.value);

const invoiceEnabled = computed(() => invoiceReady.value && withPdf.value.length > 0);
const paymentEnabled = computed(() => paymentReady.value && Boolean(props.payment.pending));

const cloudInvoice = ref(
  invoiceReady.value
  && invoiceFresh.value > 0
  && !(paymentReady.value && props.payment.pending),
);
const cloudPayment = ref(paymentEnabled.value);
const skipExisting = ref(true);
const includeXml = ref(false);

const cloudInvoiceRef = ref<HTMLInputElement | null>(null);
const cloudPaymentRef = ref<HTMLInputElement | null>(null);
const skipExistingRef = ref<HTMLInputElement | null>(null);
const includeXmlRef = ref<HTMLInputElement | null>(null);

const invoiceNote = computed(() => {
  if (invoiceReady.value) {
    if (!withPdf.value.length) return '所选条目没有发票 PDF';
    if (!invoiceFresh.value) return `${withPdf.value.length} 张都已识别过，再识别会重复计费`;
    return `${invoiceFresh.value} 张未识别${existingCount.value ? ` · ${existingCount.value} 张已识别过` : ''}`;
  }
  if (!props.invoiceAllowed) return '方案未开启发票云识别';
  if (!props.status.available) {
    return props.status.needs_repair ? 'OCR 识别组件需要修复' : '需先安装 OCR 识别组件';
  }
  return '未填写阿里云 AccessKey';
});

const showInstallBtn = computed(() => (
  !invoiceReady.value && props.invoiceAllowed && !props.status.available
));

const railwaySkipNote = computed(() => (
  railwayCount.value ? ` · ${railwayCount.value} 张铁路客票无需发票云识别` : ''
));

const paymentNote = computed(() => {
  if (!paymentReady.value) return '未填写 AI 识别 Key';
  if (!props.payment.total) return '所选条目没有付款截图';
  if (props.payment.pending) {
    return `${props.payment.pending} 张待识别${props.payment.current ? ` · ${props.payment.current} 张已识别` : ''}`;
  }
  return `${props.payment.current} 张都已识别`;
});

const eligibleEntries = computed(() => (
  withPdf.value.filter((it) => (
    (includeXml.value || !it.has_invoice_xml)
    && (!skipExisting.value || !it.existing_current_result)
  ))
));

const invoiceCount = computed(() => eligibleEntries.value.length);
const callCount = computed(() => (
  eligibleEntries.value.reduce((sum, item) => sum + Math.max(1, Number(item.page_count) || 1), 0)
));

const paymentEstimateText = computed(() => {
  const pending = props.payment.pending || 0;
  const est = props.paymentAi.estimated_per_100 == null
    ? null
    : props.paymentAi.estimated_per_100 * pending / 100;
  return `付款截图：识别 ${pending} 张 · ${props.paymentAi.pricing?.period || ''}时段预计 ${PaymentAiUI.money(est)} · 能确定的金额会直接填入实付`;
});

watch(
  [cloudInvoice, cloudPayment],
  ([inv, pay]) => {
    props.onCanRunChange(inv || pay);
  },
  { immediate: true, flush: 'sync' },
);

function getSelection(): CloudRecognitionSelection {
  const runInvoice = Boolean(cloudInvoiceRef.value?.checked ?? cloudInvoice.value);
  const runPayment = Boolean(cloudPaymentRef.value?.checked ?? cloudPayment.value);
  const useXml = Boolean(includeXmlRef.value?.checked ?? includeXml.value);
  const useSkip = canSkipExisting.value
    ? Boolean(skipExistingRef.value?.checked ?? skipExisting.value)
    : false;
  const targets = runInvoice
    ? withPdf.value
      .filter((it) => (useXml || !it.has_invoice_xml) && (!useSkip || !it.existing_current_result))
      .map((it) => it.entry_id)
    : [];
  return {
    runInvoice,
    runPayment,
    includeXml: useXml,
    skipExisting: useSkip,
    targets,
  };
}

defineExpose({ getSelection });
</script>

<template>
  <div class="recognition-choice-list">
    <label class="recognition-choice" :class="{ disabled: !invoiceEnabled }">
      <input
        id="cloudInvoice"
        ref="cloudInvoiceRef"
        v-model="cloudInvoice"
        type="checkbox"
        :disabled="!invoiceEnabled"
      />
      <span>
        <b>发票 · 阿里云 OCR</b>
        <small>
          {{ invoiceNote }}<template v-if="showInstallBtn"> <button
            id="cloudInstallOcr"
            class="link-btn"
            type="button"
            @click.prevent="onInstallOcr"
          >{{ status.needs_repair ? '修复组件' : '安装组件' }}</button></template>{{ railwaySkipNote }}
        </small>
      </span>
    </label>

    <label class="recognition-choice" :class="{ disabled: !paymentEnabled }">
      <input
        id="cloudPayment"
        ref="cloudPaymentRef"
        v-model="cloudPayment"
        type="checkbox"
        :disabled="!paymentEnabled"
      />
      <span>
        <b>付款截图 · AI</b>
        <small>{{ paymentNote }}</small>
      </span>
    </label>
  </div>

  <div id="cloudInvoiceOptions" class="cloud-estimate" :hidden="!cloudInvoice">
    <div>
      发票：识别 <b id="ocrInvoiceCount">{{ invoiceCount }}</b> 张，调用 <b id="ocrCallCount">{{ callCount }}</b> 次 · 阿里云每月有免费额度，超出按量计费
      <button id="ocrQuotaLink" type="button" class="link-btn" @click="onOpenQuota">查看额度</button>
    </div>
    <label v-if="canSkipExisting" class="chk">
      <input id="ocrSkipExisting" ref="skipExistingRef" v-model="skipExisting" type="checkbox" />
      跳过已识别过的 {{ existingCount }} 条
    </label>
    <label v-if="xmlCount" class="chk">
      <input id="ocrIncludeXml" ref="includeXmlRef" v-model="includeXml" type="checkbox" />
      包含已有 XML 的 {{ xmlCount }} 条（仅作比对，同样计费）
    </label>
    <div v-if="noPdfCount" class="bindle-inline-note">{{ noPdfCount }} 条无发票 PDF，将自动跳过</div>
  </div>

  <div id="cloudPaymentEstimate" class="cloud-estimate" :hidden="!cloudPayment">
    {{ paymentEstimateText }}
  </div>

  <div class="cloud-settings-line">
    Key 和费用在「设置 › 开发者选项」
    <button id="cloudSettings" type="button" class="link-btn" @click="onOpenSettings">打开设置</button>
  </div>
</template>
