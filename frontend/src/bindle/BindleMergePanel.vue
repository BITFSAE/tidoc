<script setup lang="ts">
import { computed, ref } from 'vue';
import BindleLineDiffTable from './BindleLineDiffTable.vue';
import type { BindleMergeItem, BindleMergePreview } from './types';

const props = defineProps<{
  entryIndex: number;
  plan: BindleMergePreview;
  decisions: Record<string, string>;
  incomingLabel: string;
  expanded: boolean;
}>();

const emit = defineEmits<{
  updateDecision: [entryIndex: number, key: string, value: string];
}>();

const rootEl = ref<HTMLElement | null>(null);

const modeHint = computed(() => (
  props.plan.mode === 'three_way'
    ? '已找到上次交接记录，可自动识别对方更换的材料与修改'
    : '未找到共同交接记录，存在差异的项目默认保留本机，可逐项选择替换或合并'
));

function badgeClass(item: BindleMergeItem): string {
  if (item.status === 'conflict') return 'is-conflict';
  if (item.status === 'auto_update') return 'is-update';
  return 'is-add';
}

function badgeLabel(item: BindleMergeItem): string {
  if (item.status === 'conflict') return '待确认';
  if (item.status === 'auto_update') return '自动更新';
  return '补充';
}

function selectedChoice(item: BindleMergeItem): string {
  return props.decisions[item.key] || item.default_choice;
}

function choiceLabel(item: BindleMergeItem, label: string): string {
  return item.kind === 'items' ? label.replace('包内', props.incomingLabel) : label;
}

function containsActiveElement(): boolean {
  return Boolean(rootEl.value && rootEl.value.contains(document.activeElement));
}

defineExpose({ containsActiveElement });
</script>

<template>
  <div
    ref="rootEl"
    class="bindle-entry-merge"
    :class="{ hidden: !expanded }"
    :id="`bindleEntryMerge${entryIndex}`"
    data-bind-entry-merge
  >
    <div class="bindle-merge-head">
      <span>{{ modeHint }}</span>
    </div>
    <div v-if="plan.archived" class="bindle-merge-archived">
      该条目位于已归档批次（{{ (plan.archived_batches || []).join('、') }}），已默认保留本机内容，修改前请确认。
    </div>
    <div class="bindle-merge-items">
      <div
        v-for="item in plan.items || []"
        :key="item.key"
        class="bindle-merge-item"
        :class="badgeClass(item)"
        :data-merge-item-key="item.key"
      >
        <div class="bindle-merge-item-head">
          <strong>{{ item.label }}</strong>
          <span class="bindle-merge-pill" :class="badgeClass(item)">{{ badgeLabel(item) }}</span>
          <small>{{ item.change_summary || '' }}</small>
        </div>

        <div v-if="item.kind === 'attachment_group'" class="bindle-diff-cols">
          <div class="bindle-diff-side">
            <em>本机现有</em>
            <ul v-if="item.local_files?.length" class="bindle-diff-files">
              <li v-for="(file, fIdx) in item.local_files" :key="fIdx">
                <span class="bindle-diff-fname" :data-tooltip-overflow="file.name || ''">{{ file.name || '材料' }}</span>
                <small v-if="file.meta">{{ file.meta }}</small>
              </li>
            </ul>
            <span v-else class="bindle-diff-empty">无</span>
          </div>
          <div class="bindle-diff-side">
            <em>包内提供</em>
            <ul v-if="item.incoming_files?.length" class="bindle-diff-files">
              <li v-for="(file, fIdx) in item.incoming_files" :key="fIdx">
                <span class="bindle-diff-fname" :data-tooltip-overflow="file.name || ''">{{ file.name || '材料' }}</span>
                <small v-if="file.meta">{{ file.meta }}</small>
              </li>
            </ul>
            <span v-else class="bindle-diff-empty">无</span>
          </div>
        </div>

        <BindleLineDiffTable
          v-else-if="item.kind === 'items' && item.line_differences?.length"
          :differences="item.line_differences"
          :incoming-label="incomingLabel"
        />

        <div v-else class="bindle-diff-cols">
          <div class="bindle-diff-side">
            <em>本机{{ item.local_hint ? ` · ${item.local_hint}` : '' }}</em>
            <div class="bindle-diff-val">{{ item.local_value || '空' }}</div>
          </div>
          <div class="bindle-diff-side">
            <em>包内{{ item.incoming_hint ? ` · ${item.incoming_hint}` : '' }}</em>
            <div class="bindle-diff-val">{{ item.incoming_value || '空' }}</div>
          </div>
        </div>

        <div class="bindle-merge-choices" role="radiogroup" :aria-label="`${item.label}处理方式`">
          <label
            v-for="choice in item.choices || []"
            :key="choice.value"
            class="bindle-merge-choice"
          >
            <input
              type="radio"
              :name="`bm_${entryIndex}_${item.key}`"
              :value="choice.value"
              :data-merge-entry="entryIndex"
              :data-merge-key="item.key"
              :checked="selectedChoice(item) === choice.value"
              @change="emit('updateDecision', entryIndex, item.key, choice.value)"
            />
            <span>{{ choiceLabel(item, choice.label) }}</span>
          </label>
        </div>
      </div>
    </div>
  </div>
</template>
