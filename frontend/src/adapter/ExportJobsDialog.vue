<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue';
import { Api } from '../api';
import { baseName, taskProgress, toast } from '../app';
import DiagnosticsList from './DiagnosticsList.vue';
import { errorMessage, formatTime, outputTypeLabels } from './logic';
import type { EntryRecord, ExportJobFile, ExportJobRecord } from './types';

const props = defineProps<{
  records: ExportJobRecord[];
  focusId: string | null;
  onCloseModal: () => void;
  onReopenJobs: (focusId: string | null) => Promise<void>;
}>();

const rootRef = ref<HTMLDivElement | null>(null);
const errorMsg = ref('');
const errorRef = ref<HTMLElement | null>(null);
const regeneratingId = ref<string | null>(null);

const statusBadge: Record<string, readonly [string, string]> = {
  completed: ['已完成', 'pass'],
  failed: ['失败', 'blocked'],
  cancelled: ['已取消', 'warning'],
  running: ['生成中', 'warning'],
  planned: ['已预检', ''],
};

interface NormalizedJob {
  id: string;
  job: ExportJobRecord;
  statusText: string;
  statusClass: string;
  detailText: string;
  folder: string | undefined;
  files: Array<ExportJobFile & { resolvedPath: string; displayName: string; kindLabel: string }>;
  diagnosticEntries: EntryRecord[];
}

const normalizedJobs = props.records.map((job): NormalizedJob => {
  const id = job.id || job.job_id || '';
  const [statusText, statusClass] = statusBadge[job.status] || [job.status, ''];
  const groups = job.snapshot?.groups || [];
  const schemeNames = [...new Set(groups.map((g) => g.scheme_name).filter((x): x is string => Boolean(x)))];
  const rawFiles: ExportJobFile[] = (job.files || []).map((file) =>
    typeof file === 'string' ? { path: file, filename: baseName(file) } : file,
  );
  const files = rawFiles.map((file) => {
    const resolvedPath = file.path || file.absolute_path || '';
    return {
      ...file,
      resolvedPath,
      displayName: file.filename || file.name || baseName(resolvedPath) || '',
      kindLabel: (file.type && outputTypeLabels[file.type]) || '',
    };
  });
  const folder = files
    .map((f) => f.resolvedPath)
    .find(Boolean)
    ?.replace(/[\\/][^\\/]*$/, '');
  const detailText = [
    job.snapshot?.entry_ids ? `${job.snapshot.entry_ids.length} 个条目` : '',
    schemeNames.join('、'),
    `${files.length} 个文件`,
  ]
    .filter(Boolean)
    .join(' · ');
  const diagnosticEntries = (job.snapshot?.files || []).flatMap((file) => file.context?.entries || []);
  return { id, job, statusText, statusClass, detailText, folder, files, diagnosticEntries };
});

function setError(error: unknown): void {
  errorMsg.value = errorMessage(error);
  nextTick(() => errorRef.value?.focus());
}

function openPath(path: string): void {
  Api.openPath(path).catch((e) => toast(errorMessage(e), 'err'));
}

async function regenerate(id: string): Promise<void> {
  regeneratingId.value = id;
  const progress = taskProgress('正在按原数据重新生成…');
  try {
    const result = await Api.regenerateExport(id);
    props.onCloseModal();
    await props.onReopenJobs(result.job_id || result.id || null);
    toast(
      result.status === 'completed'
        ? '已重新生成'
        : result.status === 'cancelled'
          ? '已取消生成'
          : '重新生成失败，原因见记录',
      result.status === 'completed' ? 'ok' : 'err',
    );
  } catch (e) {
    setError(e);
    regeneratingId.value = null;
  } finally {
    progress.close();
  }
}

onMounted(() => {
  rootRef.value?.querySelector('.is-focus')?.scrollIntoView({ block: 'nearest' });
});
</script>

<template>
  <div ref="rootRef" class="settings-shell">
    <div v-if="errorMsg" ref="errorRef" class="schema-errors" tabindex="-1" role="alert">
      {{ errorMsg }}
    </div>
  <p class="scheme-desc">
    每次生成都会保留当时的条目内容。重新生成使用这份记录，不受之后修改条目的影响。
  </p>
  <div v-if="!normalizedJobs.length" class="settings-list-empty">
    还没有导出记录。生成打印导出后，会在这里留下记录，可以重新打开文件或按原数据重新生成。
  </div>
  <section
    v-for="item in normalizedJobs"
    :key="item.id"
    :class="['settings-block', 'job-card', { 'is-focus': item.id === focusId }]"
  >
    <div class="settings-row">
      <div class="settings-row-copy">
        <b>
          {{ formatTime(item.job.created_at) }}
          <small :class="['badge', item.statusClass]">{{ item.statusText }}</small>
        </b>
        <span>{{ item.detailText }}</span>
      </div>
      <div class="settings-row-controls">
        <button
          v-if="item.folder"
          type="button"
          class="btn small ghost"
          @click="openPath(item.folder)"
        >
          打开文件夹
        </button>
        <button
          type="button"
          class="btn small ghost"
          :disabled="regeneratingId === item.id"
          @click="regenerate(item.id)"
        >
          按原数据重新生成
        </button>
      </div>
    </div>
    <div class="job-files">
      <div v-for="(file, idx) in item.files" :key="idx" class="settings-row">
        <div class="settings-row-copy">
          <b>{{ file.displayName }}</b>
          <span v-if="file.kindLabel">{{ file.kindLabel }}</span>
        </div>
        <button
          v-if="file.resolvedPath"
          type="button"
          class="btn small ghost"
          @click="openPath(file.resolvedPath)"
        >
          打开
        </button>
      </div>
    </div>
    <div v-if="(item.job.diagnostics || []).length" class="job-diagnostics">
      <DiagnosticsList :items="item.job.diagnostics || []" :entries="item.diagnosticEntries" />
    </div>
  </section>
  </div>
</template>
