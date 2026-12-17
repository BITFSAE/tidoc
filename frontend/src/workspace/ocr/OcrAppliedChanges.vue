<script setup lang="ts">
import { computed } from 'vue';
import { OCR_FIELD_LABEL, fmtMoney } from '../common';
import OcrItemsMiniTable from './OcrItemsMiniTable.vue';
import type { OcrAppliedChanges } from './types';

const props = defineProps<{
  changes?: OcrAppliedChanges | null;
}>();

const fields = computed(() => props.changes?.fields || []);
const itemChange = computed(() => props.changes?.items || null);
const hasChanges = computed(() => Boolean(props.changes && (fields.value.length || itemChange.value)));

const historicalCorrection = computed(() => (
  Boolean(props.changes?.inferred_from_legacy) || fields.value.some((row) => row.action === 'autofix')
));
const beforeLabel = computed(() => (historicalCorrection.value ? '变动前' : '补齐前'));
const afterLabel = computed(() => (historicalCorrection.value ? '变动后' : '补齐后'));
const totalCount = computed(() => fields.value.length + (itemChange.value ? 1 : 0));

function formatValue(field: string, value: string | number | null | undefined): string {
  if (value === '') return '—';
  if (field === 'total') return fmtMoney(value);
  return String(value ?? '');
}
</script>

<template>
  <details v-if="hasChanges" class="ocr-applied-log" open>
    <summary>{{ historicalCorrection ? '历史自动改动' : '本次自动补齐' }} {{ totalCount }} 项</summary>
    <div class="ocr-applied-log-body">
      <div v-if="changes?.inferred_from_legacy" class="hint">
        早期识别记录未直接保存变动前明细，以下原值由原发票重新读取。
      </div>
      <table v-if="fields.length" class="ocr-diff-table">
        <thead>
          <tr>
            <th>字段</th>
            <th>{{ beforeLabel }}</th>
            <th>{{ afterLabel }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, idx) in fields" :key="row.field + ':' + idx">
            <td>{{ row.label || OCR_FIELD_LABEL[row.field] || row.field }}</td>
            <td>{{ formatValue(row.field, row.before) }}</td>
            <td class="ocr-ocr-col">{{ formatValue(row.field, row.after) }}</td>
          </tr>
        </tbody>
      </table>
      <div v-if="itemChange" class="ocr-compare">
        <div>
          <div class="ocr-compare-title">{{ beforeLabel }}明细</div>
          <OcrItemsMiniTable :items="itemChange.before" />
        </div>
        <div>
          <div class="ocr-compare-title">{{ afterLabel }}明细</div>
          <OcrItemsMiniTable :items="itemChange.after" />
        </div>
      </div>
    </div>
  </details>
</template>
