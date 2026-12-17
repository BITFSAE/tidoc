<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Api } from '../api';
import { fmtMoney } from '../app';
import {
  REVIEW_LABELS,
  type ApiError,
  type HubSpace,
  type HubSpaceEntry,
} from './types';

const props = defineProps<{
  space: HubSpace;
  onLoadingChange?: (loading: boolean) => void;
}>();

const searchQuery = ref('');
const entries = ref<HubSpaceEntry[]>([]);
const loading = ref(true);
const errorMsg = ref('');

const filteredRows = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return entries.value.filter((entry) =>
    [entry.invoice_no, entry.seller, entry.title, entry.owner_name].some((value) =>
      String(value || '').toLowerCase().includes(q),
    ),
  );
});

const statusText = computed(() => {
  if (loading.value) return '正在读取共享条目…';
  if (errorMsg.value) return '读取共享条目失败。点击「刷新」重试。';
  if (!entries.value.length) return '这个共享批次暂无可查看的条目。';
  const q = searchQuery.value.trim();
  return q
    ? `显示 ${filteredRows.value.length} / ${entries.value.length} 条`
    : `共 ${entries.value.length} 条`;
});

async function load(): Promise<void> {
  loading.value = true;
  errorMsg.value = '';
  props.onLoadingChange?.(true);
  entries.value = [];
  try {
    const res = await Api.hubListSpaceEntries(props.space.id);
    entries.value = res.entries || [];
  } catch (e) {
    errorMsg.value = (e as ApiError).message || '读取失败';
  } finally {
    loading.value = false;
    props.onLoadingChange?.(false);
  }
}

onMounted(() => {
  void load();
});

defineExpose({ load });
</script>

<template>
  <div>
    <div class="form-row">
      <label for="hubEntrySearch">搜索条目</label>
      <input
        id="hubEntrySearch"
        v-model="searchQuery"
        type="search"
        placeholder="发票号码、销售方、抬头或报账人"
        :disabled="loading || !entries.length"
      />
    </div>
    <div class="hub-entry-meta" role="status">{{ statusText }}</div>
    <div class="hub-entry-results">
      <template v-if="errorMsg">{{ errorMsg }}</template>
      <template v-else-if="filteredRows.length">
        <table class="items-table hub-entry-table" aria-label="共享条目">
          <thead>
            <tr>
              <th scope="col">发票</th>
              <th scope="col">报账人</th>
              <th scope="col">金额</th>
              <th scope="col">状态</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(entry, idx) in filteredRows" :key="entry.id || idx">
              <td>
                <b>{{ entry.seller || entry.title || '未命名条目' }}</b>
                <div v-if="entry.invoice_no" class="hub-entry-meta">{{ entry.invoice_no }}</div>
              </td>
              <td>{{ entry.owner_name || '—' }}</td>
              <td class="num">{{ fmtMoney(entry.total) }}</td>
              <td>
                <span :class="['badge', `hub-${(entry.review_state || '').replace('_', '-')}`]">
                  {{ REVIEW_LABELS[entry.review_state || ''] || '—' }}
                </span>
                <div v-if="entry.review_note" class="hub-entry-meta">{{ entry.review_note }}</div>
              </td>
            </tr>
          </tbody>
        </table>
      </template>
      <p v-else-if="!loading && entries.length" class="hub-inline-note">没有匹配的条目。</p>
    </div>
  </div>
</template>
