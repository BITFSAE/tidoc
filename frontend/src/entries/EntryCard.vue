<script setup lang="ts">
import { onMounted, onUnmounted, onUpdated, ref } from 'vue';
import RailwayCardMain from '../railway/RailwayCardMain.vue';
import EntryBadges from './EntryBadges.vue';
import HtmlFragment from './HtmlFragment';
import type {
  AttachmentCardAction,
  EntryCardAction,
  EntryCardHandlers,
  EntryCardViewModel,
} from './types';

const props = defineProps<{
  model: EntryCardViewModel;
  handlers: EntryCardHandlers;
}>();

const cardRef = ref<HTMLDivElement | null>(null);
const mainRef = ref<HTMLDivElement | null>(null);
const rightRef = ref<HTMLDivElement | null>(null);

function onActionClick(ev: MouseEvent, action: EntryCardAction): void {
  ev.stopPropagation();
  if (ev.detail > 1) {
    ev.preventDefault();
    return;
  }
  props.handlers.onCardAction(action, ev.currentTarget as HTMLElement | null);
}

function onAttachmentContextMenu(action: AttachmentCardAction): void {
  props.handlers.onAttachmentContextMenu(action);
}

function onRightClickCapture(ev: MouseEvent): void {
  if (!props.model.reimbLocked) return;
  const btn = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-card-action]') : null;
  if (!btn || btn.dataset.cardAction === 'detail') return;
  ev.preventDefault();
  ev.stopPropagation();
  ev.stopImmediatePropagation();
  props.handlers.onLockedAction();
}

function onCardClick(ev: MouseEvent): void {
  const card = cardRef.value;
  if (!card) return;
  props.handlers.onCardClick(card, ev.shiftKey);
}

function onCardFocus(): void {
  const card = cardRef.value;
  if (!card) return;
  props.handlers.onCardFocus(card);
}

function onCardBlur(): void {
  cardRef.value?.classList.remove('detail-return-focus');
}

function onCardDragOver(): void {
  cardRef.value?.classList.add('card-dragging');
}

function onCardDragLeave(): void {
  cardRef.value?.classList.remove('card-dragging');
}

function onCardDrop(ev: DragEvent): void {
  const card = cardRef.value;
  if (!card) return;
  card.classList.remove('card-dragging');
  props.handlers.onCardDrop(ev);
}

let mountedCard: HTMLDivElement | null = null;
let mountedId = '';

onMounted(() => {
  if (cardRef.value && rightRef.value && mainRef.value) {
    mountedCard = cardRef.value;
    mountedId = props.model.id;
    props.handlers.onMount(cardRef.value, rightRef.value, mainRef.value);
  }
});

onUpdated(() => {
  if (cardRef.value && rightRef.value && mainRef.value) {
    mountedCard = cardRef.value;
    mountedId = props.model.id;
    props.handlers.onUpdate?.(cardRef.value, rightRef.value, mainRef.value);
  }
});

onUnmounted(() => {
  if (mountedCard) {
    props.handlers.onUnmount?.(mountedCard, mountedId || props.model.id);
    mountedCard = null;
  }
});
</script>

