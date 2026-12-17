<script setup lang="ts">
import { computed } from 'vue';
import HubBatchDetailPanel from './HubBatchDetailPanel.vue';
import HubIcon from './HubIcon.vue';
import { hubStore } from './state';
import type { TidocBatch } from './types';

defineProps<{
  onStop: (batch: TidocBatch) => void;
  onSync: (batch: TidocBatch) => void;
  onChanges: (batch: TidocBatch) => void;
  onSettings: (batch: TidocBatch) => void;
  onToggleFilter: (targetState: 'needs_fix' | 'updated') => void;
  onToggleDetail: (batch: TidocBatch) => void;
  onRetryReport: (batch: TidocBatch) => void;
  onRepush: (entryId: string, batch: TidocBatch, button: HTMLButtonElement) => void;
}>();

const snap = computed(() => hubStore.batchBar);

const needsFixTip = computed(() => (
  snap.value.activeFilter === 'needs_fix'
    ? '已筛选「待修改」，再次点击恢复全部审核状态（保留其他筛选）'
    : '筛选当前范围内的待修改条目（保留其他筛选）'
));

const updatedTip = computed(() => (
  snap.value.activeFilter === 'updated'
    ? '已筛选「待复核」，再次点击恢复全部审核状态（保留其他筛选）'
    : '筛选当前范围内的待复核条目（保留其他筛选）'
));

const showChangesBtn = computed(() => {
  const shared = snap.value.shared;
  if (!shared) return false;
  const unavailableOnly = Number(shared.report_counts?.remote_unavailable || 0) > 0
    && Number(shared.conflict_count || 0) === Number(shared.report_counts?.remote_unavailable);
  return !unavailableOnly && (snap.value.status === 'conflict' || Number(shared.conflict_count || 0) > 0);
});

const detailLabel = computed(() => {
  if (snap.value.isExpanded) return '收起明细';
  return snap.value.issueCount > 0 ? `查看明细 (${snap.value.issueCount})` : '同步明细';
});
</script>

<template>
  <template v-if="snap.visible && snap.batch && snap.shared">
    <div class="hub-batch-bar-row">
      <div class="hub-batch-bar-status">
        <span :class="['hub-batch-pill', `is-${snap.status}`]">
          <HubIcon name="cloud" :size="11" />
          <span>{{ snap.label }}</span>
        </span>
        <span v-if="snap.msgText" class="hub-batch-bar-msg">{{ snap.msgText }}</span>
        <span v-if="snap.metaParts.length" class="hub-batch-bar-meta" :title="snap.metaTitle">
          {{ snap.metaParts.join(' · ') }}
        </span>
      </div>
      <div class="hub-batch-bar-actions">
        <button
          v-if="snap.needsFixCount > 0 || snap.activeFilter === 'needs_fix'"
          type="button"
          class="btn small ghost"
          data-hub-needs-fix
          :aria-pressed="snap.activeFilter === 'needs_fix' ? 'true' : 'false'"
          :title="needsFixTip"
          @click="onToggleFilter('needs_fix')"
        >
          待修改 {{ snap.needsFixCount }}
        </button>
        <button
          v-if="snap.updatedCount > 0 || snap.activeFilter === 'updated'"
          type="button"
          class="btn small ghost"
          data-hub-updated
          :aria-pressed="snap.activeFilter === 'updated' ? 'true' : 'false'"
          :title="updatedTip"
          @click="onToggleFilter('updated')"
        >
          待复核 {{ snap.updatedCount }}
        </button>
        <button
          v-if="snap.shared.can_stop"
          type="button"
          class="btn small ghost"
          data-hub-bar-stop
          :disabled="!!snap.shared.stopping"
          @click="onStop(snap.batch)"
        >
          {{ snap.shared.stopping ? '停止中…' : '停止' }}
        </button>
        <button
          v-else-if="snap.shared.can_resume"
          type="button"
          class="btn small primary"
          data-hub-bar-resume
          @click="onSync(snap.batch)"
        >
          继续同步
        </button>
        <button
          v-else-if="snap.status !== 'paused'"
          type="button"
          class="btn small ghost"
          data-hub-bar-sync
          @click="onSync(snap.batch)"
        >
          {{ snap.status === 'error' ? '重试同步' : '立即同步' }}
        </button>
        <button
          v-if="showChangesBtn"
          type="button"
          class="btn small ghost"
          data-hub-bar-changes
          @click="onChanges(snap.batch)"
        >
          核对变化
        </button>
        <button
          v-if="snap.showDetailBtn"
          type="button"
          class="btn small ghost"
          data-hub-bar-detail
          :aria-expanded="snap.isExpanded ? 'true' : 'false'"
          @click="onToggleDetail(snap.batch)"
        >
          {{ detailLabel }}
        </button>
        <button
          type="button"
          class="btn small ghost"
          data-hub-bar-settings
          @click="onSettings(snap.batch)"
        >
          共享设置
        </button>
      </div>
    </div>

    <HubBatchDetailPanel
      v-if="snap.isExpanded"
      :batch="snap.batch"
      :cached-report="snap.cachedReport"
      :can-open-entry="snap.canOpenEntry"
      :on-changes="onChanges"
      :on-settings="onSettings"
      :on-retry-report="onRetryReport"
      :on-repush="onRepush"
    />
  </template>
</template>
