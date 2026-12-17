<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { Api } from '../api';
import { closeEntryMenu, el, esc, showContextMenu, toast, uiIcon } from '../app';
import SelectField from '../select/SelectField.vue';
import HubIcon from './HubIcon.vue';
import {
  captureHubSession,
  copySecretText,
  hubStore,
  isHubSessionCurrent,
} from './state';
import type { ApiError, HubAdminUiPrefs, HubUser } from './types';

const props = defineProps<{
  users: HubUser[];
  supportsUserDelete: boolean;
  uiPrefs: HubAdminUiPrefs;
  open: boolean;
  onToggle: (ev: Event) => void;
  onReload: () => Promise<void>;
  onRefreshState: () => Promise<unknown>;
  onOpenEditUser: (
    user: HubUser,
    onDone: (res?: { isSelf?: boolean }) => Promise<void>,
  ) => void;
  onOpenDeleteUser: (
    user: HubUser,
    opts: { supportsDelete: boolean; onDone: () => Promise<void> },
  ) => void;
  onFallbackMenu?: (menu: HTMLElement) => void;
}>();

const memberSearch = ref(props.uiPrefs.memberSearch);
const memberRole = ref(props.uiPrefs.memberRole);
const memberStatus = ref(props.uiPrefs.memberStatus);
const resetBusyIds = reactive(new Set<string>());

const roleFilterOptions = [
  { value: 'all', label: '全部角色' },
  { value: 'member', label: '队员' },
  { value: 'admin', label: '管理员' },
];

const statusFilterOptions = [
  { value: 'all', label: '全部状态' },
  { value: 'active', label: '仅启用' },
  { value: 'disabled', label: '仅停用' },
];

