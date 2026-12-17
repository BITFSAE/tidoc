<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ReparseSelection } from './types';

const props = defineProps<{
  total: number;
  pending: number;
  current: number;
  newer: number;
  showCloudHint: boolean;
}>();

const recognizeInvoice = ref(Boolean(props.pending || props.newer));
const forceNewer = ref(false);
const invoiceInputRef = ref<HTMLInputElement | null>(null);
const newerInputRef = ref<HTMLInputElement | null>(null);

const invoiceSummary = computed(() => {
  if (!props.total) return '所选条目没有发票文件';
  return `${props.pending} 张待识别${props.current ? `，${props.current} 张已处理` : ''}${props.newer ? `，${props.newer} 张由更新方法处理，默认跳过` : ''}`;
});

function getSelection(): ReparseSelection {
  return {
    recognizeInvoice: Boolean(invoiceInputRef.value?.checked ?? recognizeInvoice.value),
    forceNewer: props.newer > 0 ? Boolean(newerInputRef.value?.checked ?? forceNewer.value) : false,
  };
}

defineExpose({ getSelection });
</script>

<template>
  <div class="recognition-choice-list">
    <label class="recognition-choice" :class="{ disabled: !total }">
      <input
        id="recognizeInvoice"
        ref="invoiceInputRef"
        v-model="recognizeInvoice"
        type="checkbox"
        :disabled="!total"
      />
      <span>
        <b>发票</b>
        <small>{{ invoiceSummary }}</small>
      </span>
    </label>
  </div>

  <template v-if="newer">
    <p class="hint">部分结果来自更新的识别方法，建议先检查软件更新。</p>
    <label class="recognition-choice">
      <input id="recognizeNewer" ref="newerInputRef" v-model="forceNewer" type="checkbox" />
      <span>仍用本机方法重新识别这 {{ newer }} 张发票</span>
    </label>
  </template>

  <div class="cloud-settings-line">
    在本机重新读取发票文件，不联网、不计费。{{ showCloudHint ? '付款截图请用「云识别」识别。' : '' }}
  </div>
</template>
