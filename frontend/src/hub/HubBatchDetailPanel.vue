<script setup lang="ts">
import { computed } from 'vue';
import { fmtMoney, openEntryDetail } from '../app';
import {
  REPORT_STATUS_META,
  type HubSyncReport,
  type HubSyncReportItem,
  type TidocBatch,
} from './types';

const props = defineProps<{
  batch: TidocBatch;
  cachedReport: HubSyncReport | null;
  canOpenEntry: boolean;
  onChanges: (batch: TidocBatch) => void;
  onSettings: (batch: TidocBatch) => void;
  onRetryReport: (batch: TidocBatch) => void;
  onRepush: (entryId: string, batch: TidocBatch, button: HTMLButtonElement) => void;
}>();

const summaryChips = computed(() => {
  const report = props.cachedReport;
  if (!report || report.error) return [];
  const items = report.items || [];
  if (!items.length) return [];
  const counts = report.counts || {};
  const list: Array<{ key: string; cls: string; text: string }> = [];
  if (counts.pushed) list.push({ key: 'pushed', cls: 'is-ok', text: `已上传 ${counts.pushed}` });
  if (counts.pulled) list.push({ key: 'pulled', cls: 'is-ok', text: `拉取 ${counts.pulled}` });
  if (counts.status_updated) list.push({ key: 'status_updated', cls: 'is-ok', text: `审核状态 ${counts.status_updated}` });
  if (counts.unchanged) list.push({ key: 'unchanged', cls: '', text: `已是最新 ${counts.unchanged}` });
  if (counts.conflict) list.push({ key: 'conflict', cls: 'is-warn', text: `冲突 ${counts.conflict}` });
  if (counts.locked) list.push({ key: 'locked', cls: 'is-warn', text: `已审核锁定 ${counts.locked}` });
  if (counts.duplicate) list.push({ key: 'duplicate', cls: 'is-error', text: `重复发票 ${counts.duplicate}` });
  if (counts.other_space) list.push({ key: 'other_space', cls: 'is-warn', text: `关联其他批次 ${counts.other_space}` });
  if (counts.remote_unavailable) list.push({ key: 'remote_unavailable', cls: 'is-warn', text: `无法读取 ${counts.remote_unavailable}` });
  if (counts.stopped) list.push({ key: 'stopped', cls: 'is-warn', text: `已停止 ${counts.stopped}` });
  if (counts.pending) list.push({ key: 'pending', cls: '', text: `未处理 ${counts.pending}` });
  if (counts.error) list.push({ key: 'error', cls: 'is-error', text: `失败 ${counts.error}` });
  return list;
});

const reportItems = computed(() => props.cachedReport?.items || []);

function itemMeta(item: HubSyncReportItem): { label: string; tone: string } {
  return REPORT_STATUS_META[item.status || ''] || { label: item.status || '提示', tone: 'muted' };
}

function itemTitle(item: HubSyncReportItem): string {
  return item.seller || item.title || '未命名条目';
}

function formatReportMoney(val: number | string | null | undefined): string {
  if (val === '' || val === null || val === undefined) return '';
  return typeof fmtMoney === 'function' ? fmtMoney(val) : String(val);
}

function itemSubParts(item: HubSyncReportItem): string {
  return [item.invoice_no, formatReportMoney(item.total)].filter(Boolean).join(' · ');
}

function canRepushItem(item: HubSyncReportItem): boolean {
  return !!item.entry_id && ['conflict', 'error', 'stopped', 'pending'].includes(item.status || '');
}

function handleOpenEntry(entryId?: string): void {
  if (entryId && typeof openEntryDetail === 'function') {
    void openEntryDetail(entryId);
  }
}

function handleRepushClick(entryId: string | undefined, ev: MouseEvent): void {
  if (!entryId) return;
  props.onRepush(entryId, props.batch, ev.currentTarget as HTMLButtonElement);
}
</script>

<template>
  <div class="hub-batch-detail">
    <template v-if="!cachedReport">
      <span class="hub-batch-detail-empty">正在读取明细…</span>
    </template>
    <template v-else-if="cachedReport.error">
      <span class="hub-batch-detail-empty">
        {{ cachedReport.message || '读取同步明细失败' }}
        <button type="button" class="link-btn" data-hub-report-retry @click="onRetryReport(batch)">重试</button>
      </span>
    </template>
    <template v-else>
      <div v-if="summaryChips.length" class="hub-batch-detail-summary">
        <span
          v-for="chip in summaryChips"
          :key="chip.key"
          :class="['hub-batch-detail-chip', chip.cls]"
        >
          {{ chip.text }}
        </span>
      </div>
      <div v-if="reportItems.length" class="hub-batch-detail-list">
        <div
          v-for="(item, idx) in reportItems"
          :key="item.entry_id || `${idx}-${item.invoice_no || ''}`"
          class="hub-batch-detail-row"
        >
          <div class="hub-batch-detail-entry">
            <b :title="itemTitle(item)">{{ itemTitle(item) }}</b>
            <span v-if="itemSubParts(item)" :title="itemSubParts(item)">{{ itemSubParts(item) }}</span>
          </div>
          <div class="hub-batch-detail-reason">
            <span :class="['badge', `hub-report-${itemMeta(item).tone}`]">{{ itemMeta(item).label }}</span>
            <span class="hub-batch-detail-reason-text">{{ item.message || '' }}</span>
          </div>
          <div class="hub-batch-detail-row-actions">
            <button
              v-if="item.entry_id && canOpenEntry"
              type="button"
              class="link-btn"
              :data-hub-report-open="item.entry_id"
              @click="handleOpenEntry(item.entry_id)"
            >
              查看条目
            </button>
            <button
              v-if="item.status === 'pull_conflict'"
              type="button"
              class="link-btn"
              data-hub-report-changes
              @click="onChanges(batch)"
            >
              核对合并
            </button>
            <button
              v-else-if="item.status === 'other_space'"
              type="button"
              class="link-btn"
              data-hub-report-settings
              @click="onSettings(batch)"
            >
              解除旧关联
            </button>
            <button
              v-else-if="canRepushItem(item)"
              type="button"
              class="link-btn"
              :data-hub-report-push="item.entry_id"
              @click="handleRepushClick(item.entry_id, $event)"
            >
              单独重传
            </button>
          </div>
        </div>
      </div>
      <div v-else class="hub-batch-detail-empty">
        {{ cachedReport.unchanged_count ? `共 ${cachedReport.unchanged_count} 条，均已是最新` : '暂无变动记录' }}
      </div>
    </template>
  </div>
</template>
