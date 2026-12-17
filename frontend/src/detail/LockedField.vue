<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import HtmlFragment from '../entries/HtmlFragment';
import { I, fmtMoney, wrapSvg } from '../workspace/common';
import type { LockedFieldCommitFn } from './types';

const props = withDefaults(defineProps<{
  label: string;
  field: string;
  value?: string | number | null;
  mono?: boolean;
  money?: boolean;
  reimbLocked?: boolean;
  onCommit: LockedFieldCommitFn;
}>(), {
  value: '',
  mono: false,
  money: false,
  reimbLocked: false,
});

const editing = ref(false);
const draft = ref(String(props.value ?? ''));
const inputRef = ref<HTMLInputElement | null>(null);

watch(() => props.value, (next) => {
  if (!editing.value) draft.value = String(next ?? '');
});

const lockIconHtml = wrapSvg(I.lock, 11);
const displayValue = computed(() => (
  props.money ? String(fmtMoney(props.value)) : String(props.value || '\u2014')
));

function startEdit(): void {
  if (props.reimbLocked) return;
  draft.value = String(props.value ?? '');
  editing.value = true;
  nextTick(() => {
    inputRef.value?.focus();
    inputRef.value?.select();
  });
}

function commit(): void {
  if (!editing.value) return;
  editing.value = false;
  const nv = draft.value.trim();
  const ov = String(props.value ?? '');
  if (nv === ov) return;
  void props.onCommit(props.field, nv);
}

function onKeydown(ev: KeyboardEvent): void {
  if (ev.key === 'Enter') {
    ev.preventDefault();
    (ev.currentTarget as HTMLInputElement).blur();
    return;
  }
  if (ev.key === 'Escape' && editing.value) {
    ev.preventDefault();
    ev.stopPropagation();
    draft.value = String(props.value ?? '');
    editing.value = false;
  }
}
</script>

<template>
  <span class="k field-locked-label">{{ label }}<span class="lock-icon"><HtmlFragment :html="lockIconHtml" /></span></span>
  <span
    :data-locked="field"
    :class="{
      'v-mono': mono,
      'is-reimb-locked': reimbLocked,
      'locked-editing': editing,
    }"
  >
    <span class="locked-val" :title="reimbLocked ? undefined : '点击修改'" @click="startEdit">{{ displayValue }}</span>
    <input
      v-if="!reimbLocked"
      ref="inputRef"
      v-model="draft"
      :class="['locked-input', { 'v-mono': mono }]"
      @blur="commit"
      @keydown="onKeydown"
    />
  </span>
</template>
