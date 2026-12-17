<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { errorMessage } from './logic';
import type { BitfsaeRecoveryState } from './types';

const props = defineProps<{
  recovery: BitfsaeRecoveryState;
}>();

const optOut = ref(false);
const errorMsg = ref('');
const errorRef = ref<HTMLElement | null>(null);

const summaryText = computed(() => {
  if (!props.recovery.is_default_bitfsae) {
    return `当前默认报账方案为「${props.recovery.current_scheme_name || '其他方案'}」。`;
  }
  return '检测到仍有历史方案或未关联方案的在办条目。';
});

const items = computed(() => {
  const list: string[] = [];
  if (!props.recovery.is_default_bitfsae) {
    list.push(`将「${props.recovery.target_scheme_name || 'BITFSAE 车队报账'}」设为默认方案。`);
  }
  const activeEntries = Number(props.recovery.active_entry_count || 0);
  const activeBatches = Number(props.recovery.active_batch_count || 0);
  if (activeEntries > 0 || activeBatches > 0) {
    const counts: string[] = [];
    if (activeEntries > 0) counts.push(`${activeEntries} 条在办条目`);
    if (activeBatches > 0) counts.push(`${activeBatches} 个在办批次`);
    list.push(`将 ${counts.join('、')} 切换到该方案（已归档批次不变）。`);
  }
  list.push('保留已填收款信息。');
  if (props.recovery.is_legacy_default) {
    list.push('原「原有报账方案」停用保留，可在方案管理中查看。');
  }
  return list;
});

function setError(error: unknown): void {
  errorMsg.value = errorMessage(error);
  nextTick(() => errorRef.value?.focus());
}

defineExpose({
  isOptOut: () => optOut.value,
  setError,
});
</script>

<template>
  <div v-if="errorMsg" ref="errorRef" class="schema-errors" tabindex="-1" role="alert">
    {{ errorMsg }}
  </div>
  <p>{{ summaryText }}</p>
  <ul class="diagnostic-list">
    <li v-for="(text, index) in items" :key="index">{{ text }}</li>
  </ul>
  <p class="hint">车队报账建议切换；非车队用户可保持当前方案。</p>
  <label class="hub-inline-check">
    <input id="bitfsaeRecoveryOptOut" v-model="optOut" type="checkbox" />
    保持当前方案，后续更新不再提醒
  </label>
</template>
