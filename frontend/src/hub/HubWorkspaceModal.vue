<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Api } from '../api';
import { toast } from '../app';
import { hubStore, isAdmin as isHubAdmin } from './state';
import {
  SPACE_STATUS_LABELS,
  type ApiError,
  type HubSpace,
} from './types';

const props = defineProps<{
  onSyncVisibility: () => void;
  onRefreshState: () => Promise<unknown>;
  onLoadBatches: () => Promise<void>;
  onOpenSettings: () => Promise<void>;
  onViewEntries: (space: HubSpace) => void;
  onOpenBatch: (space: HubSpace, linkedBatchId: string) => Promise<void>;
}>();

const isAdmin = computed(() => isHubAdmin());

const loading = ref(true);
const loadError = ref('');
const includeArchived = ref(false);
const spaces = ref<HubSpace[]>([]);
const newSpaceName = ref('');
const newSpaceDesc = ref('');
const createJoinLocal = ref(true);
const creating = ref(false);

const roleLabel = computed(() => (
  isAdmin.value ? '管理员（可查看全部成员条目）' : '队员（仅同步自己的条目）'
));

function linkedBatchIdFor(spaceId: string): string {
  return Object.keys(hubStore.batchLinks).find((id) => hubStore.batchLinks[id]?.space_id === spaceId) || '';
}

async function loadSpaces(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  try {
    const res = await Api.hubListSpaces(includeArchived.value);
    spaces.value = res.spaces || [];
    if (res.hub) {
      hubStore.state = { ...hubStore.state, ...res.hub };
      props.onSyncVisibility();
    }
  } catch (e) {
    loadError.value = (e as ApiError).message || '读取失败';
  } finally {
    loading.value = false;
  }
}

async function handleCreateSpace(): Promise<void> {
  const name = newSpaceName.value.trim();
  const desc = newSpaceDesc.value.trim();
  if (!name) {
    toast('请填写共享批次名称', 'err');
    return;
  }
  creating.value = true;
  let created: HubSpace | undefined;
  try {
    created = (await Api.hubCreateSpace(name, desc)).space;
    if (createJoinLocal.value && created?.id) {
      await Api.hubLinkBatch('', created.id, false);
      await props.onRefreshState();
      await props.onLoadBatches();
    }
    newSpaceName.value = '';
    newSpaceDesc.value = '';
    toast(`已创建共享批次「${name}」`, 'ok');
    await loadSpaces();
  } catch (e) {
    const msg = (e as ApiError).message;
    toast(
      created
        ? `共享批次已创建，加入本机未完成：${msg}。可点击「加入本机」继续。`
        : msg,
      'err',
    );
    if (created) await loadSpaces();
  } finally {
    creating.value = false;
  }
}

onMounted(() => {
  void loadSpaces();
});
</script>

<template>
  <div class="hub-workspace">
    <p v-if="loading" class="hub-inline-note">正在读取共享批次…</p>
    <div v-else-if="loadError" class="diagnostic-section is-blocked">
      <b>读取失败</b>
      <div>{{ loadError }}</div>
    </div>
    <template v-else>
      <div class="hub-identity-bar">
        <div>
          <b>{{ hubStore.state.name || '已连接' }}</b>
          <span class="hub-inline-note">{{ roleLabel }} · {{ hubStore.state.server_url }}</span>
        </div>
        <div class="hub-identity-actions">
          <label class="hub-inline-check">
            <input
              id="hubShowArchived"
              v-model="includeArchived"
              type="checkbox"
              @change="loadSpaces"
            />
            显示已归档
          </label>
          <button id="hubRefreshSpaces" type="button" class="btn small ghost" @click="loadSpaces">刷新</button>
          <button id="hubOpenSettings" type="button" class="btn small ghost" @click="onOpenSettings">设置</button>
        </div>
      </div>

      <div class="hub-space-list">
        <template v-if="spaces.length">
          <div
            v-for="sp in spaces"
            :key="sp.id"
            class="hub-space-row"
            :data-space-id="sp.id"
          >
            <div class="hub-space-info">
              <div class="hub-space-head">
                <b>{{ sp.name }}</b>
                <span :class="['hub-space-status', `is-${sp.status}`]">
                  {{ SPACE_STATUS_LABELS[sp.status] || sp.status }}
                </span>
              </div>
              <div v-if="sp.description" class="hub-space-desc">{{ sp.description }}</div>
              <div class="hub-space-stats">
                <span class="hub-stat">共 {{ Number(sp.entry_count || 0) }} 条</span>
                <span v-if="Number(sp.submitted_count)" class="hub-stat">待审核 {{ Number(sp.submitted_count) }}</span>
                <span v-if="Number(sp.needs_fix_count)" class="badge hub-needs-fix">待修改 {{ Number(sp.needs_fix_count) }}</span>
                <span v-if="Number(sp.updated_count)" class="badge hub-updated">待复核 {{ Number(sp.updated_count) }}</span>
                <span
                  v-if="Number(sp.locked_count)"
                  class="badge hub-locked"
                  title="已审核通过并锁定"
                >
                  已审核 {{ Number(sp.locked_count) }}
                </span>
              </div>
            </div>
            <div class="hub-space-actions">
              <button
                type="button"
                class="btn small"
                :data-hub-view="sp.id"
                @click="onViewEntries(sp)"
              >
                查看条目
              </button>
              <button
                type="button"
                class="btn small primary"
                :data-hub-batch="sp.id"
                :data-local-batch="linkedBatchIdFor(sp.id)"
                @click="onOpenBatch(sp, linkedBatchIdFor(sp.id))"
              >
                {{ linkedBatchIdFor(sp.id) ? '打开批次' : '加入本机' }}
              </button>
            </div>
          </div>
        </template>
        <div v-else class="hub-inline-note">
          暂无共享批次。{{ isAdmin ? '可在下方新建，或右键本地批次共享。' : '请联系负责人创建。' }}
        </div>
      </div>

      <template v-if="isAdmin">
        <div class="hub-quick-create">
          <input
            id="hubNewSpaceName"
            v-model="newSpaceName"
            aria-label="共享批次名称"
            placeholder="共享批次名称"
          />
          <input
            id="hubNewSpaceDesc"
            v-model="newSpaceDesc"
            aria-label="共享批次说明"
            placeholder="说明（可选）"
          />
          <button
            id="hubCreateSpaceBtn"
            type="button"
            class="btn small"
            :disabled="creating"
            @click="handleCreateSpace"
          >
            新建批次
          </button>
        </div>
        <label class="hub-inline-check">
          <input id="hubCreateJoinLocal" v-model="createJoinLocal" type="checkbox" />
          创建后加入本机批次栏
        </label>
      </template>
    </template>
  </div>
</template>
