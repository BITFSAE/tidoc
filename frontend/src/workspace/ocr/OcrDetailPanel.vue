<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import type { ModalApi } from '../../adapter/types';
import { Api } from '../../api';
import { OCR_FIELD_LABEL, fmtMoney, toast } from '../common';
import { reopenEntryDetail } from '../entries';
import { OCR_ACTION_LABEL, runOcrFromDetail } from '../ocr';
import OcrAppliedChanges from './OcrAppliedChanges.vue';
import OcrItemsMiniTable from './OcrItemsMiniTable.vue';
import type {
  ApplyOcrFieldResponse,
  OcrItemLike,
  OcrPlanFieldRow,
  OcrResultView,
} from './types';

const props = withDefaults(defineProps<{
  getModal: () => ModalApi;
  entryId: string;
  currentItems: OcrItemLike[];
  readonly?: boolean;
}>(), {
  readonly: false,
});

const loading = ref(true);
const loadError = ref('');
const view = ref<OcrResultView | null>(null);
const adoptingFields = ref<Record<string, boolean>>({});
const adoptingItems = ref(false);
let unmounted = false;

const plan = computed(() => view.value?.plan || null);
const latest = computed(() => view.value?.latest || null);
const failed = computed(() => view.value?.latest_failed || null);

const ocrHasNoItems = computed(() => (
  !(view.value?.ocr_items || []).length && (props.currentItems || []).length > 0
));

const pendingLabel = computed(() => (
  (plan.value?.pending || []).map((f) => OCR_FIELD_LABEL[f] || f).join('、')
));

function formatFieldValue(row: OcrPlanFieldRow, value: string): string {
  if (value === '') return '—';
  return row.field === 'total' ? fmtMoney(value) : value;
}

function isAdoptable(row: OcrPlanFieldRow): boolean {
  return !props.readonly && ['fill', 'autofix', 'local_preferred', 'pending'].includes(row.action);
}

async function load(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  try {
    const res = await Api.getOcrResult(props.entryId) as OcrResultView;
    if (unmounted) return;
    view.value = res;
  } catch (e) {
    if (unmounted) return;
    loadError.value = e instanceof Error ? e.message : String(e);
  } finally {
    if (!unmounted) loading.value = false;
  }
}

onMounted(() => {
  void load();
});

onUnmounted(() => {
  unmounted = true;
});

function onRun(): void {
  void runOcrFromDetail(props.getModal(), props.entryId);
}

async function onAdoptField(field: string): Promise<void> {
  adoptingFields.value = { ...adoptingFields.value, [field]: true };
  try {
    const r = await Api.applyOcrField(props.entryId, field) as ApplyOcrFieldResponse;
    toast(r.pending?.length ? `已采用；剩余待确认 ${r.pending.length} 项` : '已采用并记录', 'ok');
    await reopenEntryDetail(props.getModal(), props.entryId, { relist: true });
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'err');
    adoptingFields.value = { ...adoptingFields.value, [field]: false };
  }
}

async function onAdoptItems(): Promise<void> {
  if (!confirm('用阿里云明细替换当前明细？明细表内的手动修改会被覆盖；人工修改过的「实际物资名称」会保留。')) return;
  adoptingItems.value = true;
  try {
    await Api.applyOcrItems(props.entryId);
    toast('明细已采用', 'ok');
    await reopenEntryDetail(props.getModal(), props.entryId, { relist: true });
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'err');
    adoptingItems.value = false;
  }
}
</script>

