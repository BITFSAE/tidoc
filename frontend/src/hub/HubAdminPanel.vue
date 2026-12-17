<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref } from 'vue';
import { Api } from '../api';
import { closeEntryMenu, el, esc, showContextMenu, toast, uiIcon } from '../app';
import HubIcon from './HubIcon.vue';
import { copySecretText, enhanceSelectsIn, hubRuntime, hubStore } from './state';
import {
  SPACE_STATUS_LABELS,
  type ApiError,
  type HubAdminUiPrefs,
  type HubInvite,
  type HubSpace,
  type HubUser,
} from './types';

const props = defineProps<{
  uiPrefs: HubAdminUiPrefs;
  onRefreshState: () => Promise<unknown>;
  onOpenMemberSetup: (onDone: () => void) => Promise<void>;
  onOpenRosterSync: (onDone: () => void) => Promise<void>;
  onExportMemberAccounts: () => Promise<void>;
  onOpenEditUser: (
    user: HubUser,
    onDone: (res?: { isSelf?: boolean }) => Promise<void>,
  ) => void;
  onOpenDeleteUser: (
    user: HubUser,
    opts: { supportsDelete: boolean; onDone: () => Promise<void> },
  ) => void;
}>();

const rootRef = ref<HTMLElement | null>(null);
const loading = ref(true);
const loadError = ref('');
const spaces = ref<HubSpace[]>([]);
const invites = ref<HubInvite[]>([]);
const users = ref<HubUser[]>([]);
const supportsUserDelete = ref(true);
const supportsSharedLoginCodes = ref(true);

const invRole = ref<'member' | 'admin'>('member');
const invUses = ref<number>(20);
const invNote = ref('');

const memberSearch = ref(props.uiPrefs.memberSearch);
const memberRole = ref(props.uiPrefs.memberRole);
const memberStatus = ref(props.uiPrefs.memberStatus);
const resetBusyIds = reactive(new Set<string>());

let unmounted = false;

