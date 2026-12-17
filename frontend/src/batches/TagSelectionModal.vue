<script setup lang="ts">
import { ref } from 'vue';
import type { TagChoiceItem } from './types';

const props = defineProps<{
  choices: TagChoiceItem[];
  total: number;
  onApply: (tag: string, mode: 'add' | 'remove') => Promise<void>;
}>();

const mode = ref<'add' | 'remove'>('add');
const tagInput = ref('');
const inputRef = ref<HTMLInputElement | null>(null);

function setMode(next: 'add' | 'remove'): void {
  mode.value = next;
}

function submitInput(): void {
  const value = inputRef.value?.value ?? tagInput.value;
  void props.onApply(value, mode.value);
}

function applyChoice(tag: string): void {
  void props.onApply(tag, mode.value);
}
</script>

<template>
  <div class="tag-toolbar">
    <div class="segmented compact">
      <button
        class="seg"
        :class="{ active: mode === 'add' }"
        data-mode="add"
        @click="setMode('add')"
      >
        添加
      </button>
      <button
        class="seg"
        :class="{ active: mode === 'remove' }"
        data-mode="remove"
        @click="setMode('remove')"
      >
        移除
      </button>
    </div>
  </div>
  <div class="form-row">
    <input
      id="tagInput"
      ref="inputRef"
      v-model="tagInput"
      :placeholder="mode === 'add' ? '输入新标签，按回车应用' : '输入要移除的标签'"
      @keydown.enter.prevent="submitInput"
    />
  </div>
  <div v-if="choices.length" class="tag-cloud">
    <button
      v-for="item in choices"
      :key="item.tag"
      class="tag-pick"
      :class="{
        applied: item.count === total,
        partial: item.count > 0 && item.count !== total,
      }"
      :data-tag="item.tag"
      :data-count="item.count"
      :disabled="mode === 'add' ? item.count === total : item.count === 0"
      @click="applyChoice(item.tag)"
    >
      {{ item.tag }}
    </button>
  </div>
</template>
