<script setup lang="ts">
import { CLOSE_ICON } from '../workspace/common';

defineProps<{
  tags: string[];
  onRename: (tag: string) => void;
  onDelete: (tag: string) => Promise<void>;
}>();

const closeIconHtml = CLOSE_ICON;
</script>

<template>
  <div v-if="tags.length" class="tag-manage-list">
    <div v-for="tag in tags" :key="tag" class="tag-manage-row" :data-managed-tag="tag">
      <button
        class="tag-name-btn"
        :data-rename-tag="tag"
        title="重命名"
        @click="onRename(tag)"
      >
        {{ tag }}
      </button>
      <button
        class="tag-delete-btn"
        :data-delete-tag="tag"
        title="删除标签"
        :aria-label="`删除标签 ${tag}`"
        @click="onDelete(tag)"
        v-html="closeIconHtml"
      />
    </div>
  </div>
  <div v-else class="hint">还没有标签。</div>
</template>
