<script setup lang="ts">
import { Api } from '../api';
import { baseName, dirName, toast } from '../workspace/common';
import { asTransferErrorMessage } from './helpers';
import type { ExportOutputItem } from './types';

defineProps<{
  outputs: ExportOutputItem[];
}>();

async function openTarget(targetPath: string): Promise<void> {
  try {
    await Api.openPath(targetPath);
  } catch (e) {
    toast(asTransferErrorMessage(e), 'err');
  }
}
</script>

<template>
  <div class="attach-list">
    <div v-for="output in outputs" :key="output.path" class="attach-item">
      <span class="attach-name" :title="output.path">{{ baseName(output.path) }}</span>
      <button
        type="button"
        class="btn small ghost"
        :data-open-export="output.path"
        @click="openTarget(output.path)"
      >
        打开
      </button>
      <button
        type="button"
        class="btn small ghost"
        :data-open-export-dir="dirName(output.path)"
        @click="openTarget(dirName(output.path))"
      >
        文件夹
      </button>
    </div>
  </div>
</template>
