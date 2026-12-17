<script setup lang="ts">
import type { ArchivedMatchBarModel } from './types';

defineProps<{
  model: ArchivedMatchBarModel;
  onJump: (mode: 'keep' | 'clear') => void;
}>();
</script>

<template>
  <div :class="['archived-match-bar', { 'in-empty': model.inEmpty }]">
    <template v-if="model.mode === 'keep'">
      <span>已归档中还有 <b>{{ model.count }}</b> 条匹配</span>
      <button type="button" class="link-btn" data-jump-archived="keep" @click="onJump('keep')">查看已归档</button>
    </template>
    <template v-else>
      <span>已归档中有 <b>{{ model.count }}</b> 条匹配「{{ model.keyword }}」（被当前筛选隐藏）</span>
      <button type="button" class="link-btn" data-jump-archived="clear" @click="onJump('clear')">清空筛选并查看已归档</button>
    </template>
  </div>
</template>
