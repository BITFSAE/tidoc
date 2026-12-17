<script setup lang="ts">
import type { HubWithdrawnLocalItem } from './types';

defineProps<{
  withdrawn: HubWithdrawnLocalItem[];
}>();
</script>

<template>
  <div>
    <div class="bindle-integrity-warning hub-withdrawn-banner">
      <b>有 {{ withdrawn.length }} 条本机已拉取条目在共享区被撤回</b>
      <span>以下条目已被提交人撤回（本机记录会保留，不会被自动删除）：</span>
    </div>
    <ul class="diagnostic-list">
      <li v-for="(w, idx) in withdrawn" :key="idx">
        <b>{{ w.owner_name || '成员' }}</b> · {{ w.invoice_no || w.seller || '未命名' }}
      </li>
    </ul>
  </div>
</template>
