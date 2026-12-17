<script setup lang="ts">
import { dismissQrTip } from '../qr-ticket';
import { CLOSE_ICON } from '../workspace/common';
import { preferenceState } from '../workspace/state';

defineProps<{
  onChooseFolder: () => void;
  onChooseFiles: () => void;
}>();

function handleDismissTip(): void {
  dismissQrTip();
}
</script>

<template>
  <div>
    <div class="import-choice-grid">
      <button id="biFolder" type="button" class="import-choice" @click="onChooseFolder">
        <b>选择文件夹</b>
        <span>扫描其中的发票 PDF 和 XML</span>
      </button>
      <button id="biFiles" type="button" class="import-choice" @click="onChooseFiles">
        <b>多选发票文件</b>
        <span>选择几张 PDF，可同时选 XML</span>
      </button>
    </div>
    <div id="biQrTip">
      <div v-if="!preferenceState.qrTipDismissed" class="qr-tip">
        <span>也可以把商家给的取票二维码图片拖进来，或截图后粘贴。</span>
        <button
          type="button"
          class="qr-tip-close"
          aria-label="不再显示这条说明"
          title="不再显示"
          @click="handleDismissTip"
          v-html="CLOSE_ICON"
        />
      </div>
    </div>
  </div>
</template>
