<script setup lang="ts">
import { Api } from '../api';
import { toast } from '../workspace/common';
import { updateState } from '../workspace/state';
import { setUpdateNotice } from '../workspace/startup';

const props = defineProps<{ disabled?: boolean; compact?: boolean }>();
const emit = defineEmits<{ saved: [] }>();

async function change(event: Event) {
  const input = event.target as HTMLInputElement;
  const enabled = input.checked;
  input.checked = !!updateState.betaChannel;
  if (props.disabled || updateState.channelBusy || updateState.betaChannel === null) return;
  updateState.channelBusy = true;
  try {
    const result = await Api.setUpdateChannel(enabled ? 'beta' : 'stable');
    updateState.betaChannel = result.channel === 'beta';
    setUpdateNotice(null);
    toast(updateState.betaChannel ? '已开启测试版更新，测试版可能存在稳定性问题。' : '已改为只接收正式版', 'ok');
    emit('saved');
  } catch (error) {
    toast('未能保存更新设置，请重试。' + (error instanceof Error ? error.message : String(error)), 'err');
  } finally {
    updateState.channelBusy = false;
  }
}
</script>

<template>
  <label class="switch-line">
    <b v-if="compact">接收测试版更新</b>
    <input
      :id="compact ? 'updateBetaChannel' : 'setBetaChannel'"
      type="checkbox"
      role="switch"
      aria-label="接收测试版更新"
      :checked="updateState.betaChannel === true"
      :disabled="disabled || updateState.channelBusy || updateState.betaChannel === null"
      @change="change"
    />
    <span v-if="!compact">{{ updateState.betaChannel ? '已开启' : '已关闭' }}</span>
  </label>
</template>
