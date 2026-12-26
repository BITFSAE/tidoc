<script setup lang="ts">
import { onMounted, onUnmounted, ref, watchEffect } from 'vue';
import { MOD_KEY } from './common';

const tips = [
  '一张卡片就是一个条目，对应一张发票',
  '同一订单开了多张发票，每张发票单独建一个条目',
  '一个条目可以添加多张付款截图和实物图',
  '实付有优惠？点「实付」填写实际支付的金额',
  '按住批次名称左右拖动，可调整顺序',
  '按住 Shift 点击另一张卡片，可连续选择',
  '右键点击卡片上的材料按钮，可查看已有文件',
  '多选后右键点「标签」，可批量填写报账信息',
  '把付款截图拖到卡片上，可直接添加到该条目',
  '点击卡片上的批次名称，可调整所属批次',
  '鼠标停在黄色提醒上，可预览原因',
  '双击 .tidoc 绑定包，可打开导入预览',
  '编辑明细时按 Tab，可保存并跳到下一格',
  '在列表按 /，可直接搜索',
  '打开详情后，按 ← 或 → 切换条目',
  '在详情里粘贴截图，可添加到当前条目',
  '在列表按 ?，可查看常用快捷键',
  '条目没显示全？检查当前批次和筛选条件',
  `用 ${MOD_KEY}C 复制文件，回到这里按 ${MOD_KEY}V 导入`,
  '从微信复制的文件也能直接粘贴到这里',
  `筛选后按 ${MOD_KEY}A，只选中当前列表的条目`,
  '在列表按 Esc，可清空卡片选择',
  '再点一次当前批次名，可取消批次筛选',
];
const key = 'tidoc.workspaceTips';
const current = ref(0);
const collapsed = ref(false);
const toggle = ref<HTMLButtonElement>();
try {
  const saved = localStorage.getItem(key);
  collapsed.value = saved === 'hidden';
  if (saved && tips[Number(saved)]) current.value = (Number(saved) + 1) % tips.length;
  if (!collapsed.value) localStorage.setItem(key, String(current.value));
} catch { /* 存储不可用时只在本次窗口中生效。 */ }

const hovered = ref(false);
const focused = ref(false);
const hidden = ref(document.hidden);
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const reduced = ref(motion.matches);
const previous = ref<string>();

function syncVisibility() { hidden.value = document.hidden; }
function syncMotion() { reduced.value = motion.matches; }

onMounted(() => {
  document.addEventListener('visibilitychange', syncVisibility);
  motion.addEventListener('change', syncMotion);
});
onUnmounted(() => {
  document.removeEventListener('visibilitychange', syncVisibility);
  motion.removeEventListener('change', syncMotion);
});

watchEffect((onCleanup) => {
  if (collapsed.value || hovered.value || focused.value || hidden.value || reduced.value) return;
  const next = (current.value + 1) % tips.length;
  const timer = setTimeout(() => setTip(next, false, true), 10_000);
  onCleanup(() => clearTimeout(timer));
});

function setTip(index: number, hide = false, automatic = false) {
  previous.value = automatic ? tips[current.value] : undefined;
  current.value = index;
  collapsed.value = hide;
  try { localStorage.setItem(key, hide ? 'hidden' : String(index)); } catch { /* 同上 */ }
  if (hide) toggle.value?.focus();
}
</script>

<template>
  <div class="workspace-tips">
    <div class="tip-controls"
      @mouseenter="hovered = true" @mouseleave="hovered = false"
      @focusin="focused = ($event.target as HTMLElement).matches(':focus-visible')" @focusout="focused = false">
      <button ref="toggle" type="button" class="tip-next"
        :title="collapsed ? '展开操作提示' : '换一条提示'"
        :aria-label="collapsed ? '展开操作提示' : '换一条提示'"
        :aria-describedby="collapsed ? undefined : 'workspaceTip'"
        @click="setTip(collapsed ? current : (current + 1) % tips.length)">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
          <path d="M9 17c0-3-4-4-4-9a7 7 0 0 1 14 0c0 5-4 6-4 9H9ZM9.5 20h5M11 23h2"/>
        </svg>
        <span v-if="!collapsed" id="workspaceTip" :aria-live="focused ? 'polite' : 'off'">
          <span :key="current" class="tip-text" :data-previous="previous"><span>{{ tips[current] }}</span></span>
        </span>
      </button>
      <button v-if="!collapsed" type="button" class="tip-close" title="收起操作提示" aria-label="收起操作提示" @click="setTip(current, true)">
        <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-linecap="round" aria-hidden="true">
          <path d="m2 2 8 8M2 10l8-8"/>
        </svg>
      </button>
    </div>
  </div>
</template>
