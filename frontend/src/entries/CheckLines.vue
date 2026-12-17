<script setup lang="ts">
import { computed } from 'vue';
import { CHECK_CATEGORY_LABEL } from '../workspace/common';
import { isEntryReimbursed } from '../workspace/entryRules';
import { sortedCheckLines } from '../workspace/reviewChecks';
import type { WorkspaceEntry } from './types';

const props = defineProps<{
  entry: WorkspaceEntry;
  busy?: boolean;
  onReview: (texts: string[], reviewed: boolean) => void;
}>();
const lines = computed(() => sortedCheckLines(props.entry));
const reviewable = computed(() => props.entry.check_status === 'warning' && !isEntryReimbursed(props.entry));
const pending = computed(() => (props.entry.check_lines || []).filter(line => !line.reviewed).map(line => line.text));
</script>

<template>
  <div v-if="lines.length" class="hint warn compact-hint check-lines-block">
    <ul class="check-lines">
      <li v-for="line in lines" :key="line.index" class="check-line" :class="{ reviewed: line.reviewed }">
        <span class="check-line-cat">{{ CHECK_CATEGORY_LABEL[line.category] || '其他' }}</span>
        <span class="check-line-text">{{ line.text }}</span>
        <template v-if="reviewable">
          <span v-if="line.reviewed" class="check-line-state">已核对</span>
          <button type="button" class="link-btn" :data-check-review="line.index" :disabled="busy"
            :data-reviewed="line.reviewed ? '0' : '1'"
            :title="line.reviewed ? undefined : '核对过、没有问题时点这里，这条提醒不再列入「识别提醒」'"
            @click="onReview([line.text], !line.reviewed)">{{ line.reviewed ? '撤销' : '标为已核对' }}</button>
        </template>
      </li>
    </ul>
    <button v-if="reviewable && pending.length > 1" type="button" class="link-btn check-review-all"
      data-check-review-all :disabled="busy" @click="onReview(pending, true)">全部标为已核对</button>
  </div>
</template>
