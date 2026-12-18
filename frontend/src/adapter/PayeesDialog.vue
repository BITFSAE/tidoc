<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { Api } from '../api';
import { confirmDialog, toast } from '../app';
import SelectField from '../select/SelectField.vue';
import type { SelectOptionItem } from '../select/types';
import { accountTypeLabels, errorMessage, payeeModes } from './logic';
import type { PayeeRecord, ProfileRecord, SchemeRecord } from './types';

const props = defineProps<{
  schemeId: string;
  initialPeople: PayeeRecord[];
  initialScheme: SchemeRecord;
  initialClaimants: ProfileRecord[];
  onEditPayee: (person: PayeeRecord | null, schemeId: string, onSaved: () => Promise<void>) => void;
}>();

const people = ref<PayeeRecord[]>(props.initialPeople);
const scheme = ref<SchemeRecord>(props.initialScheme);
const claimants = ref<ProfileRecord[]>(props.initialClaimants);
const errorMsg = ref('');
const errorRef = ref<HTMLElement | null>(null);

const personnelLabel = computed(
  () => String(scheme.value.definition.effective_settings['payee.personnel_number_label'] || '人员编号'),
);
const modes = computed(() => payeeModes(scheme.value.definition));
const byClaimant = computed(() => modes.value.has('by_claimant'));
const single = computed(() => !byClaimant.value || modes.value.has('single'));
const payeeOptions = computed<SelectOptionItem[]>(() => [
  { value: '', label: '未选择' },
  ...people.value.map((p) => ({
    value: p.id,
    label: `${p.name}${tail(p) ? ' · ' + tail(p) : ''}`,
  })),
]);

function tail(person: PayeeRecord): string {
  if (person.account_number) return `尾号 ${person.account_number.slice(-4)}`;
  return (person.account_type && accountTypeLabels[person.account_type]) || '';
}

function detailText(person: PayeeRecord): string {
  return (
    [
      person.bank_name,
      tail(person),
      person.personnel_id ? `${personnelLabel.value} ${person.personnel_id}` : '',
    ]
      .filter(Boolean)
      .join(' · ') || '未填写账户信息'
  );
}

function setError(error: unknown): void {
  errorMsg.value = errorMessage(error);
  nextTick(() => errorRef.value?.focus());
}

async function reload(): Promise<void> {
  const [nextPeople, nextScheme, nextClaimants] = await Promise.all([
    Api.listPayees(),
    Api.schemeDetails(props.schemeId),
    Api.listProfiles(),
  ]);
  people.value = nextPeople;
  scheme.value = nextScheme;
  claimants.value = nextClaimants;
}

async function removePerson(person: PayeeRecord): Promise<void> {
  const ok = await confirmDialog({
    title: `删除收款对象「${person.name}」？`,
    message: '删除后不可恢复。已被方案、批次或报账人指定使用的收款对象需要先解除指定。',
    confirmText: '删除',
    danger: true,
  });
  if (!ok) return;
  try {
    await Api.deletePayee(person.id);
    await reload();
    toast('已删除', 'ok');
  } catch (e) {
    setError(e);
  }
}

async function saveDefaultPayee(value: string): Promise<void> {
  try {
    await Api.setSchemePayee(props.schemeId, value || null);
    toast('已保存', 'ok');
  } catch (e) {
    setError(e);
  }
}

function setClaimantPayee(claimantId: string, value: string): void {
  if (!scheme.value.profile_payee_mappings) scheme.value.profile_payee_mappings = {};
  scheme.value.profile_payee_mappings[claimantId] = value || null;
}

async function saveClaimantPayee(claimantId: string, value: string): Promise<void> {
  try {
    await Api.setPayeeMapping(props.schemeId, claimantId, value || null);
    toast('已保存', 'ok');
  } catch (e) {
    setError(e);
  }
}

defineExpose({ reload });
</script>

<template>
  <div class="settings-shell payees-dialog">
    <div v-if="errorMsg" ref="errorRef" class="schema-errors" tabindex="-1" role="alert">
      {{ errorMsg }}
    </div>
    <p class="scheme-desc">只保存在本机，不会写入绑定包。</p>

  <section class="settings-block">
    <div class="settings-block-title">收款对象 · {{ people.length }} 位</div>
    <div v-if="!people.length" class="settings-list-empty">还没有收款对象</div>
    <div v-for="person in people" :key="person.id" class="settings-row">
      <div class="settings-row-copy">
        <b>{{ person.name || '（未命名）' }}</b>
        <span>{{ detailText(person) }}</span>
      </div>
      <div class="settings-row-controls">
        <button
          type="button"
          class="btn small ghost"
          @click="onEditPayee(person, schemeId, reload)"
        >
          编辑
        </button>
        <button type="button" class="btn small ghost danger" @click="removePerson(person)">
          删除
        </button>
      </div>
    </div>
  </section>

  <section class="settings-block">
    <div class="settings-block-title">
      {{ byClaimant ? (single ? '默认与按报账人指定' : '按报账人指定') : '导出时使用' }}
    </div>
    <div v-if="single" class="settings-row">
      <div class="settings-row-copy">
        <b>默认收款对象</b>
        <span v-if="byClaimant">统一收款的输出使用；分别收款的输出不用它</span>
      </div>
      <div class="settings-row-control">
        <SelectField
          class="settings-select"
          aria-label="默认收款对象"
          :model-value="scheme.default_payee_id || ''"
          :options="payeeOptions"
          block
          @update:model-value="scheme.default_payee_id = $event || null"
          @change="saveDefaultPayee($event)"
        />
      </div>
    </div>
    <template v-if="byClaimant">
      <div v-for="claimant in claimants" :key="claimant.id" class="settings-row">
        <div class="settings-row-copy">
          <b>{{ claimant.name }}</b>
          <span>每位报账人都要指定</span>
        </div>
        <div class="settings-row-control">
          <SelectField
            class="settings-select"
            :aria-label="claimant.name"
            :model-value="scheme.profile_payee_mappings?.[claimant.id] || ''"
            :options="payeeOptions"
            block
            @update:model-value="setClaimantPayee(claimant.id, $event)"
            @change="saveClaimantPayee(claimant.id, $event)"
          />
        </div>
      </div>
    </template>
  </section>
  </div>
</template>
