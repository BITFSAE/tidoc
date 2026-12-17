<script setup lang="ts">
import type { OcrSuggestBarState } from './types';

defineProps<{
  state: OcrSuggestBarState;
  onRun: () => void;
}>();
</script>

<template>
  <span class="ocr-suggest-text">当前视图有 {{ state.count }} 张发票尚未用阿里云识别</span>
  <button id="ocrSuggestRun" @click="onRun()" class="btn small">识别全部</button>
</template>