const filteredUsers = computed(() => {
  const q = memberSearch.value.trim().toLowerCase();
  const roleVal = memberRole.value;
  const statusVal = memberStatus.value;
  return props.users.filter((u) => {
    if (roleVal !== 'all' && u.role !== roleVal) return false;
    if (statusVal === 'active' && u.disabled) return false;
    if (statusVal === 'disabled' && !u.disabled) return false;
    if (q) {
      const hay = `${u.name || ''} ${u.reviewer || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
});

const filterCountText = computed(() => {
  const isFiltered = !!(
    memberSearch.value.trim()
    || memberRole.value !== 'all'
    || memberStatus.value !== 'all'
  );
  return isFiltered ? `显示 ${filteredUsers.value.length} / ${props.users.length} 人` : '';
});

function syncFilterPrefs(): void {
  props.uiPrefs.memberSearch = memberSearch.value;
  props.uiPrefs.memberRole = memberRole.value;
  props.uiPrefs.memberStatus = memberStatus.value;
}

function metaPartsFor(u: HubUser): string[] {
  return [
    u.role === 'admin' ? '管理员' : '队员',
    u.id === hubStore.state.user_id ? '当前账号' : '',
    u.reviewer || '',
    u.disabled ? '已停用' : '',
    u.device_name || '',
    (u.created_at || '').slice(0, 10),
  ].filter(Boolean);
}

async function resetMemberCodeFlow(user: HubUser): Promise<void> {
  if (!user) return;
  const session = captureHubSession();
  const isSelf = user.id === hubStore.state.user_id;
  const hadCode = !!user.has_login_code;
  const msg = isSelf
    ? `为当前管理员账号「${user.name}」生成新登录码？其他设备的旧会话和旧登录码会立即失效，当前窗口保持登录。`
    : `为「${user.name}」${hadCode ? '重置' : '生成'}登录码？原登录码和已登录设备的登录状态会失效，发票和历史保留。`;
  if (!confirm(msg)) return;
  resetBusyIds.add(user.id);
  try {
    const res = await Api.hubResetMemberCode(user.id);
    if (!isHubSessionCurrent(session, { requireConnected: false })) return;
    user.has_login_code = true;
    user.login_code_version = res.user?.login_code_version || user.login_code_version;
    user.local_login_code = res.login_code || '';
    user.local_login_code_status = res.login_code ? 'available' : 'missing_local';
    if (isSelf) {
      await props.onRefreshState();
    }
    toast(`已为「${res.user?.name || user.name}」${hadCode ? '重置' : '生成'}个人登录码`, 'ok');
  } catch (e) {
    toast((e as ApiError).message, 'err');
  } finally {
    resetBusyIds.delete(user.id);
  }
}

async function toggleUserDisabledFlow(user: HubUser): Promise<void> {
  if (!user || user.id === hubStore.state.user_id) return;
  const session = captureHubSession();
  try {
    await Api.hubUpdateUser(user.id, { disabled: !user.disabled });
    if (!isHubSessionCurrent(session, { requireConnected: false })) return;
    toast(user.disabled ? `已启用「${user.name}」` : `已停用「${user.name}」`, 'ok');
    await props.onReload();
  } catch (e) {
    toast((e as ApiError).message, 'err');
  }
}

function openUserMoreMenu(ev: MouseEvent, user: HubUser): void {
  const btn = ev.currentTarget as HTMLElement | null;
  const isSelf = user.id === hubStore.state.user_id;
  const menu = el('div', 'entry-context-menu');
  const addItem = (
    label: string,
    fn: () => void | Promise<void>,
    { danger = false, icon = '', action = '' }: { danger?: boolean; icon?: string; action?: string } = {},
  ) => {
    const ico = icon ? uiIcon(icon, 14) : '';
    const itemBtn = el('button', danger ? 'danger' : '', `${ico}<span>${esc(label)}</span>`) as HTMLButtonElement;
    if (action) itemBtn.dataset.userAction = action;
    itemBtn.onclick = async () => {
      if (typeof closeEntryMenu === 'function') closeEntryMenu({ restoreFocus: false });
      await fn();
    };
    menu.appendChild(itemBtn);
  };

  addItem(
    '编辑',
    () =>
      props.onOpenEditUser(user, async () => {
        await props.onReload();
      }),
    { icon: 'pencil', action: 'edit' },
  );

  if (!user.disabled) {
    addItem(
      user.has_login_code ? '重置登录码' : '生成登录码',
      () => resetMemberCodeFlow(user),
      { icon: 'rotateCcw', action: 'reset-code' },
    );
  }

  if (!isSelf) {
    addItem(
      user.disabled ? '启用账号' : '停用账号',
      () => toggleUserDisabledFlow(user),
      { icon: user.disabled ? 'checkCircle' : 'stop', action: 'toggle-disabled' },
    );
    const sep = el('div', 'menu-sep');
    sep.setAttribute?.('role', 'separator');
    menu.appendChild(sep);
    addItem(
      '删除账号…',
      () =>
        props.onOpenDeleteUser(user, {
          supportsDelete: props.supportsUserDelete,
          onDone: () => props.onReload(),
        }),
      { danger: true, icon: 'trash', action: 'delete' },
    );
  }

  if (typeof showContextMenu === 'function') {
    const rect = btn?.getBoundingClientRect?.() || { left: 24, bottom: 24 };
    showContextMenu(menu, rect.left, rect.bottom + 4);
  } else {
    props.onFallbackMenu?.(menu);
  }
}
</script>

<template>
  <details
    class="detail-section minor-section"
    data-hub-section="users"
    :open="open"
    @toggle="onToggle"
  >
    <summary>已加入成员（{{ users.length }}）</summary>
    <div v-if="users.length" class="hub-member-filters">
      <input
        id="hubMemberSearch"
        v-model="memberSearch"
        type="search"
        placeholder="搜姓名或审核人…"
        aria-label="按姓名或审核人搜索成员"
        @input="syncFilterPrefs"
      />
      <SelectField
        id="hubMemberRoleFilter"
        v-model="memberRole"
        :options="roleFilterOptions"
        aria-label="按角色筛选"
        block
        @change="syncFilterPrefs"
      />
      <SelectField
        id="hubMemberStatusFilter"
        v-model="memberStatus"
        :options="statusFilterOptions"
        aria-label="按状态筛选"
        block
        @change="syncFilterPrefs"
      />
      <span id="hubMemberFilterCount" class="hub-inline-note">{{ filterCountText }}</span>
    </div>
    <div id="hubMemberList" class="hub-admin-list">
      <div v-if="!filteredUsers.length" class="hub-inline-note">
        {{ users.length ? '没有符合条件的成员，可清空筛选条件' : '暂无已加入成员' }}
      </div>
      <div
        v-for="u in filteredUsers"
        :key="u.id"
        :class="['hub-admin-row', 'hub-member-row', { 'is-disabled': u.disabled }]"
        :data-user-row="u.id"
      >
        <div class="hub-member-main">
          <div class="hub-member-head">
            <b>{{ u.name }}</b>
            <span class="hub-inline-note">{{ metaPartsFor(u).join(' · ') }}</span>
          </div>
          <div class="hub-member-code-row">
            <span v-if="u.disabled" class="hub-inline-note">
              账号已停用，启用后可生成或使用登录码
            </span>
            <template v-else-if="u.local_login_code">
              <span class="hub-member-code-label">个人登录码</span>
              <code class="mono hub-member-inline-code" :data-member-code-text="u.id">
                {{ u.local_login_code }}
              </code>
              <button
                type="button"
                class="btn small ghost"
                :data-copy-member-code="u.id"
                :aria-label="`复制${u.name}的个人登录码`"
                @click="copySecretText(u.local_login_code || '', toast, '个人登录码')"
              >
                复制
              </button>
            </template>
            <template v-else-if="!u.has_login_code">
              <span class="hub-inline-note">尚未生成个人登录码</span>
              <button
                type="button"
                class="link-btn"
                :data-reset-member-code="u.id"
                :disabled="resetBusyIds.has(u.id)"
                @click="resetMemberCodeFlow(u)"
              >
                生成登录码
              </button>
            </template>
            <template v-else-if="u.local_login_code_status === 'stale'">
              <span class="hub-inline-note">本机旧码已失效（已在其他电脑重置）</span>
              <button
                type="button"
                class="link-btn"
                :data-reset-member-code="u.id"
                :disabled="resetBusyIds.has(u.id)"
                @click="resetMemberCodeFlow(u)"
              >
                重置登录码
              </button>
            </template>
            <template v-else>
              <span class="hub-inline-note">
                旧版登录码尚未补存，可在原电脑打开成员列表补存，或在此重置
              </span>
              <button
                type="button"
                class="link-btn"
                :data-reset-member-code="u.id"
                :disabled="resetBusyIds.has(u.id)"
                @click="resetMemberCodeFlow(u)"
              >
                重置登录码
              </button>
            </template>
          </div>
        </div>
        <div class="hub-inline-btns hub-member-actions">
          <button
            type="button"
            class="btn small ghost hub-member-more-btn"
            :data-user-more="u.id"
            title="编辑、重置登录码、停用或删除"
            :aria-label="`管理${u.name}的账号`"
            aria-haspopup="menu"
            @click.stop="openUserMoreMenu($event, u)"
          >
            管理 <HubIcon name="chevronDown" :size="12" />
          </button>
        </div>
      </div>
    </div>
  </details>
</template>
