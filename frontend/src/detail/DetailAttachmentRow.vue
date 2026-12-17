<script setup lang="ts">
import { computed } from 'vue';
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
  AttachmentDeleteResult,
  AttachmentMutationResult,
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

function isLive(att: EntryAttachment): boolean {
  return isLiveEntryAttachment(att, props.entry);
}

async function onChangeRole(ev: Event): Promise<void> {
  const roleId = (ev.target as HTMLSelectElement).value;
  if (!roleId) return;
  try {
    const jobId = roleId === 'payment_screenshot' && props.attachment.abs_path
      ? await PaymentAiUI.prepare([props.attachment.abs_path])
      : null;
    await Api.reclassifyAttachment(props.attachment.id, roleId, jobId);
    toast('材料角色已更新', 'ok');
    await props.onReopen({ affectsStatus: true });
  } catch (err) {
    toast((err as Error).message, 'err');
  }
}

async function onChangeType(ev: Event): Promise<void> {
  const nextType = (ev.target as HTMLSelectElement).value;
  try {
    const jobId = nextType === 'payment_screenshot' && props.attachment.abs_path
      ? await PaymentAiUI.prepare([props.attachment.abs_path])
      : null;
    const result = (await Api.updateAttachment(props.attachment.id, {
      type: nextType,
      payment_ai_job_id: jobId,
    })) as AttachmentMutationResult;
    const reset = result.paid_amount_reset;
    toast(
      reset?.reset ? `材料类型已更新，实付已恢复为 ${fmtMoney(reset.value)}` : '材料类型已更新',
      'ok',
    );
    await props.onReopen({ affectsStatus: true });
  } catch (err) {
    toast((err as Error).message, 'err');
  }
}

async function onChangeNote(ev: Event): Promise<void> {
  const note = (ev.target as HTMLInputElement).value;
  try {
    await Api.updateAttachment(props.attachment.id, { note });
    toast('材料备注已保存', 'ok');
  } catch (err) {
    toast((err as Error).message, 'err');
  }
}

async function onOpen(): Promise<void> {
  try {
    await Api.openAttachment(props.attachment.id);
  } catch (err) {
    toast((err as Error).message, 'err');
  }
}

async function onReveal(): Promise<void> {
  try {
    await Api.revealAttachment(props.attachment.id);
  } catch (err) {
    toast((err as Error).message, 'err');
  }
}

async function onReplace(): Promise<void> {
  try {
    const type = props.attachment.type;
    const res = await Api.pickFiles(false);
    const path = (res.paths || [])[0];
    if (!path) return;
    const jobId = type === 'payment_screenshot' ? await PaymentAiUI.prepare([path]) : null;
    const result = (await Api.updateAttachment(props.attachment.id, {
      src_path: path,
      type,
      payment_ai_job_id: jobId,
    })) as AttachmentMutationResult;
    toast(result.cleanup_warning || '材料已替换', result.cleanup_warning ? 'err' : 'ok');
    await props.onReopen({ affectsStatus: true });
  } catch (err) {
    toast((err as Error).message, 'err');
  }
}

async function onDelete(): Promise<void> {
  try {
    const result = (await Api.deleteAttachment(props.attachment.id)) as AttachmentDeleteResult;
    await props.onReopen({ affectsStatus: true });
    const reset = result.paid_amount_reset;
    const message = reset?.reset
      ? `已删除最后一张付款截图，实付已恢复为 ${fmtMoney(reset.value)}`
      : '已删除';
    toast(
      result.cleanup_warning ? `${message}；${result.cleanup_warning}` : message,
      result.cleanup_warning ? 'err' : 'ok',
    );
  } catch (err) {
    toast((err as Error).message, 'err');
  }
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
      <select
        v-if="byRole"
        class="attach-type-select"
        :data-att-role="attachment.id"
        aria-label="调整材料角色"
        :disabled="reimbLocked"
        @change="onChangeRole"
      >
        <option value="">调整材料角色</option>
        <option
          v-for="role in reclassifiableRoles"
          :key="role.id"
          :value="role.id"
          :selected="role.id === attachmentRoleId(attachment) && isLive(attachment)"
        >{{ role.label }}</option>
      </select>
      <select
        v-else
        class="attach-type-select"
        :data-att-type="attachment.id"
        :disabled="reimbLocked"
        @change="onChangeType"
      >
        <option
          v-for="[v, l] in ATTACHMENT_TYPE_OPTS"
          :key="v"
          :value="v"
          :selected="v === attachment.type"
        >{{ l }}</option>
      </select>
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
