<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue';
import { errorMessage } from './logic';

const props = defineProps<{
  initialName: string;
}>();

const name = ref(props.initialName);
const inputRef = ref<HTMLInputElement | null>(null);
const errorMsg = ref('');
const errorRef = ref<HTMLElement | null>(null);

onMounted(() => {
  inputRef.value?.focus();
  inputRef.value?.select();
});

function setError(error: unknown): void {
  errorMsg.value = errorMessage(error);
  nextTick(() => errorRef.value?.focus());
}

defineExpose({
  getName: () => name.value,
  setError,
});
</script>

<template>
  <div v-if="errorMsg" ref="errorRef" class="schema-errors" tabindex="-1" role="alert">
    {{ errorMsg }}
  </div>
  <label class="form-row">
    副本名称
    <input ref="inputRef" v-model="name" data-copy-name />
  </label>
  <p class="field-help">副本沿用当前的设置，收款信息和个人填写值不会复制。已有条目仍使用原方案。</p>
</template>
