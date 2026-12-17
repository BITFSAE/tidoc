<script setup lang="ts">
import { nextTick, ref } from 'vue';

const props = defineProps<{
  titles: Array<{ name: string; tax_id: string }>;
  dirty: boolean;
  custom: boolean;
}>();

const emit = defineEmits<{
  add: [];
  remove: [index: number];
  reset: [];
}>();

const titleListRef = ref<HTMLElement | null>(null);

function handleAdd(): void {
  emit('add');
  nextTick(() => {
    const inputs = titleListRef.value?.querySelectorAll<HTMLInputElement>('[data-tp-name]');
    inputs?.[inputs.length - 1]?.focus();
  });
}
</script>

<template>
  <section class="settings-block">
    <div class="settings-block-title">抬头与税号</div>
    <div :class="['settings-row', 'is-stacked', { 'is-dirty': dirty }]">
      <div class="settings-row-copy">
        <b>
          报账抬头
          <small class="setting-flag is-changed" :hidden="!custom">已自定义</small>
          <button type="button" class="link-btn" :hidden="!custom" @click="emit('reset')">
            恢复默认
          </button>
        </b>
        <span>
          发票识别与校验按这些抬头、税号进行，可添加其他学校或单位。新添加的抬头保存后，才能在「条目录入」里选为默认抬头。
        </span>
      </div>
      <div class="settings-row-control">
        <div class="settings-titleprofiles">
          <div class="settings-titleprofile-empty" :hidden="titles.length > 0">
            未配置抬头：只提示明细与金额问题，不按抬头校验。
          </div>
          <div ref="titleListRef" class="settings-titleprofile-list">
            <div v-for="(title, idx) in titles" :key="idx" class="settings-titleprofile-row">
              <input v-model="title.name" data-tp-name placeholder="抬头名称" aria-label="抬头名称" />
              <input v-model="title.tax_id" data-tp-tax placeholder="税号（可选）" aria-label="税号" />
              <button
                type="button"
                class="btn small ghost"
                data-tp-remove
                @click="emit('remove', idx)"
              >
                移除
              </button>
            </div>
          </div>
          <button type="button" class="btn small ghost" @click="handleAdd">添加抬头</button>
        </div>
      </div>
    </div>
  </section>
</template>
