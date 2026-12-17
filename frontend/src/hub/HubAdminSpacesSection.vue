<script setup lang="ts">
import { Api } from '../api';
import { toast } from '../app';
import { SPACE_STATUS_LABELS, type ApiError, type HubSpace } from './types';

const props = defineProps<{
  spaces: HubSpace[];
  open: boolean;
  onToggle: (ev: Event) => void;
  onReload: () => Promise<void>;
}>();

async function handleSpaceStatus(sp: HubSpace, nextStatus: string): Promise<void> {
  try {
    await Api.hubUpdateSpace(sp.id, { status: nextStatus });
    await props.onReload();
  } catch (e) {
    toast((e as ApiError).message, 'err');
  }
}
</script>

<template>
  <details
    class="detail-section minor-section"
    data-hub-section="spaces"
    :open="open"
    @toggle="onToggle"
  >
    <summary>共享批次（{{ spaces.length }}）</summary>
    <div class="hub-admin-list">
      <template v-if="spaces.length">
        <div v-for="sp in spaces" :key="sp.id" class="hub-admin-row">
          <div>
            <b>{{ sp.name }}</b>
            <span class="hub-inline-note">
              {{ SPACE_STATUS_LABELS[sp.status] || sp.status }} · {{ Number(sp.entry_count || 0) }} 条
            </span>
          </div>
          <div class="hub-inline-btns">
            <button
              v-if="sp.status === 'active'"
              type="button"
              class="btn small ghost"
              :data-space-status="sp.id"
              data-next="closed"
              @click="handleSpaceStatus(sp, 'closed')"
            >
              截止
            </button>
            <button
              v-else
              type="button"
              class="btn small ghost"
              :data-space-status="sp.id"
              data-next="active"
              @click="handleSpaceStatus(sp, 'active')"
            >
              重新开放
            </button>
            <button
              v-if="sp.status !== 'archived'"
              type="button"
              class="btn small ghost"
              :data-space-status="sp.id"
              data-next="archived"
              @click="handleSpaceStatus(sp, 'archived')"
            >
              归档
            </button>
          </div>
        </div>
      </template>
      <div v-else class="hub-inline-note">暂无共享批次</div>
    </div>
  </details>
</template>
