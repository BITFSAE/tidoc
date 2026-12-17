<script setup lang="ts">
import { fmtMoney } from '../app';
import type { BindleLineDifference } from './types';

const props = defineProps<{
  differences: BindleLineDifference[];
  incomingLabel: string;
}>();

function valueText(field: string, value: string | number | null | undefined): string {
  if (!value) return '空';
  return field === 'total' || field === 'unit_price' ? fmtMoney(value) : String(value);
}

function rowTitle(row: BindleLineDifference): string {
  const rows = row.local_row === row.incoming_row
    ? `第 ${row.local_row} 行`
    : [
        row.local_row ? `本机第 ${row.local_row} 行` : '',
        row.incoming_row ? `${props.incomingLabel}第 ${row.incoming_row} 行` : '',
      ].filter(Boolean).join(' / ');
  return row.name ? `${rows} · ${row.name}` : rows;
}
</script>

<template>
  <table class="items-table bindle-line-diff" aria-label="发票明细差异">
    <thead>
      <tr>
        <th scope="col">字段</th>
        <th scope="col">本机</th>
        <th scope="col">{{ incomingLabel }}</th>
      </tr>
    </thead>
    <tbody v-for="(row, rowIdx) in differences" :key="rowIdx">
      <tr class="bindle-line-diff-heading">
        <th scope="rowgroup" colspan="3">{{ rowTitle(row) }}</th>
      </tr>
      <tr v-for="(change, changeIdx) in row.fields" :key="changeIdx">
        <th scope="row">{{ change.label }}</th>
        <td>{{ row.local_row ? valueText(change.field, change.local) : '无此行' }}</td>
        <td>{{ row.incoming_row ? valueText(change.field, change.incoming) : '无此行' }}</td>
      </tr>
    </tbody>
  </table>
</template>