<template>
  <div v-if="loading" class="hint">正在读取识别结果…</div>
  <div v-else-if="loadError" class="hint warn">{{ loadError }}</div>
  <template v-else-if="!latest || !plan">
    <div v-if="failed" class="hint warn">上次识别失败：{{ failed.error || '' }}</div>
    <div class="hint">尚未进行阿里云识别。</div>
    <div v-if="!readonly" class="ocr-detail-actions">
      <button id="deOcrRun" type="button" class="btn small" @click="onRun">
        {{ failed ? '重新识别' : '识别此发票' }}
      </button>
    </div>
  </template>
  <template v-else>
    <div class="ocr-detail-meta">
      <span>识别于 {{ latest.created_at }}</span>
      <template v-if="latest.file_name">
        <span class="sep">·</span>
        <span :data-tooltip-overflow="latest.file_name">{{ latest.file_name }}</span>
      </template>
      <span class="sep">·</span>
      <span>
        金额闭合
        <span v-if="plan.closure_pass" class="settings-ok">通过</span>
        <span v-else class="settings-warn">未通过</span>
      </span>
      <template v-if="Number(latest.api_calls || 1) > 1">
        <span class="sep">·</span>
        <span>本次调用 {{ Number(latest.api_calls) }} 次</span>
      </template>
      <span class="sep">·</span>
      <span>本机累计调用 {{ view?.call_count }} 次</span>
    </div>

    <div v-if="view?.stale" class="hint warn">
      发票文件在识别后被替换过，以下结果对应旧文件，建议重新识别。
    </div>
    <div v-if="view?.page_coverage_stale" class="hint warn">
      这份发票共 {{ Number(view.page_count) }} 页，当前结果只识别了 {{ Number(latest.api_calls || 1) }} 页，请重新识别以补齐全部页面。
    </div>

    <OcrAppliedChanges :changes="view?.applied_changes" />

    <div v-if="plan.pending?.length" class="hint">待确认：{{ pendingLabel }}。</div>

    <table class="ocr-diff-table ocr-field-table">
      <colgroup>
        <col class="ocr-field-name" />
        <col class="ocr-field-current" />
        <col class="ocr-field-cloud" />
        <col class="ocr-field-action" />
      </colgroup>
      <thead>
        <tr>
          <th>字段</th>
          <th>当前值</th>
          <th>阿里云值</th>
          <th>处理</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in plan.field_rows || []" :key="row.field" class="ocr-field-row" :class="row.action">
          <td>{{ row.label }}</td>
          <td class="ocr-field-value">{{ formatFieldValue(row, row.local) }}</td>
          <td class="ocr-ocr-col">{{ formatFieldValue(row, row.ocr) }}</td>
          <td>
            <div class="ocr-field-decision">
              <span class="ocr-status" :class="row.action">{{ OCR_ACTION_LABEL[row.action] || row.action }}</span>
              <button
                v-if="isAdoptable(row)"
                type="button"
                class="btn small ghost"
                :data-adopt-field="row.field"
                :disabled="row.ocr === '' || Boolean(adoptingFields[row.field])"
                @click="onAdoptField(row.field)"
              >
                采用
              </button>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <template v-if="!plan.items_differ">
      <div v-if="ocrHasNoItems" class="hint">阿里云未返回明细，已保留软件识别结果，无需处理。</div>
      <div v-else class="hint ok-hint">明细与当前一致。</div>
    </template>
    <template v-else>
      <div class="ocr-compare">
        <div>
          <div class="ocr-compare-title">当前明细</div>
          <OcrItemsMiniTable :items="currentItems" :compare-items="view?.ocr_items" />
        </div>
        <div>
          <div class="ocr-compare-title">阿里云明细</div>
          <OcrItemsMiniTable :items="view?.ocr_items" :compare-items="currentItems" />
        </div>
      </div>
      <div v-if="plan.items_action === 'pending'" class="hint warn">
        明细存在差异，已保留软件识别结果，请核对后决定是否采用阿里云明细。
      </div>
      <div v-if="!plan.closure_pass" class="hint warn">
        阿里云明细未通过金额闭合校验，采用前请逐行核对。
      </div>
      <div v-if="!readonly" class="ocr-detail-actions">
        <button
          id="deOcrAdoptItems"
          type="button"
          class="btn small"
          :disabled="adoptingItems"
          @click="onAdoptItems"
        >
          采用阿里云明细
        </button>
      </div>
    </template>

    <div v-if="!readonly" class="ocr-detail-actions">
      <button id="deOcrRerun" type="button" class="btn small ghost" @click="onRun">重新识别</button>
    </div>
  </template>
</template>
