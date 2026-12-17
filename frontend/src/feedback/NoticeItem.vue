<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { dismiss, type Notice } from './notifications';

const props = defineProps<{ item: Notice }>();
const open = ref(false);
const leaving = ref(false);
let remaining = props.item.duration;
let startedAt = 0;
let timer = 0;
let frame = 0;

function resume() {
  if (remaining == null || leaving.value) return;
  window.clearTimeout(timer);
  startedAt = Date.now();
  timer = window.setTimeout(() => {
    leaving.value = true;
    timer = window.setTimeout(() => dismiss(props.item.id), 200);
  }, Math.max(200, remaining));
}

function pause() {
  if (remaining == null || leaving.value) return;
  window.clearTimeout(timer);
  remaining = Math.max(400, remaining - (Date.now() - startedAt));
}

function cancel() {
  const item = props.item;
  if (item.cancelling || !item.cancel) return;
  item.cancelling = true;
  item.cancel();
}

onMounted(() => {
  frame = requestAnimationFrame(() => { open.value = true; });
  resume();
});
onUnmounted(() => {
  cancelAnimationFrame(frame);
  window.clearTimeout(timer);
});
</script>

<template>
  <div class="toast" :class="[item.kind, { 'is-leaving': leaving, 'has-meter': item.progress }]"
       :role="item.kind === 'err' ? 'alert' : 'status'" aria-atomic="true"
       :data-state="open ? 'open' : undefined" @pointerenter="pause" @pointerleave="resume">
    <template v-if="item.duration == null">
      <span class="task-spinner" aria-hidden="true"></span>
      <span data-task-progress>{{ item.text }}</span>
      <progress v-if="item.progress" class="task-meter" aria-label="识别进度"
                :max="item.progress.total" :value="item.progress.done"></progress>
      <button v-if="item.cancel" type="button" class="toast-action" data-task-cancel
              title="取消后软件不再等待结果；已发出的请求会在后台结束，取回的文件会被丢弃。"
              :disabled="item.cancelling" @click="cancel">{{ item.cancelling ? '正在取消…' : '取消' }}</button>
    </template>
    <template v-else>{{ item.text }}</template>
  </div>
</template>
