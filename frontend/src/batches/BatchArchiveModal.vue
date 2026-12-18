<script setup lang="ts">
import { computed } from 'vue';
import type { BatchLike } from './types';
import { fmtMoney } from '../workspace/common';

const props = defineProps<{
  batch: BatchLike;
}>();

const count = computed(() => Number(props.batch.stats?.count || 0));
const incomplete = computed(() => Number(props.batch.stats?.incomplete || 0));
const totalText = computed(() => fmtMoney(props.batch.stats?.total || 0));
</script>

<template>
  <div class="archive-confirm">
    <div class="archive-confirm-summary">
      <b>{{ batch.name }}</b>
      <span>{{ count }} 条 · {{ totalText }}{{ incomplete ? ` · 缺 ${incomplete}` : ' · 材料齐备' }}</span>
    </div>
    <div v-if="incomplete" class="archive-confirm-warning">仍有 {{ incomplete }} 个条目材料未齐</div>
    <div v-if="batch.note" class="archive-confirm-note"><b>批次备注</b><span>{{ batch.note }}</span></div>
  </div>
</template>
