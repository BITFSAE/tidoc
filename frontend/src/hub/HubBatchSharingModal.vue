<script setup lang="ts">
import { computed, ref } from 'vue';
import { Api } from '../api';
import { toast } from '../app';
import SelectField from '../select/SelectField.vue';
import type { SelectOptionItem } from '../select/types';
import { isAdmin as isHubAdmin } from './state';
import {
  SYNC_LABELS,
  type ApiError,
  type HubBatchLink,
  type HubSpace,
  type TidocBatch,
} from './types';

const props = defineProps<{
  batch: TidocBatch | null;
  shared: HubBatchLink | null;
  choices: HubSpace[];
  canCreateSpace: boolean;
  canDetachOtherSpace: boolean;
  onAutoSyncChanged: () => Promise<void>;
  onDetachSuccess: () => Promise<void>;
}>();

const isAdmin = computed(() => isHubAdmin());
const allowNewSpace = computed(() => isAdmin.value && props.canCreateSpace);
const autoSync = ref<boolean>(props.shared ? !!props.shared.auto_sync : false);
const autoSyncBusy = ref(false);
const detachBusy = ref(false);
const statusText = ref<string>(
  props.shared
    ? (props.shared.message || SYNC_LABELS[props.shared.state || ''] || '手动同步')
    : '',
);
const selectedSpaceId = ref<string>(
  allowNewSpace.value ? '' : (props.choices[0]?.id || ''),
);

const otherCount = computed(() => Number(props.shared?.other_space_count || 0));
const otherNamesText = computed(() => {
  const names = props.shared?.other_space_names;
  if (!Array.isArray(names) || !names.length) return '';
  return `（${names.slice(0, 2).join('、')}${names.length > 2 ? '等' : ''}）`;
});

const noChoices = computed(() => !props.choices.length && !allowNewSpace.value);

const spaceOptions = computed<SelectOptionItem[]>(() => {
  const opts: SelectOptionItem[] = [];
  if (allowNewSpace.value) {
    opts.push({ value: '', label: '新建同名共享批次' });
  }
  for (const item of props.choices) {
    opts.push({
      value: item.id,
      label: `${item.name}${item.status === 'closed' ? '（已截止）' : ''}`,
    });
  }
  return opts;
});

async function handleAutoSyncChange(): Promise<void> {
  if (!props.batch) return;
  const enabled = autoSync.value;
  autoSyncBusy.value = true;
  try {
    await Api.hubSetBatchAutoSync(props.batch.id, enabled);
    await props.onAutoSyncChanged();
    statusText.value = enabled ? '自动同步已开启' : '已切换为手动同步';
  } catch (e) {
    autoSync.value = !enabled;
    toast((e as ApiError).message, 'err');
  } finally {
    autoSyncBusy.value = false;
  }
}

async function handleDetachOtherSpace(): Promise<void> {
  if (!props.batch || !props.canDetachOtherSpace) return;
  detachBusy.value = true;
  try {
    await Api.hubDetachOtherSpaceEntries(props.batch.id);
    await props.onDetachSuccess();
  } catch (e) {
    detachBusy.value = false;
    toast((e as ApiError).message, 'err');
  }
}

function getSelection(): { spaceId: string; autoSync: boolean } {
  return {
    spaceId: selectedSpaceId.value,
    autoSync: autoSync.value,
  };
}

defineExpose({ getSelection });
</script>

<template>
  <div class="hub-batch-settings">
    <template v-if="shared">
      <div class="hub-batch-summary">
        <b>{{ shared.space_name || batch?.name }}</b>
        <span class="hub-inline-note" role="status">{{ statusText }}</span>
      </div>
      <label class="hub-inline-check">
        <input
          id="hubBatchAutoSync"
          v-model="autoSync"
          type="checkbox"
          :disabled="autoSyncBusy"
          @change="handleAutoSyncChange"
        />
        自动同步
      </label>
      <p class="hub-inline-note">打开软件时自动同步；冲突需核对。</p>
      <div v-if="otherCount > 0" class="hub-batch-other-space">
        <span class="hub-inline-note">
          有 {{ otherCount }} 条仍关联其他共享批次{{ otherNamesText }}，不会自动上传到当前批次。
        </span>
        <span class="hub-inline-note">已上传的条目请先在条目菜单中撤回，再解除旧关联。</span>
        <button
          id="hubDetachOtherSpaceBtn"
          type="button"
          class="btn small ghost"
          :disabled="detachBusy"
          @click="handleDetachOtherSpace"
        >
          解除旧关联并同步
        </button>
      </div>
    </template>
    <template v-else>
      <div class="form-row">
        <label for="hubBatchSpace">共享批次</label>
        <SelectField
          id="hubBatchSpace"
          v-model="selectedSpaceId"
          :options="spaceOptions"
          aria-label="共享批次"
          block
        />
      </div>
      <label class="hub-inline-check">
        <input id="hubBatchAutoSync" v-model="autoSync" type="checkbox" />
        自动同步
      </label>
      <p class="hub-inline-note">
        {{ isAdmin ? '打开软件时自动同步；管理员可汇总全部成员条目。' : '打开软件时自动同步；队员仅同步本人条目。' }}
      </p>
      <p v-if="noChoices" class="hub-inline-note">暂无共享批次，请联系管理员创建。</p>
    </template>
  </div>
</template>
