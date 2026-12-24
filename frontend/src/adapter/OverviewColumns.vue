<script setup lang="ts">
import { computed } from 'vue';
import { baseColumns, railwayColumns } from './overviewColumns';

const props = defineProps<{ railway: boolean }>();
const hidden = defineModel<string[]>({ required: true });
const columns = computed(() => props.railway ? [...baseColumns, ...railwayColumns] : baseColumns);
const selected = computed(() => columns.value.filter(c => !hidden.value.includes(c.id)));
const lastBase = computed(() => {
  const remaining = baseColumns.filter(c => !hidden.value.includes(c.id));
  return remaining.length === 1 ? remaining[0].id : null;
});

function toggle(id: string) {
  hidden.value = hidden.value.includes(id)
    ? hidden.value.filter(item => item !== id)
    : [...hidden.value, id];
}

function selectAll() {
  hidden.value = hidden.value.filter(id => !columns.value.some(c => c.id === id));
}
</script>

<template>
  <details class="settings-block export-more overview-columns">
    <summary>选择导出列 · 总览 Excel（{{ selected.length }}/{{ columns.length }}）</summary>
    <button type="button" class="btn" :disabled="selected.length === columns.length" @click="selectAll">全选</button>
    <div class="column-list">
      <label v-for="column in columns" :key="column.id">
        <input type="checkbox" :checked="!hidden.includes(column.id)"
          :disabled="lastBase === column.id" @change="toggle(column.id)" />
        {{ column.label }}
      </label>
    </div>
    <span>至少保留一列常规信息。跨抬头时自动保留抬头，必要时补充税号。</span>
  </details>
</template>
