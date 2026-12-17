<script setup lang="ts">
import { computed, shallowRef, ref } from 'vue';
import { Api } from '../api';
import { RailwayUI } from '../railway-ui';
import RailwayDetailSummary from '../railway/RailwayDetailSummary.vue';
import { State } from '../workspace/state';
import { CHECK_LABEL, toast } from '../workspace/common';
import { profileOptionsHtml } from '../workspace/startup';
import CheckLines from '../entries/CheckLines.vue';
import { syncEntryAfterChange } from '../workspace/entries';
import LockedField from './LockedField.vue';
import EditableField from './EditableField.vue';
import DetailAttachments from './DetailAttachments.vue';
import DetailItemsTable from './DetailItemsTable.vue';
import DetailPaymentAi from './DetailPaymentAi.vue';
import DetailHistory from './DetailHistory.vue';
import { completenessLineText } from './helpers';
import type {
  DetailReopenFn,
  DetailSaveTracker,
  EntryBatchSummary,
  EntryDetail,
  ModalApi,
} from './types';

const props = defineProps<{
  entry: EntryDetail;
  reimbBatch: EntryBatchSummary | null;
  reimbLocked: boolean;
  railway: boolean;
  hubBannerHtml: string;
  showOcrSection: boolean;
  showPayAiSection: boolean;
  payAiFlagged: boolean;
  trackDetailSave: DetailSaveTracker;
  getModal: () => ModalApi;
  onReopen: DetailReopenFn;
  onOnlineVerification: () => void;
}>();

const reviewEntry = shallowRef(props.entry);
const reviewing = ref(false);
const badge = computed(() => {
  const { check_status: status, check_open: open } = reviewEntry.value;
  if (!status || status === 'pass' || (status === 'warning' && !open?.length)) return null;
  return status;
});

async function review(texts: string[], reviewed: boolean) {
  if (props.reimbLocked || reviewing.value) return;
  reviewing.value = true;
  try {
    const detail = await Api.reviewCheckLines(props.entry.id, texts, reviewed, State.currentProfileId);
    reviewEntry.value = detail;
    await syncEntryAfterChange(props.entry.id, { affectsStatus: true }, detail);
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), 'err');
  } finally {
    reviewing.value = false;
  }
}

const fields = computed(() => props.entry.fields || {});
const ticketNumber = computed(() => (
  props.railway ? (RailwayUI.facts(props.entry as any).ticket_number || '未识别') : ''
));
const profileOptionsMarkup = profileOptionsHtml(props.entry.profile_id);
const completenessText = computed(() => completenessLineText(props.entry));

function onProfileChange(ev: Event): void {
  if (props.reimbLocked) return;
  const profileId = (ev.target as HTMLSelectElement).value;
  void props.trackDetailSave(async () => {
    try {
      await Api.updateEntryProfile(props.entry.id, profileId, State.currentProfileId);
      toast('报账人已更新', 'ok');
      await props.onReopen({ relist: true });
      return true;
    } catch (err) {
      toast((err as Error).message, 'err');
      return false;
    }
  });
}

function onLockedCommit(field: string, nextValue: string): Promise<boolean> {
  return props.trackDetailSave(async () => {
    try {
      await Api.correctLocked(props.entry.id, field, nextValue, State.currentProfileId);
      toast('已修改并记下', 'ok');
      await props.onReopen({ relist: true });
      return true;
    } catch (err) {
      toast((err as Error).message, 'err');
      return false;
    }
  });
}

function onEditableCommit(field: string, nextValue: string): Promise<boolean> {
  return props.trackDetailSave(async () => {
    try {
      await Api.updateField(props.entry.id, field, nextValue, State.currentProfileId);
      toast('已保存', 'ok');
      await syncEntryAfterChange(props.entry.id, {
        searchable: field === 'actual_item_name' || field === 'notes',
        notes: field === 'notes',
        affectsStatus: field === 'paid_amount',
      });
      return true;
    } catch (err) {
      toast((err as Error).message, 'err');
      return false;
    }
  });
}
</script>