<template>
  <div
    ref="cardRef"
    :class="['entry-card', model.titleClass, { selected: model.selected }]"
    :data-entry-id="model.id"
    tabindex="-1"
    role="option"
    :aria-selected="model.selected ? 'true' : 'false'"
    :aria-label="model.ariaLabel"
    aria-keyshortcuts="Enter Space ArrowUp ArrowDown Home End"
    :data-tooltip="model.titleTooltip"
    @click="onCardClick"
    @focus="onCardFocus"
    @blur="onCardBlur"
    @keydown="handlers.onCardKeydown($event)"
    @contextmenu.prevent="handlers.onCardContextMenu($event)"
    @dragover.prevent="onCardDragOver"
    @dragleave="onCardDragLeave"
    @drop.prevent="onCardDrop"
  >
    <div ref="mainRef" class="entry-main">
      <RailwayCardMain v-if="model.railway" :entry="model.railwayEntry">
        <template v-if="model.showTitleDot" #title-dot>
          <i :class="['entry-title-dot', { empty: !model.hasTitle }]" aria-hidden="true"></i>
        </template>
        <template #badges>
          <EntryBadges
            :show-owner="false"
            :owner="null"
            :has-batches="model.hasBatches"
            :batch-badges="model.batchBadges"
            :hub-badge="model.hubBadge"
            :check-badge="model.checkBadge"
            :has-manual-changes="model.hasManualChanges"
            :modified-tooltip="model.modifiedTooltip"
            :pencil-icon-html="model.pencilIconHtml"
            :ocr-pending="model.ocrPending"
            :handlers="handlers"
          />
        </template>
        <template v-if="model.notesCur" #notes>
          <span class="notes-preview important" :data-tooltip-overflow="model.notesCur">
            <HtmlFragment :html="model.noteIconHtml" />{{ model.notesCur }}
          </span>
        </template>
      </RailwayCardMain>
      <template v-else>
        <div class="entry-line1">
          <span class="entry-title-wrap">
            <i
              v-if="model.showTitleDot"
              :class="['entry-title-dot', { empty: !model.hasTitle }]"
              aria-hidden="true"
            ></i>
            <span class="entry-item-title" :data-tooltip-overflow="model.itemTitle">{{ model.itemTitle }}</span>
          </span>
          <EntryBadges
            :show-owner="true"
            :owner="model.owner"
            :has-batches="model.hasBatches"
            :batch-badges="model.batchBadges"
            :hub-badge="model.hubBadge"
            :check-badge="model.checkBadge"
            :has-manual-changes="model.hasManualChanges"
            :modified-tooltip="model.modifiedTooltip"
            :pencil-icon-html="model.pencilIconHtml"
            :ocr-pending="model.ocrPending"
            :handlers="handlers"
          />
        </div>
        <div class="entry-line2">
          <span class="seller-muted" :data-tooltip-overflow="model.sellerTooltip">{{ model.sellerText }}</span>
          <span class="mono">{{ model.invoiceNoText }}</span>
        </div>
        <div class="entry-line3">
          <span>{{ model.invoiceDateText }}</span>
          <span v-if="model.createdAtText" class="entry-created">创建 {{ model.createdAtText }}</span>
          <span v-if="model.notesCur" class="notes-preview important" :data-tooltip-overflow="model.notesCur">
            <HtmlFragment :html="model.noteIconHtml" />{{ model.notesCur }}
          </span>
        </div>
      </template>
      <div v-if="model.tags.length" class="entry-tags">
        <span v-for="(tag, idx) in model.tags" :key="idx" class="entry-tag">{{ tag }}</span>
      </div>
      <div v-if="model.batchNote" class="batch-entry-note" :data-tooltip-overflow="model.batchNote">
        <HtmlFragment :html="model.noteIconHtml" />{{ model.batchNote }}
      </div>
      <div v-if="model.hubBadge?.note" class="hub-review-note" :data-tooltip-overflow="model.hubBadge.note">审核意见：{{ model.hubBadge.note }}</div>
    </div>
    <div ref="rightRef" class="entry-right" @click.capture="onRightClickCapture">
      <div class="entry-total">{{ model.totalText }}</div>
      <div v-if="model.paidDiff" class="entry-paid diff">
        实付 <b>{{ model.paidText }}</b><span>差异</span>
      </div>
      <div class="entry-inline-actions with-detail">
        <button
          class="entry-detail-action"
          data-card-action="detail"
          aria-label="打开详情"
          data-tooltip="打开详情"
          tabindex="-1"
          @click="onActionClick($event, 'detail')"
          @dblclick.prevent.stop
        ><span class="detail-label-full">打开详情</span><span class="detail-label-short">详情</span></button>
        <button
          v-if="model.showHubApprove"
          class="entry-hub-approve-action"
          data-card-action="hub-approve"
          aria-label="审核通过并锁定"
          data-tooltip="审核通过并锁定（通过后队员不可修改，管理员可恢复待审核）"
          tabindex="-1"
          @click="onActionClick($event, 'hub-approve')"
          @dblclick.prevent.stop
        ><span class="detail-label-full">审核通过</span><span class="detail-label-short">通过</span></button>
        <button
          v-if="model.showHubReturn"
          class="entry-hub-return-action"
          data-card-action="hub-return"
          aria-label="退回修改"
          data-tooltip="退回给队员修改并填写原因"
          tabindex="-1"
          @click="onActionClick($event, 'hub-return')"
          @dblclick.prevent.stop
        ><span class="detail-label-full">退回修改</span><span class="detail-label-short">退回</span></button>
        <button
          :class="{ done: model.hasInvoice }"
          data-card-action="invoice"
          :data-tooltip="model.invoiceTooltip"
          tabindex="-1"
          @click="onActionClick($event, 'invoice')"
          @contextmenu.prevent.stop="onAttachmentContextMenu('invoice')"
          @dblclick.prevent.stop
        ><span class="action-state"></span>发票</button>
        <button
          v-if="model.showPaidAction"
          :class="{ done: !!model.paidCur }"
          data-card-action="paid"
          :data-tooltip="model.paidTooltip"
          tabindex="-1"
          @click="onActionClick($event, 'paid')"
          @dblclick.prevent.stop
        ><span class="action-state"></span>实付</button>
        <button
          v-if="model.showPayAction"
          :class="{ done: model.hasPayment }"
          data-card-action="pay"
          :data-tooltip="model.payTooltip"
          tabindex="-1"
          @click="onActionClick($event, 'pay')"
          @contextmenu.prevent.stop="onAttachmentContextMenu('pay')"
          @dblclick.prevent.stop
        ><span class="action-state"></span><template v-if="model.paymentCount > 1">付款<span class="payment-count">×{{ model.paymentCount }}</span></template><template v-else>付款</template></button>
        <button
          v-if="model.showInspectAction"
          :class="{ done: model.hasInspection }"
          data-card-action="inspect"
          :data-tooltip="model.inspectTooltip"
          tabindex="-1"
          @click="onActionClick($event, 'inspect')"
          @contextmenu.prevent.stop="onAttachmentContextMenu('inspect')"
          @dblclick.prevent.stop
        ><span class="action-state"></span>查验<HtmlFragment v-if="model.inspectionBadgeHtml" :html="model.inspectionBadgeHtml" /></button>
        <button v-for="role in model.customActions" :key="role.id" tabindex="-1"
          :class="{ done: role.count > 0 }" :data-card-role="role.id" :title="role.title"
          @click.prevent.stop="$event.detail <= 1 && handlers.onCustomMaterial(role.id, 'add')"
          @contextmenu.prevent.stop="handlers.onCustomMaterial(role.id, 'open')"
          @dblclick.prevent.stop><span class="action-state"></span>{{ role.label }}</button>
        <button
          v-if="model.showPhysicalAction"
          :class="{ done: model.hasPhysical }"
          data-card-action="physical"
          :data-tooltip="model.physicalTooltip"
          tabindex="-1"
          @click="onActionClick($event, 'physical')"
          @contextmenu.prevent.stop="onAttachmentContextMenu('physical')"
          @dblclick.prevent.stop
        ><span class="action-state"></span>实物</button>
      </div>
    </div>
  </div>
</template>
