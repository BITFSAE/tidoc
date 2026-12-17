<script setup lang="ts">
import { nextTick, ref } from 'vue';
import { errorMessage } from './logic';
import type { SchemeRecord } from './types';

const props = defineProps<{
  scheme: SchemeRecord;
}>();

const packageId = ref(props.scheme.package_id);
const packageName = ref(props.scheme.definition.manifest.name);
const packageAuthor = ref(props.scheme.definition.manifest.author || '');
const packageDescription = ref(props.scheme.definition.manifest.description || '');
const errorMsg = ref('');
const errorRef = ref<HTMLElement | null>(null);

function setError(error: unknown): void {
  errorMsg.value = errorMessage(error);
  nextTick(() => errorRef.value?.focus());
}

defineExpose({
  getValues: () => ({
    package_id: packageId.value,
    name: packageName.value,
    author: packageAuthor.value,
    description: packageDescription.value,
  }),
  setError,
});
</script>

<template>
  <div v-if="errorMsg" ref="errorRef" class="schema-errors" tabindex="-1" role="alert">
    {{ errorMsg }}
  </div>
  <p class="hint">
    公共包包含 {{ scheme.definition.scheme.titles.length }} 个抬头、{{ scheme.definition.materials.length }}
    类材料和 {{ scheme.definition.outputs.length }} 项输出。收款对象、账号、个人填写值及历史记录不包含在公共包中。
  </p>
  <label class="form-row">
    方案标识
    <input v-model="packageId" data-package-id />
  </label>
  <label class="form-row">
    名称
    <input v-model="packageName" data-package-name />
  </label>
  <label class="form-row">
    作者
    <input v-model="packageAuthor" data-package-author />
  </label>
  <label class="form-row">
    说明
    <textarea v-model="packageDescription" data-package-description></textarea>
  </label>
</template>
