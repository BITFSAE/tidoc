<script setup lang="ts">
import { nextTick, ref } from 'vue';
import { Api } from '../api';
import { confirmDialog, toast } from '../app';
import { errorMessage, formatTime } from './logic';
import type { RevisionRecord, SchemeRecord } from './types';

const props = defineProps<{
  scheme: SchemeRecord;
  records: RevisionRecord[];
  beforeChange?: () => boolean | Promise<boolean>;
  onChanged?: () => Promise<void>;
  onCloseModal: () => void;
}>();

const errorMsg = ref('');
const errorRef = ref<HTMLElement | null>(null);

function setError(error: unknown): void {
  errorMsg.value = errorMessage(error);
  nextTick(() => errorRef.value?.focus());
}

async function rollback(record: RevisionRecord, index: number): Promise<void> {
  if (props.beforeChange && !(await props.beforeChange())) return;
  const versionNumber = props.records.length - index;
  const ok = await confirmDialog({
    title: `回到第 ${versionNumber} 版？`,
    message:
      '回到该版本后，新建条目将使用这一版的设置；已有条目不受影响。当前版本仍保留在历史里，可以再切换回来。',
    confirmText: '回到此版本',
  });
  if (!ok) return;
  try {
    await Api.rollbackScheme(props.scheme.id, record.revision_id, props.scheme.revision_id);
    props.onCloseModal();
    if (props.onChanged) await props.onChanged();
    toast('已切换版本，后续新建条目采用所选版本', 'ok');
  } catch (e) {
    setError(e);
  }
}
</script>

<template>
  <div class="settings-shell">
    <div v-if="errorMsg" ref="errorRef" class="schema-errors" tabindex="-1" role="alert">
      {{ errorMsg }}
    </div>
  <p class="scheme-desc">
    每次保存方案设置都会生成一个新版本。新建条目使用当前版本；已有条目沿用创建时的版本，不受影响。
  </p>
  <section class="settings-block">
    <div v-for="(record, index) in records" :key="record.revision_id" class="settings-row">
      <div class="settings-row-copy">
        <b>
          第 {{ records.length - index }} 版
          <small v-if="record.revision_id === scheme.revision_id" class="setting-flag is-changed">
            当前使用
          </small>
        </b>
        <span>{{ formatTime(record.created_at) }}</span>
      </div>
      <button
        v-if="record.revision_id !== scheme.revision_id"
        type="button"
        class="btn small ghost"
        @click="rollback(record, index)"
      >
        回到此版本
      </button>
    </div>
  </section>
  </div>
</template>
