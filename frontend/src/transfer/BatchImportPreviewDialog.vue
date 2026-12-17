<script setup lang="ts">
import { computed, nextTick, reactive, ref } from 'vue';
import type { Batch } from '../api';
import type { QrReport } from '../qr-ticket';
import SelectField from '../select/SelectField.vue';
import type { SelectOptionItem } from '../select/types';
import { batchSharedInfo } from '../workspace/batches';
import { baseName } from '../workspace/common';
import { attachTypeLabel, type MaterialFileInfo } from '../workspace/drop';
import { profileState } from '../workspace/state';
import { openQuickProfileCreate } from '../workspace/startup';
import PreviewFileListSection from './PreviewFileListSection.vue';
import QrReportBanner from './QrReportBanner.vue';
import { batchGroupSummary, NEW_IMPORT_BATCH } from './helpers';
import type {
  BatchCreateFailure,
  BatchCreateResponse,
  BatchPreviewFormState,
  BatchPreviewGroup,
  BatchScanFile,
  BatchScanResult,
  PreviewFileListItem,
} from './types';

const props = defineProps<{
  scan: BatchScanResult;
  initialGroups: BatchPreviewGroup[];
  ungrouped: BatchScanFile[];
  ignored: BatchScanFile[];
  pendingMaterialInfos: MaterialFileInfo[];
  activeBatches: Batch[];
  initialProfileId: string;
  initialBatchId: string;
  sourceLabel?: string;
  qrReport: QrReport | null;
  onOpenExisting: (entryId: string) => void;
  onRetryQrPreview: (scan: BatchScanResult, label: string, paths: string[]) => void;
}>();

const claimantSelectRef = ref<InstanceType<typeof SelectField> | null>(null);
const newBatchInputRef = ref<HTMLInputElement | null>(null);

const groups = reactive<BatchPreviewGroup[]>(props.initialGroups);
const schemes = computed(() => profileState.schemes || []);
const profiles = computed(() => profileState.profiles || []);

const schemeOptions = computed<SelectOptionItem[]>(() =>
  schemes.value.map((scheme) => ({ value: scheme.id, label: scheme.name })),
);
const profileOptions = computed<SelectOptionItem[]>(() =>
  profiles.value.map((p) => ({ value: p.id, label: `${p.name} · ${p.reviewer}` })),
);
const batchOptions = computed<SelectOptionItem[]>(() => [
  { value: '', label: '未进批次' },
  ...props.activeBatches.map((batch) => ({
    value: batch.id,
    label: batchOptionLabel(batch),
  })),
  { value: NEW_IMPORT_BATCH, label: '＋ 新建批次…' },
]);

const selectedSchemeId = ref(
  profileState.scheme?.id || profileState.schemes[0]?.id || '',
);
const selectedProfileId = ref(props.initialProfileId);
const selectedBatchId = ref(props.initialBatchId);
const newBatchName = ref('');

const sourceText = computed(() => {
  const countText = `共 ${props.scan.total_files} 个文件`;
  if (props.sourceLabel && props.sourceLabel !== `${props.scan.total_files} 个文件`) {
    return `${props.sourceLabel} · ${countText}`;
  }
  return countText;
});

const pendingItems = computed<PreviewFileListItem[]>(() => (
  props.pendingMaterialInfos.map((f) => ({
    path: f.path,
    name: f.name || String(baseName(f.path) || ''),
    typeLabel: f.type_label || attachTypeLabel(f.type),
    extraWarning: f.invoice_no ? `发票号 ${f.invoice_no}` : '',
    warning: f.warning || '',
  }))
));

const ungroupedItems = computed<PreviewFileListItem[]>(() => (
  props.ungrouped.map((f) => ({
    path: f.path,
    name: f.name,
    typeLabel: f.type_label || 'XML',
    warning: f.warning || '',
  }))
));

const ignoredItems = computed<PreviewFileListItem[]>(() => (
  props.ignored.map((f) => ({
    path: f.path,
    name: f.name,
    typeLabel: f.type_label || '跳过',
    warning: f.warning || '',
  }))
));

function fileTypeLabel(file: BatchScanFile): string {
  return file.type_label || attachTypeLabel(file.type);
}

function batchOptionLabel(batch: Batch): string {
  return `${batch.name}${batchSharedInfo(batch) ? '（共享）' : ''} · ${batch.stats?.count || 0} 条`;
}

function onGroupToggle(group: BatchPreviewGroup): void {
  group.error = '';
}

function onBatchChange(value: string): void {
  if (value === NEW_IMPORT_BATCH) {
    void nextTick(() => {
      newBatchInputRef.value?.focus();
    });
  }
}

function createProfile(): void {
  openQuickProfileCreate((profile) => {
    selectedProfileId.value = profile.id;
    void nextTick(() => {
      claimantSelectRef.value?.focus();
    });
  });
}

function focusNewBatchName(): void {
  newBatchInputRef.value?.focus();
}

function getFormState(): BatchPreviewFormState {
  const resolvedProfileId = selectedProfileId.value
    || profileState.currentProfileId
    || profileState.profiles[0]?.id
    || '';
  const resolvedSchemeId = schemes.value.length > 1
    ? (selectedSchemeId.value || null)
    : null;
  return {
    profileId: resolvedProfileId,
    batchId: selectedBatchId.value,
    newBatchName: newBatchName.value,
    schemeId: resolvedSchemeId,
    groups,
  };
}

