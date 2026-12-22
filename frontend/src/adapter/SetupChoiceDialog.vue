<script setup lang="ts">
import { computed } from 'vue';
import type { SchemeRecord } from './types';

const props = defineProps<{
  schemes: SchemeRecord[];
  onChoose: (id: string) => void;
  onImport: () => void;
}>();

const choices = computed(() => {
  const packageIds = ['org.tidoc.generic', 'org.bitfsae.reimbursement'];
  return packageIds
    .map((packageId) => props.schemes.find((s) => s.package_id === packageId))
    .filter((s): s is SchemeRecord => Boolean(s));
});
</script>

<template>
  <p class="adapter-choice-about adapter-intro">选择默认方案，之后可在「设置 › 开发者选项」中切换。</p>
  <button
    v-for="scheme in choices"
    :key="scheme.id"
    type="button"
    class="btn adapter-choice"
    @click="onChoose(scheme.id)"
  >
    <b>{{ scheme.name }}</b>
    <span class="adapter-choice-about">{{ scheme.package_id === 'org.tidoc.generic'
      ? '个人或其他团队选此项。默认只需发票，不限制抬头。'
      : '适用于 BITFSAE 车队成员。预设北京理工大学和教育基金会抬头，需填写审核人。' }}</span>
  </button>
  <button type="button" class="btn ghost adapter-import-choice" @click="onImport">导入报账方案</button>
</template>
