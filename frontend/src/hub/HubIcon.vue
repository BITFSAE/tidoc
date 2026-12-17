<script setup lang="ts">
import { computed } from 'vue';
import { uiIcon } from '../app';

const props = withDefaults(
  defineProps<{
    name: string;
    size?: number;
    cls?: string;
  }>(),
  {
    size: 14,
    cls: '',
  },
);

const iconHtml = computed(() => uiIcon(props.name, props.size, props.cls));
</script>

<template>
  <span v-if="iconHtml" style="display: contents" v-html="iconHtml" />
</template>
