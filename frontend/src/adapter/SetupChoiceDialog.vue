<script setup lang="ts">
import { computed } from 'vue';
import type { SchemeRecord } from './types';

const props = defineProps<{
  schemes: SchemeRecord[];
  onChoose: (id: string) => void;
  onImport: () => void;
}>();

const choices = computed(() => {
  const packageIds = ['org.bitfsae.reimbursement', 'org.tidoc.generic'];
  return packageIds
    .map((packageId) => props.schemes.find((s) => s.package_id === packageId))
    .filter((s): s is SchemeRecord => Boolean(s));
});
</script>

<template>
  <p class="hint">之后可在「设置 › 开发者选项」切换，已有条目保留原规则。</p>
  <button
    v-for="scheme in choices"
    :key="scheme.id"
    type="button"
    class="btn adapter-choice"
    @click="onChoose(scheme.id)"
  >
    <b>{{ scheme.name }}</b>
    <span class="adapter-choice-about">{{ scheme.definition.manifest.description || '' }}</span>
  </button>
  <button type="button" class="btn ghost" @click="onImport">导入报账方案</button>
</template>
