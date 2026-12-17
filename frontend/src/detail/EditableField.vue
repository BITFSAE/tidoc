<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import HtmlFragment from '../entries/HtmlFragment';
import { iconPencil } from '../workspace/common';
import type { EditableFieldCommitFn, EntryFieldValue } from './types';

const props = withDefaults(defineProps<{
  label: string;
  field: string;
  fieldValue?: EntryFieldValue;
  full?: boolean;
  reimbLocked?: boolean;
  onCommit: EditableFieldCommitFn;
}>(), {
  fieldValue: undefined,
  full: false,
  reimbLocked: false,
});

const draft = ref(props.fieldValue?.current ?? '');

watch(() => props.fieldValue?.current, (next) => {
  draft.value = next ?? '';
});

const modified = computed(() => props.field !== 'notes' && Boolean(props.fieldValue?.modified));
const pencilIconHtml = iconPencil(11);
const isDisabled = computed(() => props.reimbLocked && props.field !== 'notes');

function onChange(): void {
  if (isDisabled.value) return;
  void props.onCommit(props.field, draft.value);
}
</script>

<template>
  <div class="form-row" :style="full ? 'grid-column:1/-1' : undefined">
    <label>{{ label }}<span v-if="modified" class="field-modified-mark"><HtmlFragment :html="pencilIconHtml" />已人工修改</span></label>
    <textarea
      v-if="field === 'notes'"
      v-model="draft"
      :data-edit="field"
      rows="3"
      @change="onChange"
    ></textarea>
    <input
      v-else
      v-model="draft"
      :data-edit="field"
      :disabled="isDisabled"
      @change="onChange"
    />
  </div>
</template>
