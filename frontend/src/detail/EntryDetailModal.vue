<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { AdapterUI } from '../adapter-ui';
import EntryAdapterSection from '../adapter/EntryAdapterSection.vue';
import OcrDetailPanel from '../workspace/ocr/OcrDetailPanel.vue';
import { Api } from '../api';
import { RailwayUI } from '../railway-ui';
import RailwayDetailSummary from '../railway/RailwayDetailSummary.vue';
import { profileState } from '../workspace/state';
import { CHECK_LABEL, toast } from '../workspace/common';
import CheckLines from '../entries/CheckLines.vue';
import { syncEntryAfterChange } from '../workspace/entries';
import LockedField from './LockedField.vue';
import EditableField from './EditableField.vue';
import DetailAttachments from './DetailAttachments.vue';
import DetailItemsTable from './DetailItemsTable.vue';
import DetailPaymentAi from './DetailPaymentAi.vue';
import DetailHistory from './DetailHistory.vue';
import DetailProfilePicker from './DetailProfilePicker.vue';
import { completenessLineText } from './helpers';
import type {
  DetailReopenFn,
  DetailSaveTracker,
  EntryBatchSummary,
  EntryDetail,
  ModalApi,
  Profile,
} from './types';

const props = defineProps<{
  entry: EntryDetail;
  reimbBatch: EntryBatchSummary | null;
  reimbLocked: boolean;
  railway: boolean;
  banner: ReturnType<typeof import('../hub/entries').detailBanner>;
  showOcrSection: boolean;
  showPayAiSection: boolean;
  payAiFlagged: boolean;
  profiles?: Profile[];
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
    const detail = await Api.reviewCheckLines(props.entry.id, texts, reviewed, profileState.currentProfileId);
    reviewEntry.value = detail;
    await syncEntryAfterChange(props.entry.id, { affectsStatus: true }, detail);
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), 'err');
  } finally {
    reviewing.value = false;
  }
}

const availableProfiles = computed(() => props.profiles ?? profileState.profiles);
const resolveProfileId = (id?: string | null) => id || profileState.currentProfileId || availableProfiles.value[0]?.id || '';
const selectedProfileId = ref(resolveProfileId(props.entry.profile_id));

watch(() => props.entry.profile_id, (next) => {
  selectedProfileId.value = resolveProfileId(next);
});

const fields = computed(() => props.entry.fields || {});
const ticketNumber = computed(() => (
  props.railway ? (RailwayUI.facts(props.entry).ticket_number || '未识别') : ''
));
const completenessText = computed(() => completenessLineText(props.entry));

function runDetailSave(action: () => Promise<void>, successMessage: string): Promise<boolean> {
  return props.trackDetailSave(async () => {
    try {
      await action();
      toast(successMessage, 'ok');
      return true;
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'err');
      return false;
    }
  });
}

function onProfileChange(profileId: string): void {
  if (props.reimbLocked) return;
  void runDetailSave(async () => {
    try {
      await Api.updateEntryProfile(props.entry.id, profileId, profileState.currentProfileId);
      await props.onReopen({ relist: true });
    } catch (err) {
      selectedProfileId.value = resolveProfileId(props.entry.profile_id);
      throw err;
    }
  }, '报账人已更新');
}

function onLockedCommit(field: string, nextValue: string): Promise<boolean> {
  return runDetailSave(async () => {
    await Api.correctLocked(props.entry.id, field, nextValue, profileState.currentProfileId);
    await props.onReopen({ relist: true });
  }, '已修改并记下');
}

function onEditableCommit(field: string, nextValue: string): Promise<boolean> {
  return runDetailSave(async () => {
    await Api.updateField(props.entry.id, field, nextValue, profileState.currentProfileId);
    await syncEntryAfterChange(props.entry.id, {
      searchable: field === 'actual_item_name' || field === 'notes',
      notes: field === 'notes',
      affectsStatus: field === 'paid_amount',
    });
  }, '已保存');
}
</script>

<template>
  <p v-if="reimbLocked && reimbBatch" class="reimb-detail-lock-notice">
    所属批次「{{ reimbBatch.name }}」已{{ reimbBatch.reimbursement_date ? `于 ${reimbBatch.reimbursement_date} ` : '' }}报销并锁定，仅可修改备注和标签。
  </p>
  <div v-if="banner" class="hub-detail-bar" :class="'is-' + banner.state">
    <div class="hub-detail-copy">
      <b>共享区 · {{ banner.space }}</b>
      <span class="badge" :class="'hub-' + banner.state" :title="banner.badgeTip || undefined">{{ banner.label }}</span>
      <span v-if="banner.owner" class="hub-detail-meta">共享报账人 {{ banner.owner }}</span>
      <div v-if="banner.note" class="hub-detail-note">审核意见：{{ banner.note }}</div>
    </div>
    <div class="hub-detail-actions">
      <button v-if="banner.canApprove" type="button" class="btn small primary" data-hub-detail-approve title="审核通过并锁定（通过后队员不可修改，管理员可恢复待审核）" @click="banner.approve">审核通过</button>
      <button v-if="banner.canApprove" type="button" class="btn small ghost" data-hub-detail-return title="退回给队员修改并填写原因" @click="banner.returnEntry">退回修改</button>
      <button v-if="banner.canRevert" type="button" class="btn small ghost" data-hub-detail-revert title="解除锁定并恢复为待审核，允许队员修改或重新审查" @click="banner.revert">恢复待审核</button>
      <button v-if="banner.canPush" type="button" class="btn small ghost" data-hub-detail-push :title="banner.pushTitle" @click="banner.push">上传更新</button>
      <button v-if="banner.canReview" type="button" class="btn small ghost" data-hub-detail-review @click="banner.review">审核状态</button>
      <button v-if="banner.canPush" type="button" class="btn small ghost" data-hub-detail-withdraw @click="banner.withdraw">撤回</button>
    </div>
  </div>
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
          <DetailProfilePicker
            v-model="selectedProfileId"
            :profiles="availableProfiles"
            select-id="deProfile"
            select-class="detail-profile-select"
            :disabled="reimbLocked"
            @change="onProfileChange"
          />
        </template>
      </div>
      <div data-check-block><CheckLines :entry="reviewEntry" :busy="reviewing" :on-review="review" /></div>
    </div>

    <div class="detail-section">
      <h3>{{ railway ? '报账信息' : '需要手动确认' }}<span class="h3-line"></span></h3>
      <div v-if="railway" class="kv compact railway-owner">
        <span class="k">报账人</span>
        <DetailProfilePicker
          v-model="selectedProfileId"
          :profiles="availableProfiles"
          select-id="deProfile"
          select-class="detail-profile-select"
          :disabled="reimbLocked"
          @change="onProfileChange"
        />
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
    <div id="deOcrBody" class="ocr-detail-body">
      <OcrDetailPanel
        :get-modal="getModal"
        :entry-id="entry.id"
        :current-items="entry.items || []"
        :readonly="reimbLocked"
      />
    </div>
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
  <details class="detail-section minor-section adapter-entry">
    <EntryAdapterSection
      :entry="entry"
      :locked="reimbLocked"
      :on-edit-fields="() => AdapterUI.editFields('entry', entry.id, null, null, () => onReopen({ affectsStatus: true }))"
      :on-rebind="() => AdapterUI.rebind([entry.id])"
    />
  </details>
</template>
