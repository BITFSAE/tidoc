<script setup lang="ts">
import { computed } from 'vue';
import HtmlFragment from './HtmlFragment';
import type { EntryStatsViewModel, WorkspaceBatch } from './types';

const props = defineProps<{
  model: EntryStatsViewModel;
  onOpenReimbursement: (batch: WorkspaceBatch) => void;
  onToggleProfile: (profileId: string) => void;
}>();

const hasPriorBeforeNote = computed(() => !!(props.model.batch || props.model.entryCount || props.model.refundFees));
</script>

<template>
  <button
    v-if="model.batch"
    id="batchStageBtn"
    type="button"
    :class="['batch-stage-pill', `is-${model.batchStage}`]"
    :title="model.batchTitle"
    @click="onOpenReimbursement(model.batch)"
  >
    <HtmlFragment v-if="model.batchReimbursed" :html="model.checkCircleIconHtml" />
    <span>{{ model.batchReimbursed ? `已报销${model.batchDatePart}` : '整理中' }}</span>
  </button>
  <template v-if="model.entryCount">
    <span><b>{{ model.entryCount }}</b> 条</span>
    <span class="sep">·</span>
    <span>合计 <b class="stats-sum">{{ model.totalText }}</b></span>
    <template v-if="model.paidSum">
      <span class="sep">·</span>
      <span>实付 <b style="color:var(--pass)">{{ model.paidText }}</b></span>
    </template>
    <template v-if="model.modifiedCount">
      <span class="sep">·</span>
      <span>已改 <b>{{ model.modifiedCount }}</b></span>
    </template>
  </template>
  <template v-if="model.refundFees">
    <span class="sep">·</span>
    <span>含退票费 <b>{{ model.refundFeesText }}</b></span>
  </template>
  <template v-if="model.batchNote">
    <span v-if="hasPriorBeforeNote" class="sep">·</span>
    <span class="batch-stats-note" :data-tooltip="`批次备注：${model.batchNote}`">
      <HtmlFragment :html="model.noteIconHtml" />{{ model.batchNote }}
    </span>
  </template>
  <template v-for="(person, idx) in model.byPerson" :key="person.profileId">
    <span v-if="hasPriorBeforeNote || model.batchNote || idx > 0" class="sep">·</span>
    <button
      type="button"
      class="stats-person"
      :data-stats-profile="person.profileId"
      :aria-pressed="person.active ? 'true' : 'false'"
      :title="person.active ? '取消报账人筛选' : `只看${person.label}的条目`"
      @click="onToggleProfile(person.profileId)"
    ><b>{{ person.label }}</b> {{ person.count }} 条 · {{ person.totalText }}<template v-if="person.incomplete"> · <i class="stats-person-missing">缺 {{ person.incomplete }}</i></template></button>
  </template>
</template>
