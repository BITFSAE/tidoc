<script setup lang="ts">
import type { UsageGuideStep } from './types';

defineProps<{
  steps: UsageGuideStep[];
}>();
</script>

<template>
  <div class="guide-steps">
    <div v-for="step in steps" :key="step.title">
      <b>{{ step.title }}</b>
      <span>{{ step.description }}</span>
    </div>
  </div>
</template>
