<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref } from 'vue';
import { Api } from '../api';
import HubAdminInvitesSection from './HubAdminInvitesSection.vue';
import HubAdminMembersSection from './HubAdminMembersSection.vue';
import HubAdminSpacesSection from './HubAdminSpacesSection.vue';
import { captureHubSession, enhanceSelectsIn, isHubSessionCurrent } from './state';
import type {
  ApiError,
  HubAdminUiPrefs,
  HubInvite,
  HubSpace,
  HubUser,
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

let unmounted = false;

function onSectionToggle(section: string, ev: Event): void {
  const target = ev.target as HTMLDetailsElement | null;
  if (!target) return;
  if (target.open) props.uiPrefs.openSections.add(section);
  else props.uiPrefs.openSections.delete(section);
}

function handleFallbackMenu(menu: HTMLElement): void {
  if (rootRef.value) {
    (rootRef.value as HTMLElement & { __lastUserMenu?: HTMLElement }).__lastUserMenu = menu;
  }
}

async function load(): Promise<void> {
  const session = captureHubSession();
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
    if (unmounted || !isHubSessionCurrent(session, { requireAdmin: true })) {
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
    if (unmounted || !isHubSessionCurrent(session, { requireConnected: false })) {
      return;
    }
    loading.value = false;
    loadError.value = (e as ApiError).message || '加载失败';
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

      <HubAdminSpacesSection
        :spaces="spaces"
        :open="uiPrefs.openSections.has('spaces')"
        :on-toggle="(ev: Event) => onSectionToggle('spaces', ev)"
        :on-reload="load"
      />

      <HubAdminInvitesSection
        :invites="invites"
        :open="uiPrefs.openSections.has('invites')"
        :on-toggle="(ev: Event) => onSectionToggle('invites', ev)"
        :on-reload="load"
      />

      <HubAdminMembersSection
        :users="users"
        :supports-user-delete="supportsUserDelete"
        :ui-prefs="uiPrefs"
        :open="uiPrefs.openSections.has('users')"
        :on-toggle="(ev: Event) => onSectionToggle('users', ev)"
        :on-reload="load"
        :on-refresh-state="onRefreshState"
        :on-open-edit-user="onOpenEditUser"
        :on-open-delete-user="onOpenDeleteUser"
        :on-fallback-menu="handleFallbackMenu"
      />
    </template>
  </div>
</template>
