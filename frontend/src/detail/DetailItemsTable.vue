<script setup lang="ts">
import { nextTick, reactive, ref, watch } from 'vue';
import { Api } from '../api';
import { CLOSE_ICON, fmtMoney, fmtQuantity, toast } from '../workspace/common';
import { syncEntryAfterChange } from '../workspace/entries';
import type { DetailReopenFn, DetailSaveTracker, EntryItem } from './types';

type ItemField = 'actual_name' | 'unit' | 'quantity' | 'unit_price' | 'total';

const ITEM_COLS: ReadonlyArray<{ field: ItemField; cls: string }> = [
  { field: 'actual_name', cls: '' },
  { field: 'unit', cls: '' },
  { field: 'quantity', cls: 'num' },
  { field: 'unit_price', cls: 'num' },
  { field: 'total', cls: 'num' },
];

const props = defineProps<{
  entryId: string;
  items: EntryItem[];
  reimbLocked: boolean;
  trackDetailSave: DetailSaveTracker;
  onReopen: DetailReopenFn;
}>();

const localItems = ref<EntryItem[]>(props.items.map((it) => ({ ...it })));
const editingCell = ref<{ id: number; field: ItemField } | null>(null);
const origValues = reactive<Record<string, string>>({});
const draftValues = reactive<Record<string, string>>({});
const cellInputRefs = new Map<string, HTMLInputElement>();

function cellKey(itemId: number, field: ItemField): string {
  return `${itemId}:${field}`;
}

function rawCellValue(item: EntryItem, field: ItemField): string {
  if (field === 'actual_name') return String(item.actual_name || item.name || '');
  return String(item[field] || '');
}

function syncBuffers(items: EntryItem[]): void {
  for (const it of items) {
    for (const col of ITEM_COLS) {
      const key = cellKey(it.id, col.field);
      const val = rawCellValue(it, col.field);
      origValues[key] = val;
      draftValues[key] = val;
    }
  }
}

syncBuffers(localItems.value);

watch(
  () => props.items,
  (next) => {
    localItems.value = next.map((it) => ({ ...it }));
    editingCell.value = null;
    syncBuffers(localItems.value);
  },
);

function setCellInputRef(itemId: number, field: ItemField, node: HTMLInputElement | null): void {
  const key = cellKey(itemId, field);
  if (node) cellInputRefs.set(key, node);
  else cellInputRefs.delete(key);
}

function isEditing(itemId: number, field: ItemField): boolean {
  return editingCell.value?.id === itemId && editingCell.value?.field === field;
}

function formatCell(item: EntryItem, field: ItemField): string {
  const val = rawCellValue(item, field);
  if (field === 'quantity') return String(fmtQuantity(val));
  if (field === 'total' || field === 'unit_price') return String(fmtMoney(val));
  return val || '\u2014';
}

function startEdit(item: EntryItem, field: ItemField): void {
  if (props.reimbLocked) return;
  const key = cellKey(item.id, field);
  draftValues[key] = origValues[key] ?? rawCellValue(item, field);
  editingCell.value = { id: item.id, field };
  void nextTick(() => {
    const inp = cellInputRefs.get(key);
    if (!inp) return;
    inp.focus();
    inp.select();
  });
}

function commitEdit(item: EntryItem, field: ItemField): Promise<boolean> {
  if (!isEditing(item.id, field)) return Promise.resolve(true);
  editingCell.value = null;
  const key = cellKey(item.id, field);
  const nv = (draftValues[key] ?? '').trim();
  const ov = origValues[key] ?? '';
  if (nv === ov) return Promise.resolve(true);
  return props.trackDetailSave(async () => {
    try {
      await Api.updateItem(item.id, { [field]: nv });
      origValues[key] = nv;
      item[field] = nv;
      toast('已保存', 'ok');
      await syncEntryAfterChange(props.entryId, { searchable: true });
      return true;
    } catch (err) {
      toast((err as Error).message, 'err');
      return false;
    }
  });
}