const filteredUsers = computed(() => {
  const q = memberSearch.value.trim().toLowerCase();
  const roleVal = memberRole.value;
  const statusVal = memberStatus.value;
  return users.value.filter((u) => {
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
  return isFiltered ? `显示 ${filteredUsers.value.length} / ${users.value.length} 人` : '';
});

function syncFilterPrefs(): void {
  props.uiPrefs.memberSearch = memberSearch.value;
  props.uiPrefs.memberRole = memberRole.value;
  props.uiPrefs.memberStatus = memberStatus.value;
}

function onSectionToggle(section: string, ev: Event): void {
  const target = ev.target as HTMLDetailsElement | null;
  if (!target) return;
  if (target.open) props.uiPrefs.openSections.add(section);
  else props.uiPrefs.openSections.delete(section);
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

async function load(): Promise<void> {
  const reqEpoch = hubRuntime.sessionEpoch;
  const reqIdentity = hubRuntime.syncIdentity;
  const scrollHost = (rootRef.value?.closest?.('.modal-body') as HTMLElement | null)
    || rootRef.value?.parentElement
    || null;
  const prevScrollTop = Number(scrollHost?.scrollTop || 0);
  if (!spaces.value.length && !users.value.length && !invites.value.length) {
    loading.value = true;
  }
  loadError.value = '';
  try {
    const [spRes, invRes, usrRes] = await Promise.all([
      Api.hubListSpaces(true),
      Api.hubListInvites(),
      Api.hubListUsers(),
    ]);
    const isAdminNow = hubStore.state.connected && hubStore.state.role === 'admin';
    if (
      unmounted
      || reqEpoch !== hubRuntime.sessionEpoch
      || reqIdentity !== hubRuntime.syncIdentity
      || !isAdminNow
    ) {
      return;
    }
    spaces.value = spRes.spaces || [];
    invites.value = invRes.invites || [];
    users.value = usrRes.users || [];
    supportsUserDelete.value = usrRes.supports_user_delete !== false;
    supportsSharedLoginCodes.value = usrRes.supports_shared_login_codes !== false;
    loading.value = false;
    await nextTick();
    enhanceSelectsIn(rootRef.value);
    if (scrollHost && prevScrollTop > 0) {
      scrollHost.scrollTop = prevScrollTop;
    }
  } catch (e) {
    if (
      unmounted
      || reqEpoch !== hubRuntime.sessionEpoch
      || reqIdentity !== hubRuntime.syncIdentity
    ) {
      return;
    }
    loading.value = false;
    loadError.value = (e as ApiError).message || '加载失败';
  }
}

async function handleSpaceStatus(sp: HubSpace, nextStatus: string): Promise<void> {
  try {
    await Api.hubUpdateSpace(sp.id, { status: nextStatus });
    await load();
  } catch (e) {
    toast((e as ApiError).message, 'err');
  }
}

async function handleCreateInvite(): Promise<void> {
  const maxUses = Number(invUses.value || 20);
  const note = invNote.value.trim();
  try {
    const res = await Api.hubCreateInvite(invRole.value, maxUses, 30, note);
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText && res.invite?.code) {
      navigator.clipboard.writeText(res.invite.code).catch(() => {});
    }
    toast(`已生成邀请码 ${res.invite?.code || ''}（已尝试复制到剪贴板）`, 'ok');
    invNote.value = '';
    await load();
  } catch (e) {
    toast((e as ApiError).message, 'err');
  }
}

function handleCopyInvite(code: string): void {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    navigator.clipboard
      .writeText(code)
      .then(() => toast('已复制邀请码', 'ok'))
      .catch(() => toast(`邀请码：${code}`, 'ok'));
  } else {
    toast(`邀请码：${code}`, 'ok');
  }
}

async function handleRevokeInvite(code: string): Promise<void> {
  try {
    await Api.hubRevokeInvite(code);
    toast('已撤销邀请码', 'ok');
    await load();
  } catch (e) {
    toast((e as ApiError).message, 'err');
  }
}

async function resetMemberCodeFlow(user: HubUser): Promise<void> {
  if (!user) return;
  const reqEpoch = hubRuntime.sessionEpoch;
  const reqIdentity = hubRuntime.syncIdentity;
  const isSelf = user.id === hubStore.state.user_id;
  const hadCode = !!user.has_login_code;
  const msg = isSelf
    ? `为当前管理员账号「${user.name}」生成新登录码？其他设备的旧会话和旧登录码会立即失效，当前窗口保持登录。`
    : `为「${user.name}」${hadCode ? '重置' : '生成'}登录码？原登录码和已登录设备的登录状态会失效，发票和历史保留。`;
  if (!confirm(msg)) return;
  resetBusyIds.add(user.id);
  try {
    const res = await Api.hubResetMemberCode(user.id);
    if (reqEpoch !== hubRuntime.sessionEpoch || reqIdentity !== hubRuntime.syncIdentity) return;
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
  const reqEpoch = hubRuntime.sessionEpoch;
  const reqIdentity = hubRuntime.syncIdentity;
  try {
    await Api.hubUpdateUser(user.id, { disabled: !user.disabled });
    if (reqEpoch !== hubRuntime.sessionEpoch || reqIdentity !== hubRuntime.syncIdentity) return;
    toast(user.disabled ? `已启用「${user.name}」` : `已停用「${user.name}」`, 'ok');
    await load();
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
        await load();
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
          supportsDelete: supportsUserDelete.value,
          onDone: () => load(),
        }),
      { danger: true, icon: 'trash', action: 'delete' },
    );
  }

  if (typeof showContextMenu === 'function') {
    const rect = btn?.getBoundingClientRect?.() || { left: 24, bottom: 24 };
    showContextMenu(menu, rect.left, rect.bottom + 4);
  } else if (rootRef.value) {
    (rootRef.value as HTMLElement & { __lastUserMenu?: HTMLElement }).__lastUserMenu = menu;
  }
}

onMounted(() => {
  void load();
});

onUnmounted(() => {
  unmounted = true;
});

defineExpose({ load });
</script>

