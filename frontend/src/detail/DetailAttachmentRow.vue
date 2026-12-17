<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import SelectField from '../select/SelectField.vue';
import type { SelectOptionItem } from '../select/types';
import { PaymentAiUI } from '../payment-ai-ui';
import { Api } from '../api';
import { fmtMoney, toast } from '../workspace/common';
import { attachmentRoleId } from '../workspace/entries';
import {
  ATTACHMENT_TYPE_OPTS,
  inspectionAttachmentHintInfo,
  isLiveEntryAttachment,
  paymentAttachmentBadgeInfo,
} from './helpers';
import type {
  DetailReopenFn,
  EntryAttachment,
  EntryDetail,
  MaterialRole,
} from './types';

const props = defineProps<{
  entry: EntryDetail;
  attachment: EntryAttachment;
  byRole: boolean;
  reclassifiableRoles: MaterialRole[];
  reimbLocked: boolean;
  onReopen: DetailReopenFn;
}>();

const payBadge = computed(() => (
  props.attachment.type === 'payment_screenshot'
    ? paymentAttachmentBadgeInfo(props.attachment)
    : null
));

const inspectHint = computed(() => (
  props.attachment.type === 'inspection_pdf'
    ? inspectionAttachmentHintInfo(props.attachment, props.entry.invoice_no)
    : null
));

const roleOptions = computed<SelectOptionItem[]>(() => [
  { value: '', label: '调整材料角色' },
  ...props.reclassifiableRoles.map((role) => ({
    value: role.id,
    label: role.label || role.id,
  })),
]);

const typeOptions: readonly SelectOptionItem[] = ATTACHMENT_TYPE_OPTS.map(([value, label]) => ({
  value,
  label,
}));

function resolveSelectedRoleId(): string {
  if (!isLiveEntryAttachment(props.attachment, props.entry)) return '';
  const roleId = attachmentRoleId(props.attachment);
  return props.reclassifiableRoles.some((role) => role.id === roleId) ? roleId : '';
}

const selectedRoleId = ref(resolveSelectedRoleId());
const selectedType = ref(props.attachment.type || '');

watch(
  () => [props.attachment, props.reclassifiableRoles, props.entry.scheme_revision_id],
  () => {
    selectedRoleId.value = resolveSelectedRoleId();
    selectedType.value = props.attachment.type || '';
  },
);

async function preparePaymentAi(kind: string, path?: string): Promise<string | null> {
  if (kind !== 'payment_screenshot' || !path) return null;
  return PaymentAiUI.prepare([path]);
}

async function runRowAction(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err), 'err');
  }
}

function onChangeRole(roleId: string): Promise<void> {
  if (!roleId) {
    selectedRoleId.value = resolveSelectedRoleId();
    return Promise.resolve();
  }
  return runRowAction(async () => {
    try {
      const jobId = await preparePaymentAi(roleId, props.attachment.abs_path);
      await Api.reclassifyAttachment(props.attachment.id, roleId, jobId);
      toast('材料角色已更新', 'ok');
      await props.onReopen({ affectsStatus: true });
    } catch (err) {
      selectedRoleId.value = resolveSelectedRoleId();
      throw err;
    }
  });
}

function onChangeType(nextType: string): Promise<void> {
  return runRowAction(async () => {
    try {
      const jobId = await preparePaymentAi(nextType, props.attachment.abs_path);
      const result = await Api.updateAttachment(props.attachment.id, {
        type: nextType,
        payment_ai_job_id: jobId ?? undefined,
      });
      const reset = result.paid_amount_reset;
      toast(
        reset?.reset ? `材料类型已更新，实付已恢复为 ${fmtMoney(reset.value)}` : '材料类型已更新',
        'ok',
      );
      await props.onReopen({ affectsStatus: true });
    } catch (err) {
      selectedType.value = props.attachment.type || '';
      throw err;
    }
  });
}

function onChangeNote(ev: Event): Promise<void> {
  const note = (ev.target as HTMLInputElement).value;
  return runRowAction(async () => {
    await Api.updateAttachment(props.attachment.id, { note });
    toast('材料备注已保存', 'ok');
  });
}

function onOpen(): Promise<void> {
  return runRowAction(() => Api.openAttachment(props.attachment.id).then(() => undefined));
}

function onReveal(): Promise<void> {
  return runRowAction(() => Api.revealAttachment(props.attachment.id).then(() => undefined));
}

function onReplace(): Promise<void> {
  return runRowAction(async () => {
    const type = props.attachment.type;
    const res = await Api.pickFiles(false);
    const path = (res.paths || [])[0];
    if (!path) return;
    const jobId = await preparePaymentAi(type, path);
    const result = await Api.updateAttachment(props.attachment.id, {
      src_path: path,
      type,
      payment_ai_job_id: jobId ?? undefined,
    });
    toast(result.cleanup_warning || '材料已替换', result.cleanup_warning ? 'err' : 'ok');
    await props.onReopen({ affectsStatus: true });
  });
}

function onDelete(): Promise<void> {
  return runRowAction(async () => {
    const result = await Api.deleteAttachment(props.attachment.id);
    await props.onReopen({ affectsStatus: true });
    const reset = result.paid_amount_reset;
    const message = reset?.reset
      ? `已删除最后一张付款截图，实付已恢复为 ${fmtMoney(reset.value)}`
      : '已删除';
    toast(
      result.cleanup_warning ? `${message}；${result.cleanup_warning}` : message,
      result.cleanup_warning ? 'err' : 'ok',
    );
  });
}
</script>

<template>
  <div class="attach-item">
    <span class="attach-name" :data-tooltip-overflow="attachment.original_name">
      {{ attachment.original_name }}<span
        v-if="payBadge"
        class="attachment-ai-amount"
        :class="{ warn: payBadge.warn }"
        :data-tooltip="payBadge.tip"
      >{{ payBadge.text }}{{ payBadge.suffix }}</span><small
        v-if="attachment.type === 'payment_screenshot' && attachment.recognition_message"
        class="attachment-ai-hint"
      >{{ attachment.recognition_message }}</small><small
        v-if="inspectHint"
        class="attachment-ai-hint attachment-inspection-hint"
        :class="{ warn: inspectHint.warn }"
      >{{ inspectHint.text }}</small>
    </span>
    <div class="attach-actions">
      <SelectField
        v-if="byRole"
        v-model="selectedRoleId"
        class="attach-type-select"
        :data-att-role="attachment.id"
        :options="roleOptions"
        aria-label="调整材料角色"
        :disabled="reimbLocked"
        block
        @change="onChangeRole"
      />
      <SelectField
        v-else
        v-model="selectedType"
        class="attach-type-select"
        :data-att-type="attachment.id"
        :options="typeOptions"
        aria-label="材料类型"
        :disabled="reimbLocked"
        block
        @change="onChangeType"
      />
      <input
        class="attach-note"
        :data-att-note="attachment.id"
        :value="attachment.note || ''"
        placeholder="材料备注"
        @change="onChangeNote"
      />
      <button class="btn small ghost" :data-open-att="attachment.id" @click="onOpen">打开</button>
      <button class="btn small ghost" :data-reveal-att="attachment.id" @click="onReveal">位置</button>
      <template v-if="!reimbLocked">
        <button class="btn small ghost" :data-replace-att="attachment.id" @click="onReplace">替换</button>
        <button class="btn small danger" :data-del-att="attachment.id" @click="onDelete">删除</button>
      </template>
    </div>
  </div>
</template>