function applySubmitResult(response: BatchCreateResponse, submittedKeys: Set<string>): void {
  const failedByKey = new Map<string, BatchCreateFailure>(
    (response.failed || []).map((item) => [item.key || item.group || '', item]),
  );
  const createdKeys = new Set(
    (response.created_entries || []).map((item) => item.group || '').filter(Boolean),
  );
  for (const group of groups) {
    const failure = failedByKey.get(group.key) || failedByKey.get(group.label);
    if (failure) {
      group.error = failure.error || '导入失败';
      group.existingEntryId = failure.existing_entry_id || '';
      group.existingBatchReimbursed = Boolean(failure.existing_batch_reimbursed);
      group.existingBatchReimbDate = failure.existing_batch_reimbursement_date || '';
      group.selected = false;
    } else if (createdKeys.has(group.key) || submittedKeys.has(group.key)) {
      group.created = true;
      group.selected = false;
      group.error = '';
    }
  }
}

defineExpose({ getFormState, focusNewBatchName, applySubmitResult });
</script>

<template>
  <div>
    <label v-if="schemes.length > 1" class="form-row">
      报账方案
      <SelectField
        v-model="selectedSchemeId"
        data-import-scheme
        aria-label="报账方案"
        :options="schemeOptions"
        block
      />
    </label>

    <div class="batch-import-summary">
      <div><span>条目</span><b>{{ scan.invoice_pdf_count || groups.length }}</b></div>
      <div><span>XML</span><b>{{ scan.matched_xml_count || 0 }}</b></div>
      <div><span>跳过</span><b>{{ ignored.length + ungrouped.length }}</b></div>
    </div>

    <div class="bindle-inline-note" style="margin-top:10px">
      {{ sourceText }}（按发票 PDF 建条并带入同组 XML）
    </div>

    <QrReportBanner
      v-if="qrReport"
      :report="qrReport"
      @retry-preview="(retryScan, label, paths) => onRetryQrPreview(retryScan, label, paths)"
    />

    <div class="import-assignment-grid">
      <div class="form-row claimant-row">
        <label>报账人</label>
        <div class="profile-picker-row">
          <SelectField
            ref="claimantSelectRef"
            v-model="selectedProfileId"
            data-claimant-select
            aria-label="报账人"
            :options="profileOptions"
            block
          />
          <button type="button" class="btn small ghost profile-create-btn" @click="createProfile">
            新建报账人
          </button>
        </div>
      </div>

      <div class="form-row claimant-row">
        <label for="biBatchSelect">报账批次</label>
        <SelectField
          id="biBatchSelect"
          v-model="selectedBatchId"
          aria-label="报账批次"
          :options="batchOptions"
          block
          @change="onBatchChange"
        />
        <input
          id="biNewBatchName"
          ref="newBatchInputRef"
          v-model="newBatchName"
          :class="{ hidden: selectedBatchId !== NEW_IMPORT_BATCH }"
          placeholder="输入新批次名称"
          aria-label="新批次名称"
        />
      </div>
    </div>

    <div class="bi-groups" style="margin-top:14px">
      <template v-if="groups.length">
        <div
          v-for="(g, gi) in groups"
          :key="g.key || gi"
          :class="['bi-group', { off: !g.selected, failed: Boolean(g.error), created: g.created }]"
        >
          <div class="bi-group-head">
            <label class="bi-ignore">
              <input
                v-model="g.selected"
                type="checkbox"
                :data-bi-group="gi"
                :disabled="g.created"
                @change="onGroupToggle(g)"
              />
              {{ g.created ? '已创建' : '导入' }}
            </label>
            <b>组 {{ g.label }}</b>
            <span class="bi-count">{{ batchGroupSummary(g) }}</span>
          </div>
          <div v-for="(f, fi) in g.files" :key="`${f.path}:${fi}`" class="bi-file">
            <span class="attach-type">{{ fileTypeLabel(f) }}</span>
            <span class="bi-name" :data-tooltip-overflow="f.name">{{ f.name }}</span>
            <span v-if="f.warning" class="bi-warning">{{ f.warning }}</span>
          </div>
          <div v-if="g.warnings.length" class="bi-warning">{{ g.warnings.join('；') }}</div>
          <div v-if="g.error" class="bi-error">
            <b>未创建：</b>{{ g.error }}<template v-if="g.existingBatchReimbursed && g.existingBatchReimbDate && !String(g.error).includes(g.existingBatchReimbDate)">（报销日期：{{ g.existingBatchReimbDate }}）</template><template v-if="g.existingEntryId"> <button type="button" class="link-btn" :data-bi-existing="g.existingEntryId" @click="onOpenExisting(g.existingEntryId)">查看已有条目</button></template>
          </div>
        </div>
      </template>
      <div v-else class="hint">
        没有找到可导入的发票 PDF 或有效 XML。可以先导入 XML，打印票面前补充 PDF。
      </div>
    </div>

    <PreviewFileListSection
      v-if="pendingItems.length"
      title="可自动绑定材料"
      :items="pendingItems"
    />
    <PreviewFileListSection
      v-if="ungroupedItems.length"
      title="未匹配 XML"
      description="这些 XML 暂未识别到发票号，请检查文件后重试。有发票号的 XML 可先导入，打印票面前再补 PDF。"
      description-class="hint"
      :items="ungroupedItems"
    />
    <PreviewFileListSection
      v-if="ignoredItems.length"
      title="未参与批量"
      description="拖到主界面或条目详情中绑定到具体条目"
      description-class="bindle-inline-note"
      :items="ignoredItems"
    />
  </div>
</template>