<template>
  <div id="hubAdminPanel" ref="rootRef" class="hub-admin-panel">
    <p v-if="loading" class="hub-inline-note">正在加载管理信息…</p>
    <div v-else-if="loadError" class="diagnostic-section is-blocked">
      <b>加载管理数据失败</b>
      <div>{{ loadError }}</div>
    </div>
    <template v-else>
      <details
        class="detail-section minor-section"
        data-hub-section="accounts"
        :open="uiPrefs.openSections.has('accounts')"
        @toggle="onSectionToggle('accounts', $event)"
      >
        <summary>报账人账号</summary>
        <div class="hub-inline-btns">
          <button
            id="hubInitMembers"
            type="button"
            class="btn small primary"
            @click="onOpenMemberSetup(() => void load())"
          >
            按本机报账人初始化
          </button>
          <button
            id="hubSyncRoster"
            type="button"
            class="btn small ghost"
            @click="onOpenRosterSync(() => void load())"
          >
            同步团队成员到本机
          </button>
          <button
            id="hubExportMembers"
            type="button"
            class="btn small ghost"
            @click="onExportMemberAccounts()"
          >
            导出账号表格
          </button>
        </div>
        <p class="hub-inline-note">
          {{
            !supportsSharedLoginCodes
              ? '当前服务器为旧版，登录码仍从本机读取；升级团队服务器后可跨电脑查看和导出。'
              : '每人一个长期账号；管理员在任意电脑均可查看、复制或导出登录码，换电脑无需重置。'
          }}
        </p>
      </details>

      <details
        class="detail-section minor-section"
        data-hub-section="spaces"
        :open="uiPrefs.openSections.has('spaces')"
        @toggle="onSectionToggle('spaces', $event)"
      >
        <summary>共享批次（{{ spaces.length }}）</summary>
        <div class="hub-admin-list">
          <template v-if="spaces.length">
            <div v-for="sp in spaces" :key="sp.id" class="hub-admin-row">
              <div>
                <b>{{ sp.name }}</b>
                <span class="hub-inline-note">
                  {{ SPACE_STATUS_LABELS[sp.status] || sp.status }} · {{ Number(sp.entry_count || 0) }} 条
                </span>
              </div>
              <div class="hub-inline-btns">
                <button
                  v-if="sp.status === 'active'"
                  type="button"
                  class="btn small ghost"
                  :data-space-status="sp.id"
                  data-next="closed"
                  @click="handleSpaceStatus(sp, 'closed')"
                >
                  截止
                </button>
                <button
                  v-else
                  type="button"
                  class="btn small ghost"
                  :data-space-status="sp.id"
                  data-next="active"
                  @click="handleSpaceStatus(sp, 'active')"
                >
                  重新开放
                </button>
                <button
                  v-if="sp.status !== 'archived'"
                  type="button"
                  class="btn small ghost"
                  :data-space-status="sp.id"
                  data-next="archived"
                  @click="handleSpaceStatus(sp, 'archived')"
                >
                  归档
                </button>
              </div>
            </div>
          </template>
          <div v-else class="hub-inline-note">暂无共享批次</div>
        </div>
      </details>

      <details
        class="detail-section minor-section"
        data-hub-section="invites"
        :open="uiPrefs.openSections.has('invites')"
        @toggle="onSectionToggle('invites', $event)"
      >
        <summary>邀请码（{{ invites.length }}）</summary>
        <div class="hub-quick-create" style="margin-bottom:8px">
          <select id="hubAdmInvRole" v-model="invRole">
            <option value="member">队员</option>
            <option value="admin">管理员</option>
          </select>
          <input
            id="hubAdmInvUses"
            v-model.number="invUses"
            type="number"
            min="1"
            max="200"
            style="width:72px"
            title="最大使用次数"
          />
          <input id="hubAdmInvNote" v-model="invNote" placeholder="备注（如：2026赛季队员）" />
          <button id="hubAdmCreateInv" type="button" class="btn small" @click="handleCreateInvite">
            生成邀请码
          </button>
        </div>
        <div class="hub-admin-list">
          <template v-if="invites.length">
            <div v-for="inv in invites" :key="inv.code" class="hub-admin-row">
              <div>
                <code class="mono">{{ inv.code }}</code>
                <span class="hub-inline-note">
                  {{ inv.role === 'admin' ? '管理员' : '队员' }} · 已用 {{ Number(inv.uses || 0) }}/{{ Number(inv.max_uses || 0) }}{{ inv.revoked ? ' · 已撤销' : '' }}{{ inv.note ? ` · ${inv.note}` : '' }}
                </span>
              </div>
              <div class="hub-inline-btns">
                <button
                  type="button"
                  class="btn small ghost"
                  :data-copy-invite="inv.code"
                  @click="handleCopyInvite(inv.code)"
                >
                  复制
                </button>
                <button
                  v-if="!inv.revoked"
                  type="button"
                  class="btn small danger"
                  :data-revoke-invite="inv.code"
                  @click="handleRevokeInvite(inv.code)"
                >
                  撤销
                </button>
              </div>
            </div>
          </template>
          <div v-else class="hub-inline-note">暂无邀请码</div>
        </div>
      </details>

      <details
        class="detail-section minor-section"
        data-hub-section="users"
        :open="uiPrefs.openSections.has('users')"
        @toggle="onSectionToggle('users', $event)"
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
          <select
            id="hubMemberRoleFilter"
            v-model="memberRole"
            aria-label="按角色筛选"
            @change="syncFilterPrefs"
          >
            <option value="all">全部角色</option>
            <option value="member">队员</option>
            <option value="admin">管理员</option>
          </select>
          <select
            id="hubMemberStatusFilter"
            v-model="memberStatus"
            aria-label="按状态筛选"
            @change="syncFilterPrefs"
          >
            <option value="all">全部状态</option>
            <option value="active">仅启用</option>
            <option value="disabled">仅停用</option>
          </select>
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
  </div>
</template>
