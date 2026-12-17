<script setup lang="ts">
import { nextTick, onMounted, reactive } from 'vue';
import { EXPORT_FORMATS } from './helpers';
import type {
  BindleTransferField,
  ExportDialogSelection,
  ExportFormatChoiceState,
  ExportFormatId,
} from './types';

const props = defineProps<{
  entryCount: number;
  defaultName: string;
  askFields: BindleTransferField[];
}>();

const formatStates = reactive<ExportFormatChoiceState[]>(
  EXPORT_FORMATS.map((spec) => ({
    ...spec,
    checked: spec.id === 'bindle',
    fileName: props.defaultName + spec.tail,
  })),
);

const selectedAskFields = reactive<Record<string, boolean>>({});
const inputRefs = new Map<ExportFormatId, HTMLInputElement>();

function setNameInputRef(id: ExportFormatId, el: unknown): void {
  if (el instanceof HTMLInputElement) inputRefs.set(id, el);
  else inputRefs.delete(id);
}

function askFieldKey(field: BindleTransferField): string {
  return field.key || field.field_key || '';
}

function focusFileName(id: ExportFormatId, selectAll = false): void {
  const input = inputRefs.get(id);
  if (!input) return;
  input.focus({ preventScroll: true });
  if (selectAll) input.select();
}

function onToggleFormat(item: ExportFormatChoiceState): void {
  if (item.checked) {
    void nextTick(() => focusFileName(item.id));
  }
}

function getSelection(): ExportDialogSelection {
  const chosenFormats = formatStates
    .filter((item) => item.checked)
    .map((item) => ({
      id: item.id,
      fileName: item.fileName.trim(),
    }));
  const askFields = props.askFields
    .map((field) => askFieldKey(field))
    .filter((key) => key && selectedAskFields[key]);
  return { chosenFormats, askFields };
}

function markSucceeded(ids: ExportFormatId[]): void {
  const done = new Set(ids);
  for (const item of formatStates) {
    if (done.has(item.id)) item.checked = false;
  }
}

onMounted(() => {
  focusFileName('bindle', true);
});

defineExpose({ getSelection, markSucceeded, focusFileName });
</script>

<template>
  <div>
    <div class="export-options">
      <div v-for="item in formatStates" :key="item.id" class="export-choice">
        <label class="export-option">
          <input
            v-model="item.checked"
            type="checkbox"
            :data-export="item.id"
            @change="onToggleFormat(item)"
          />
          <span><b>{{ item.label }}</b><small>{{ item.help }}</small></span>
        </label>
        <label class="export-filename-row" :hidden="!item.checked">
          <span>文件名</span>
          <input
            :ref="(el) => setNameInputRef(item.id, el)"
            v-model="item.fileName"
            :data-export-name="item.id"
            :aria-label="`${item.label}文件名`"
            :disabled="!item.checked"
          />
          <span>{{ item.suffix }}</span>
        </label>
      </div>
    </div>

    <label v-for="field in askFields" :key="askFieldKey(field)" class="chk">
      <input
        v-model="selectedAskFields[askFieldKey(field)]"
        type="checkbox"
        :data-transfer-field="askFieldKey(field)"
      />
      包含 {{ field.label }}（{{ field.record_count || field.count || 0 }} 条）
    </label>

    <p class="export-note">
      共 <b>{{ entryCount }}</b> 条，导出到设置中的「导出目录」；新版绑定包需接收方使用新版软件。
    </p>
  </div>
</template>
