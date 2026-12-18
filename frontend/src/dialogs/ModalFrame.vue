<script setup lang="ts">
import { ref, type Component } from 'vue';
import { CLOSE_ICON } from '../workspace/common';

defineProps<{
  title: string;
  subhead?: string;
  titleChip?: { cls: string; text: string };
  titleId: string;
  wide?: boolean;
  compact?: boolean;
  bodyComponent: Component;
  bodyProps?: Record<string, unknown>;
}>();
defineEmits<{ requestClose: [] }>();

const boxRef = ref<HTMLDivElement | null>(null);
const bodyRef = ref<HTMLDivElement | null>(null);
const footRef = ref<HTMLDivElement | null>(null);
const bodyComponentRef = ref<unknown>(null);

defineExpose({
  getElements: () => ({ box: boxRef.value, body: bodyRef.value, foot: footRef.value }),
  getBodyComponent: () => bodyComponentRef.value,
});
</script>

<template>
  <div
    ref="boxRef"
    :class="['modal', wide ? 'wide' : compact ? 'compact' : '']"
    role="dialog"
    aria-modal="true"
    :aria-labelledby="titleId"
    tabindex="-1"
  >
    <div class="modal-head">
      <div class="modal-title-row">
        <span v-if="titleChip" :class="['title-chip', 'lg', titleChip.cls]">{{ titleChip.text }}</span>
        <div class="modal-title-copy">
          <h2 :id="titleId">{{ title }}</h2>
          <div v-if="subhead" class="modal-subhead">{{ subhead }}</div>
        </div>
      </div>
      <div class="modal-head-actions">
        <button
          type="button"
          class="modal-close"
          aria-label="关闭"
          @click="$emit('requestClose')"
          v-html="CLOSE_ICON"
        />
      </div>
    </div>
    <div ref="bodyRef" class="modal-body">
      <component :is="bodyComponent" ref="bodyComponentRef" v-bind="bodyProps" />
    </div>
    <div ref="footRef" class="modal-foot" />
  </div>
</template>
