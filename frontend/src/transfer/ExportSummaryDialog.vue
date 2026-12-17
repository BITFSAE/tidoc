<script setup lang="ts">
import { computed } from 'vue';
import { TITLE_SHORT, fmtMoney } from '../workspace/common';
import type { SummaryResponse } from './types';

const props = defineProps<{
  summary: SummaryResponse;
}>();

const byTitleText = computed(() => {
  const shortMap = TITLE_SHORT as Record<string, string>;
  return Object.entries(props.summary.by_title || {})
    .map(([title, count]) => `${shortMap[title] || title}：${count} 条`)
    .join('　·　') || '未分组';
});

const previewEntries = computed(() => (props.summary.entries || []).slice(0, 12));
const hasMore = computed(() => (props.summary.entries || []).length > 12);
</script>

<template>
  <div>
    <div class="summary-strip">
      <div><span>条目</span><b>{{ summary.count ?? 0 }}</b></div>
      <div><span>合计</span><b>{{ fmtMoney(summary.total) }}</b></div>
      <div><span>抬头</span><b>{{ byTitleText }}</b></div>
    </div>
    <table class="items-table summary-table" style="margin-top:14px">
      <thead>
        <tr>
          <th>#</th>
          <th>发票号</th>
          <th>销售方</th>
          <th style="text-align:right">金额</th>
          <th>状态</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(entry, index) in previewEntries" :key="`${entry.invoice_no || ''}:${index}`">
          <td>{{ index + 1 }}</td>
          <td>{{ entry.invoice_no || '未识别' }}</td>
          <td>{{ entry.seller || '未识别' }}</td>
          <td class="num">{{ fmtMoney(entry.total) }}</td>
          <td>{{ entry.status || '' }}</td>
        </tr>
        <tr v-if="!previewEntries.length">
          <td colspan="5" style="color:var(--ink-soft)">没有可显示的条目</td>
        </tr>
      </tbody>
    </table>
    <div v-if="hasMore" class="hint" style="margin-top:10px">
      这里只预览前 12 条；需要完整表格请使用导出里的“总览 Excel”。
    </div>
  </div>
</template>
