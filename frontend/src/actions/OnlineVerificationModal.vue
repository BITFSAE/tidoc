<script setup lang="ts">
import { computed, ref } from 'vue';
import SelectField from '../select/SelectField.vue';
import { inspectionCountText } from './helpers';
import type { VerificationInfoResponse, VerificationSaveChoice } from './types';

const props = defineProps<{
  info: VerificationInfoResponse;
  watchDirectory: string;
  trashSource: boolean;
}>();

const existing = computed(() => props.info.existing_inspections || []);
const saveChoiceOptions = computed(() => [
  ...existing.value.map((att) => ({
    value: `replace:${att.id}`,
    label: existing.value.length > 1 ? `替换「${att.name}」` : '替换这份查验单',
  })),
  { value: 'keep', label: '另加一份，保留已有的' },
]);
const archiveLocationHint = computed(() => (
  props.watchDirectory
    ? '设置中的归档目录，或下载、桌面、文档'
    : '下载、桌面或文档'
));

const invoiceNo = ref(props.info.invoice_no || '');
const invoiceDate = ref(props.info.invoice_date || '');
const verificationValue = ref(props.info.verification_value || '');
const lastExisting = props.info.existing_inspections?.[props.info.existing_inspections.length - 1];
const saveChoiceValue = ref(lastExisting ? `replace:${lastExisting.id}` : 'keep');
const autoCaptcha = ref(true);
const locked = ref(false);

const statusVisible = ref(false);
const statusState = ref('');
const statusTitle = ref('');
const statusDetail = ref('');

const statusClass = computed(() => (
  statusVisible.value
    ? `verification-status ${statusState.value || ''}`
    : 'verification-status hidden'
));

function getFields(): Record<string, string> {
  return {
    invoice_no: invoiceNo.value.trim(),
    invoice_date: invoiceDate.value.trim(),
    verification_value: verificationValue.value.trim(),
  };
}

function getSaveChoice(): VerificationSaveChoice | null {
  if (!existing.value.length) return null;
  const raw = saveChoiceValue.value;
  return raw === 'keep'
    ? { mode: 'keep' }
    : { mode: 'replace', replace_id: raw.slice('replace:'.length) };
}

function isAuto(): boolean {
  return Boolean(props.info.auto_available && autoCaptcha.value);
}

function setLocked(nextLocked: boolean): void {
  locked.value = nextLocked;
}

function setStatus(state: string, title: string, detail = ''): void {
  statusVisible.value = true;
  statusState.value = state;
  statusTitle.value = title;
  statusDetail.value = detail;
}

defineExpose({
  getFields,
  getSaveChoice,
  isAuto,
  setLocked,
  setStatus,
});
</script>

<template>
  <div class="verification-fields">
    <label>
      <span>发票号码</span>
      <input
        v-model="invoiceNo"
        data-verification-field="invoice_no"
        :readonly="locked"
      />
    </label>
    <label>
      <span>开票日期 <small>YYYYMMDD</small></span>
      <input
        v-model="invoiceDate"
        data-verification-field="invoice_date"
        inputmode="numeric"
        :readonly="locked"
      />
    </label>
    <label>
      <span>{{ info.verification_value_label || '价税合计' }}</span>
      <input
        v-model="verificationValue"
        data-verification-field="verification_value"
        inputmode="decimal"
        placeholder="按发票价税合计填写"
        :readonly="locked"
      />
    </label>
  </div>

  <div v-if="existing.length" class="verification-existing">
    <b>条目已有 {{ existing.length }} 份查验单</b>
    <ul>
      <li v-for="att in existing" :key="att.id">
        <span :data-tooltip-overflow="att.name">{{ att.name }}</span>
        <small>{{ inspectionCountText(att) }}</small>
      </li>
    </ul>
    <label>
      <span>重新查验后</span>
      <SelectField
        v-model="saveChoiceValue"
        :options="saveChoiceOptions"
        data-verification-save
        aria-label="重新查验后"
        :disabled="locked"
        block
        style="flex: 1; min-width: 0;"
      />
    </label>
    <small>同一天内重新查验，新查验单会是第 2 次或以后，条目的「识别提醒」会写明次数。没查验成功时保留已有的查验单</small>
  </div>

  <label v-if="info.auto_available" class="verification-auto">
    <input
      v-model="autoCaptcha"
      type="checkbox"
      data-verification-auto
      :disabled="locked"
    />
    <span>用 AI 自动填写验证码</span>
    <small>识别后自动提交，看不清或填错时换一张再试，最多 10 次。验证码图片会上传到 AI 服务商，按量计费</small>
  </label>

  <div class="verification-guide">
    <ul>
      <li>
        {{ info.auto_available
          ? '取消勾选，或 AI 没有通过验证码时，可以在官网手动填写，通常不区分大小写'
          : '验证码在官网填写，通常不区分大小写' }}
      </li>
      <template v-if="info.auto_save">
        <li>官网显示发票详情后会自动保存查验单，不需要点击官网「打印」</li>
        <li>请等待「查验单已保存」，材料会归入当前条目</li>
      </template>
      <template v-else>
        <li>查验成功后点击官网「打印」，在系统窗口另存为 PDF</li>
        <li>保存到{{ archiveLocationHint }}后，请等待约 1–2 秒，软件会核对并归入当前条目</li>
      </template>
      <li v-if="!info.auto_save && trashSource">
        归档完成后，原 PDF 会移到系统废纸篓或回收站
      </li>
    </ul>
  </div>

  <div :class="statusClass" data-verification-status>
    <span class="verification-status-dot" />
    <div>
      <b>{{ statusTitle }}</b>
      <small :hidden="!statusDetail">{{ statusDetail }}</small>
    </div>
  </div>
</template>
