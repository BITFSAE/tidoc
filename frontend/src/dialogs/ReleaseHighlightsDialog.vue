<script setup lang="ts">
import { computed } from 'vue';
import UsageGuideDialog from '../settings/UsageGuideDialog.vue';
import type { UsageGuideStep } from '../settings/types';

const props = defineProps<{
  available: boolean;
  version: string;
  previousVersion?: string;
  notes: string[];
  shownLimit: number;
  steps: UsageGuideStep[];
  onOpenChangelog: () => void;
}>();

const shownNotes = computed(() => props.notes.slice(0, props.shownLimit));
const hiddenNotes = computed(() => Math.max(0, props.notes.length - props.shownLimit));
</script>

<template>
  <div class="release-highlights">
    <div class="release-version-line">
      <span class="release-version-label">{{ available ? '可更新版本' : '已更新版本' }}</span>
      <div>
        <template v-if="previousVersion">
          <span>v{{ previousVersion }}</span><i aria-hidden="true">→</i><strong>v{{ version }}</strong>
        </template>
        <strong v-else>v{{ version }}</strong>
      </div>
    </div>
    <div class="release-change-list">
      <b>本次更新</b>
      <ul v-if="notes.length">
        <li v-for="(note, idx) in shownNotes" :key="idx">{{ note }}</li>
      </ul>
      <p v-else>此版本没有附加更新说明。</p>
      <button
        type="button"
        class="link-btn release-changelog-link"
        title="在浏览器打开文档站的更新日志"
        @click="onOpenChangelog"
      >
        {{ hiddenNotes ? `还有 ${hiddenNotes} 项更改，查看完整更新日志` : '查看完整更新日志' }}
      </button>
    </div>
    <details class="release-guide">
      <summary><span><b>使用指南</b><small>从导入发票到整理、打印的完整流程</small></span><em>6 步</em></summary>
      <UsageGuideDialog :steps="steps" />
    </details>
  </div>
</template>