<template>
  <p v-if="reimbLocked && reimbBatch" class="reimb-detail-lock-notice">
    所属批次「{{ reimbBatch.name }}」已{{ reimbBatch.reimbursement_date ? `于 ${reimbBatch.reimbursement_date} ` : '' }}报销并锁定，仅可修改备注和标签。
  </p>
  <div v-if="hubBannerHtml" style="display:contents" v-html="hubBannerHtml"></div>
  <RailwayDetailSummary v-if="railway" :entry="entry">
    <template #amount>
      <LockedField
        :label="RailwayUI.facts(entry).business_type === 'refund' ? '手续费金额' : '票价'"
        field="total" :value="entry.total" mono money
        :reimb-locked="reimbLocked" :on-commit="onLockedCommit"
      />
    </template>
  </RailwayDetailSummary>

  <div class="detail-top-grid">
    <div class="detail-section">
      <h3>{{ railway ? '发票信息' : '关键信息' }} <span data-detail-check-badge><span v-if="badge" class="badge" :class="badge">{{ CHECK_LABEL[badge] }}</span></span><span class="h3-line"></span></h3>
      <div class="kv compact">
        <LockedField
          label="发票号码"
          field="invoice_no"
          :value="entry.invoice_no"
          mono
          :reimb-locked="reimbLocked"
          :on-commit="onLockedCommit"
        />
        <LockedField
          :label="railway ? '开票日期' : '发票日期'"
          field="invoice_date"
          :value="entry.invoice_date"
          :reimb-locked="reimbLocked"
          :on-commit="onLockedCommit"
        />
        <LockedField
          v-if="!railway || entry.seller"
          label="销售方"
          field="seller"
          :value="entry.seller"
          :reimb-locked="reimbLocked"
          :on-commit="onLockedCommit"
        />
        <LockedField
          v-if="!railway"
          label="价税合计"
          field="total"
          :value="entry.total"
          mono
          money
          :reimb-locked="reimbLocked"
          :on-commit="onLockedCommit"
        />
        <LockedField
          label="购买方"
          field="buyer_name"
          :value="entry.buyer_name"
          :reimb-locked="reimbLocked"
          :on-commit="onLockedCommit"
        />
        <template v-if="railway">
          <LockedField
            label="购买方税号"
            field="buyer_tax_id"
            :value="entry.buyer_tax_id"
            mono
            :reimb-locked="reimbLocked"
            :on-commit="onLockedCommit"
          />
          <span class="k">电子客票号</span>
          <span class="railway-number">{{ ticketNumber }}</span>
        </template>
        <template v-if="!railway">
          <span class="k">报账人</span>
          <span class="profile-picker-row compact">
            <select
              id="deProfile"
              class="detail-profile-select"
              :disabled="reimbLocked"
              @change="onProfileChange"
              v-html="profileOptionsMarkup"
            ></select>
            <button
              v-if="!reimbLocked"
              type="button"
              class="btn small ghost profile-create-btn"
              data-create-profile
              data-profile-target="#deProfile"
            >新建</button>
          </span>
        </template>
      </div>
      <div data-check-block><CheckLines :entry="reviewEntry" :busy="reviewing" :on-review="review" /></div>
    </div>

    <div class="detail-section">
      <h3>{{ railway ? '报账信息' : '需要手动确认' }}<span class="h3-line"></span></h3>
      <div v-if="railway" class="kv compact railway-owner">
        <span class="k">报账人</span>
        <span class="profile-picker-row compact">
          <select
            id="deProfile"
            class="detail-profile-select"
            :disabled="reimbLocked"
            @change="onProfileChange"
            v-html="profileOptionsMarkup"
          ></select>
          <button
            v-if="!reimbLocked"
            type="button"
            class="btn small ghost profile-create-btn"
            data-create-profile
            data-profile-target="#deProfile"
          >新建</button>
        </span>
      </div>
      <div class="form-grid compact">
        <EditableField
          label="实付金额"
          field="paid_amount"
          :field-value="fields.paid_amount"
          :reimb-locked="reimbLocked"
          :on-commit="onEditableCommit"
        />
        <EditableField
          :label="railway ? '报销用途' : '实际物资名称'"
          field="actual_item_name"
          :field-value="fields.actual_item_name"
          :reimb-locked="reimbLocked"
          :on-commit="onEditableCommit"
        />
      </div>
      <EditableField
        label="条目备注"
        field="notes"
        :field-value="fields.notes"
        full
        :reimb-locked="reimbLocked"
        :on-commit="onEditableCommit"
      />
      <div data-detail-completeness>
        <p v-if="completenessText" style="margin-top:10px;color:var(--ink-soft)">{{ completenessText }}</p>
      </div>
    </div>
  </div>

  <DetailAttachments
    :entry="entry"
    :railway="railway"
    :reimb-locked="reimbLocked"
    :get-modal="getModal"
    :on-reopen="onReopen"
    :on-online-verification="onOnlineVerification"
  />

  <DetailItemsTable
    :entry-id="entry.id"
    :items="entry.items || []"
    :reimb-locked="reimbLocked"
    :track-detail-save="trackDetailSave"
    :on-reopen="onReopen"
  />

  <details
    v-if="showOcrSection"
    id="deOcrSection"
    class="detail-section minor-section"
    :class="{ 'ocr-has-pending': entry.ocr_pending }"
    :open="Boolean(entry.ocr_pending)"
  >
    <summary>阿里云识别<template v-if="entry.ocr_pending"> <span class="badge warning">待确认</span></template></summary>
    <div id="deOcrBody" class="ocr-detail-body"><div class="hint">正在读取识别结果…</div></div>
  </details>

  <details
    v-if="showPayAiSection"
    id="dePayAiSection"
    class="detail-section minor-section"
    :open="payAiFlagged"
  >
    <summary>付款截图识别<template v-if="payAiFlagged"> <span class="badge warning">需核对</span></template></summary>
    <div id="dePayAiBody" class="ocr-detail-body">
      <DetailPaymentAi :entry-id="entry.id" :readonly="reimbLocked" :on-reopen="onReopen" />
    </div>
  </details>

  <DetailHistory :history="entry.history || []" />
</template>
