<script setup lang="ts">
import { AdapterUI } from '../adapter-ui';

defineProps<{ id: string }>();
const reviewer = defineModel<string>({ required: true });
const presentation = AdapterUI.settings()['profile.reviewer_presentation'];
const required = AdapterUI.reviewerRequired();
// 保留已有审核信息的编辑入口，清空内容时也不要移除正在输入的控件。
const hidden = presentation === 'hidden' && !reviewer.value && !required;
const advanced = presentation === 'advanced' || (presentation === 'hidden' && !!reviewer.value);
const initiallyOpen = advanced && required && !reviewer.value;
</script>

<template>
  <component :is="advanced ? 'details' : 'div'" v-if="!hidden"
    :class="advanced ? 'schema-advanced' : undefined" :style="advanced ? undefined : { display: 'contents' }" :open="initiallyOpen">
    <summary v-if="advanced">{{ presentation === 'hidden' ? '已有审核信息' : '审核信息' }}</summary>
    <div class="form-row">
      <label :for="id">审核人{{ required ? ' *' : '（可选）' }}</label>
      <input :id="id" v-model="reviewer" :aria-required="required" />
    </div>
  </component>
</template>
