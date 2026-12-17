<script setup lang="ts">
import { computed } from 'vue';
import { fmtMoney } from '../common';
import { ocrItemValueSame } from '../ocr';
import type { OcrItemLike } from './types';

const props = withDefaults(defineProps<{
  items?: OcrItemLike[] | null;
  compareItems?: OcrItemLike[] | null;
}>(), {
  items: () => [],
  compareItems: null,
});

const comparing = computed(() => Array.isArray(props.compareItems));

interface CellView {
  text: string;
  num: boolean;
  diff: boolean;
}

interface RowView {
  cells: CellView[];
}

function makeCell(value: unknown, field: string, other: unknown, hasOther: boolean): CellView {
  const diff = hasOther && !ocrItemValueSame(field, value, other);
  return {
    text: field === 'total' ? fmtMoney(value) : String(value || '—'),
    num: field === 'quantity' || field === 'total',
    diff,
  };
}

const rows = computed<RowView[]>(() => {
  const hasOther = comparing.value;
  const compare = props.compareItems || [];
  return (props.items || []).map((item, index) => {
    const other: OcrItemLike | null = hasOther ? (compare[index] || {}) : null;
    return {
      cells: [
        makeCell(item.actual_name || item.name, 'name', other ? (other.actual_name || other.name || '') : undefined, hasOther),
        makeCell(item.spec, 'spec', other ? (other.spec ?? '') : undefined, hasOther),
        makeCell(item.unit, 'unit', other ? (other.unit ?? '') : undefined, hasOther),
        makeCell(item.quantity, 'quantity', other ? (other.quantity ?? '') : undefined, hasOther),
        makeCell(item.total, 'total', other ? (other.total ?? '') : undefined, hasOther),
      ],
    };
  });
});
</script>

<template>
  <div class="ocr-items-scroll">
    <table class="ocr-items-table">
      <colgroup>
        <col class="ocr-item-name" />
        <col class="ocr-item-spec" />
        <col class="ocr-item-unit" />
        <col class="ocr-item-qty" />
        <col class="ocr-item-money" />
      </colgroup>
      <thead>
        <tr>
          <th>名称</th>
          <th>规格</th>
          <th>单位</th>
          <th style="text-align:right">数量</th>
          <th style="text-align:right">金额</th>
        </tr>
      </thead>
      <tbody>
        <tr v-if="!rows.length">
          <td colspan="5" style="color:var(--ink-soft)">无明细</td>
        </tr>
        <tr v-for="(row, rowIdx) in rows" :key="rowIdx">
          <td
            v-for="(cell, cellIdx) in row.cells"
            :key="cellIdx"
            :class="{ num: cell.num, 'ocr-cell-diff': cell.diff }"
            :title="cell.diff ? '与另一侧识别结果不同' : undefined"
          >
            {{ cell.text }}
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
