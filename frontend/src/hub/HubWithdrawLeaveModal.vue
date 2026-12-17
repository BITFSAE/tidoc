<script setup lang="ts">
import { computed } from 'vue';
import type { TidocEntry } from './types';

const props = defineProps<{
  leavingEntries: TidocEntry[];
  actionLabel: string;
  targetIsShared: boolean;
  hasLockedAdmin: boolean;
  dialogState: { statusText: string };
}>();

const previewItems = computed(() =>
  props.leavingEntries.slice(0, 5).map((entry) => ({
    id: entry.id,
    title: [entry.seller, entry.invoice_no].filter(Boolean).join(' · ') || '未命名条目',
    space: entry.hub?.space_name ? `（${entry.hub.space_name}）` : '',
  })),
);

const extraCount = computed(() => Math.max(0, props.leavingEntries.length - 5));
</script>

<template>
  <div class="hub-push-dialog">
    <p>
      以下 <b>{{ leavingEntries.length }}</b> 条已上传到共享区，{{ actionLabel }}后将同时从原共享批次撤回（其他人将不再看到）。
    </p>
    <p v-if="targetIsShared" class="hub-inline-note">
      移入目标批次后，需同步目标批次才会向团队提供这些条目。
    </p>
    <p v-if="hasLockedAdmin" class="hub-inline-note">
      其中包含「已审核」条目，管理员撤回后将一并解除锁定。
    </p>
    <ul class="diagnostic-list">
      <li v-for="item in previewItems" :key="item.id">
        <b>{{ item.title }}</b>{{ item.space }}
      </li>
      <li v-if="extraCount > 0" class="hub-inline-note">另有 {{ extraCount }} 条…</li>
    </ul>
    <div id="hubLeaveWithdrawStatus" role="status">{{ dialogState.statusText }}</div>
  </div>
</template>