function onCellKeydown(ev: KeyboardEvent, item: EntryItem, field: ItemField): void {
  if (ev.key === 'Enter') {
    ev.preventDefault();
    (ev.currentTarget as HTMLInputElement).blur();
    return;
  }
  if (ev.key === 'Escape' && isEditing(item.id, field)) {
    ev.preventDefault();
    ev.stopPropagation();
    const key = cellKey(item.id, field);
    draftValues[key] = origValues[key] ?? '';
    editingCell.value = null;
    return;
  }
  if (ev.key === 'Tab') {
    ev.preventDefault();
    const ordered: Array<{ item: EntryItem; field: ItemField }> = [];
    for (const row of localItems.value) {
      for (const col of ITEM_COLS) ordered.push({ item: row, field: col.field });
    }
    const idx = ordered.findIndex((entry) => entry.item.id === item.id && entry.field === field);
    const next = ordered[ev.shiftKey ? idx - 1 : idx + 1];
    void commitEdit(item, field);
    if (next) {
      const nextKey = cellKey(next.item.id, next.field);
      draftValues[nextKey] = origValues[nextKey] ?? rawCellValue(next.item, next.field);
      editingCell.value = { id: next.item.id, field: next.field };
      void nextTick(() => {
        const nextInp = cellInputRefs.get(nextKey);
        if (!nextInp) return;
        nextInp.focus();
        nextInp.select();
      });
    }
  }
}

async function deleteItem(itemId: number): Promise<void> {
  try {
    await Api.deleteItem(itemId);
    const idx = localItems.value.findIndex((it) => it.id === itemId);
    if (idx >= 0) localItems.value.splice(idx, 1);
    await syncEntryAfterChange(props.entryId, { searchable: true });
    toast('已删除', 'ok');
  } catch (err) {
    toast((err as Error).message, 'err');
  }
}

async function addItem(): Promise<void> {
  try {
    await Api.addItem(props.entryId, { name: '', actual_name: '', unit: '', quantity: '', unit_price: '', total: '' });
    toast('已添加', 'ok');
    await props.onReopen({ searchable: true });
  } catch (err) {
    toast((err as Error).message, 'err');
  }
}
</script>

<template>
  <details class="detail-section minor-section">
    <summary>物品明细</summary>
    <table class="items-table" :class="{ 'is-reimb-locked': reimbLocked }">
      <thead>
        <tr>
          <th>名称</th>
          <th>单位</th>
          <th style="text-align:right">数量</th>
          <th style="text-align:right">单价</th>
          <th style="text-align:right">金额</th>
          <th style="width:32px"></th>
        </tr>
      </thead>
      <tbody>
        <tr v-if="!localItems.length">
          <td colspan="6" style="color:var(--ink-soft)">无明细</td>
        </tr>
        <tr v-for="it in localItems" :key="it.id" :data-item-id="it.id">
          <td
            v-for="col in ITEM_COLS"
            :key="col.field"
            :class="[col.cls, { editing: isEditing(it.id, col.field) }]"
          >
            <span class="cell-val" @click="startEdit(it, col.field)">{{ formatCell(it, col.field) }}</span>
            <input
              v-if="!reimbLocked"
              :ref="(node) => setCellInputRef(it.id, col.field, node as HTMLInputElement | null)"
              v-model="draftValues[cellKey(it.id, col.field)]"
              class="cell-input"
              :class="{ num: col.cls === 'num' }"
              :data-item-field="col.field"
              @blur="commitEdit(it, col.field)"
              @keydown="onCellKeydown($event, it, col.field)"
            />
          </td>
          <td class="act">
            <button
              v-if="!reimbLocked"
              class="del-row"
              :data-del-item="it.id"
              title="删除此行"
              @click="deleteItem(it.id)"
              v-html="CLOSE_ICON"
            ></button>
          </td>
        </tr>
      </tbody>
    </table>
    <div v-if="!reimbLocked" class="items-add-row">
      <button class="btn small" id="deAddItem" @click="addItem">＋ 添加明细行</button>
    </div>
  </details>
</template>
