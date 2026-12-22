<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { profileState } from '../workspace/state';
import { Api } from '../api';
import { loadProfiles, refreshEntries, toast } from '../app';
import HubAdminPanel from './HubAdminPanel.vue';
import { hubStore } from './state';
import type {
  ApiError,
  HubAdminUiPrefs,
  HubUser,
} from './types';

const props = defineProps<{
  defaultProfileName: string;
  defaultProfileReviewer: string;
  onRefreshState: () => Promise<unknown>;
  onApplyVisibility: () => void;
  onScheduleSync: (delay?: number) => void;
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

const teamScheme = computed(() => profileState.scheme?.package_id === 'org.bitfsae.reimbursement');
const joinMode = ref<'login' | 'invite' | 'token'>('login');
const serverUrl = ref(hubStore.state.server_url || '');
const loginName = ref(props.defaultProfileName);
const loginCode = ref('');
const loginAutoReceive = ref(true);
const inviteCode = ref('');
const joinName = ref(props.defaultProfileName);
const joinReviewer = ref(props.defaultProfileReviewer);
const accessToken = ref('');
const connecting = ref(false);
const verifying = ref(false);
const autoReceiveBusy = ref(false);

const adminPanelRef = ref<InstanceType<typeof HubAdminPanel> | null>(null);

const uiPrefs = reactive<HubAdminUiPrefs>({
  openSections: new Set<string>(['users']),
  memberSearch: '',
  memberRole: 'all',
  memberStatus: 'all',
});

const showConnected = ref(!!hubStore.state.connected);
const isConnected = computed(() => showConnected.value && !!hubStore.state.connected);
const isAdmin = computed(() => isConnected.value && hubStore.state.role === 'admin');
const roleLabel = computed(() => (isAdmin.value ? '管理员' : '队员'));

watch(
  () => hubStore.state.connected,
  (connected) => {
    if (!connecting.value) {
      showConnected.value = !!connected;
      if (!connected) {
        serverUrl.value = hubStore.state.server_url || '';
      }
    }
  },
);

async function handleConnect(): Promise<void> {
  const url = serverUrl.value.trim();
  if (!url) {
    toast('请填写服务器地址', 'err');
    return;
  }
  connecting.value = true;
  try {
    let res: { hub?: Partial<typeof hubStore.state>; message?: string };
    if (joinMode.value === 'login') {
      const name = loginName.value.trim();
      const code = loginCode.value.trim();
      if (!name || !code) {
        toast('请填写姓名和个人登录码', 'err');
        return;
      }
      res = await Api.hubLogin(url, name, code, loginAutoReceive.value);
      loginCode.value = '';
    } else if (joinMode.value === 'token') {
      const tok = accessToken.value.trim();
      if (!tok) {
        toast('请填写访问令牌', 'err');
        return;
      }
      res = await Api.hubConnectToken(url, tok);
    } else {
      const code = inviteCode.value.trim();
      const name = joinName.value.trim();
      const reviewer = joinReviewer.value.trim();
      if (!code) {
        toast('请填写邀请码', 'err');
        return;
      }
      if (!name) {
        toast('请填写本人姓名', 'err');
        return;
      }
      res = await Api.hubJoin(url, code, name, reviewer);
    }
    if (res.hub) hubStore.state = { ...hubStore.state, ...res.hub };
    props.onApplyVisibility();
    await props.onRefreshState();
    if (joinMode.value === 'login' && typeof loadProfiles === 'function') {
      await loadProfiles();
    }
    await refreshEntries();
    toast(res.message || '已连接共享区', 'ok');
    showConnected.value = true;
  } catch (e) {
    toast((e as ApiError).message, 'err');
  } finally {
    connecting.value = false;
  }
}

async function handleAutoReceiveChange(ev: Event): Promise<void> {
  const target = ev.target as HTMLInputElement;
  const nextVal = target.checked;
  autoReceiveBusy.value = true;
  try {
    const res = await Api.hubSetAutoReceiveBatches(nextVal);
    if (res.hub) hubStore.state = { ...hubStore.state, ...res.hub };
    props.onScheduleSync(0);
  } catch (e) {
    target.checked = !!hubStore.state.auto_receive_batches;
    toast((e as ApiError).message, 'err');
  } finally {
    autoReceiveBusy.value = false;
  }
}

async function handleVerify(): Promise<void> {
  verifying.value = true;
  const wasAdmin = isAdmin.value;
  try {
    const res = await Api.hubRefreshMe();
    if (res.hub) hubStore.state = { ...hubStore.state, ...res.hub };
    props.onApplyVisibility();
    toast('连接正常', 'ok');
    if (wasAdmin && isAdmin.value) {
      await adminPanelRef.value?.load();
    }
  } catch (e) {
    toast((e as ApiError).message, 'err');
  } finally {
    verifying.value = false;
  }
}

async function handleDisconnect(): Promise<void> {
  if (!confirm('断开后将清除本机保存的共享区令牌，已拉取到本地的条目不受影响。确定断开吗？')) {
    return;
  }
  try {
    const res = await Api.hubDisconnect();
    if (res.hub) hubStore.state = { ...hubStore.state, ...res.hub };
    serverUrl.value = hubStore.state.server_url || '';
    props.onApplyVisibility();
    await props.onRefreshState();
    await refreshEntries();
    toast(res.message || '已断开', 'ok');
    showConnected.value = false;
  } catch (e) {
    toast((e as ApiError).message, 'err');
  }
}

async function refreshAdminIfMounted(): Promise<void> {
  if (isAdmin.value) {
    await adminPanelRef.value?.load();
  }
}

defineExpose({ refreshAdminIfMounted });
</script>

<template>
  <div class="hub-settings">
    <template v-if="!isConnected">
      <p v-if="teamScheme" class="hub-inline-note">BITFSAE 服务器仅供车队成员使用。请向管理员领取登录码。</p>
      <div class="bindle-segments" role="radiogroup" aria-label="连接方式">
        <label>
          <input v-model="joinMode" type="radio" name="hubJoinMode" value="login" />
          <span>个人登录码</span>
        </label>
        <label>
          <input v-model="joinMode" type="radio" name="hubJoinMode" value="invite" />
          <span>邀请码加入</span>
        </label>
        <label>
          <input v-model="joinMode" type="radio" name="hubJoinMode" value="token" />
          <span>管理员令牌</span>
        </label>
      </div>

      <div class="form-row">
        <label for="hubServerUrl">服务器地址</label>
        <input
          id="hubServerUrl"
          v-model="serverUrl"
          placeholder="填写团队管理员提供的地址"
        />
      </div>

      <button v-if="teamScheme && hubStore.state.default_url && !serverUrl" type="button" class="link-btn"
        id="hubUseTeamServer" @click="serverUrl = hubStore.state.default_url">填入 BITFSAE 车队服务器地址</button>

      <div id="hubLoginFields" :class="{ hidden: joinMode !== 'login' }">
        <div class="form-grid compact">
          <div class="form-row">
            <label for="hubLoginName">姓名</label>
            <input id="hubLoginName" v-model="loginName" autocomplete="username" />
          </div>
          <div class="form-row">
            <label for="hubLoginCode">个人登录码</label>
            <input
              id="hubLoginCode"
              v-model="loginCode"
              type="password"
              autocomplete="current-password"
              placeholder="成员和管理员均可用，换电脑仍用同一码"
            />
          </div>
        </div>
        <label class="hub-inline-check">
          <input id="hubLoginAutoReceive" v-model="loginAutoReceive" type="checkbox" />
          自动接收并同步我的共享批次
        </label>
        <p class="hub-inline-note">
          成员和管理员均可用长期姓名与个人登录码登录；首次使用管理员令牌请切换「管理员令牌」。
        </p>
      </div>

      <div id="hubInviteFields" :class="{ hidden: joinMode !== 'invite' }">
        <div class="form-row">
          <label for="hubInviteCode">邀请码</label>
          <input
            id="hubInviteCode"
            v-model="inviteCode"
            placeholder="向管理员获取一次性/团队邀请码"
            autocomplete="off"
          />
        </div>
        <div class="form-grid compact">
          <div class="form-row">
            <label for="hubJoinName">本人姓名</label>
            <input id="hubJoinName" v-model="joinName" placeholder="必填" />
          </div>
          <div class="form-row">
            <label for="hubJoinReviewer">对应审核人</label>
            <input id="hubJoinReviewer" v-model="joinReviewer" placeholder="可选" />
          </div>
        </div>
      </div>

      <div id="hubTokenFields" :class="{ hidden: joinMode !== 'token' }">
        <div class="form-row">
          <label for="hubAccessToken">访问令牌</label>
          <input
            id="hubAccessToken"
            v-model="accessToken"
            type="password"
            placeholder="th_..."
            autocomplete="off"
          />
        </div>
      </div>

      <div class="hub-settings-actions">
        <span class="hub-inline-note">收款账号与密钥仅存本机</span>
        <button
          id="hubConnectBtn"
          type="button"
          class="btn primary"
          :disabled="connecting"
          @click="handleConnect"
        >
          {{ connecting ? '连接中…' : '连接共享区' }}
        </button>
      </div>
    </template>

    <template v-else>
      <div class="settings-block">
        <div class="settings-row">
          <div class="settings-row-copy">
            <b id="hubConnectedTitle">{{ hubStore.state.name || '已连接' }}（{{ roleLabel }}）</b>
            <span id="hubConnectedMeta">
              {{ hubStore.state.server_url }} · 令牌 {{ hubStore.state.token_masked || '已保存' }}
            </span>
          </div>
          <div class="hub-inline-btns">
            <button
              id="hubVerifyBtn"
              type="button"
              class="btn small ghost"
              :disabled="verifying"
              @click="handleVerify"
            >
              验证连接
            </button>
            <button
              id="hubDisconnectBtn"
              type="button"
              class="btn small danger"
              @click="handleDisconnect"
            >
              断开
            </button>
          </div>
        </div>
      </div>

      <template v-if="!isAdmin">
        <label class="hub-inline-check">
          <input
            id="hubAutoReceive"
            type="checkbox"
            :checked="!!hubStore.state.auto_receive_batches"
            :disabled="autoReceiveBusy"
            @change="handleAutoReceiveChange"
          />
          自动接收我的新共享批次
        </label>
        <p class="hub-inline-note">已有批次的自动同步在各批次「共享设置」中调整。</p>
        <p id="hubReceiveStatus" class="hub-inline-note" role="status">
          {{ hubStore.receiveStatusText }}
        </p>
      </template>

      <HubAdminPanel
        v-if="isAdmin"
        ref="adminPanelRef"
        :ui-prefs="uiPrefs"
        :on-refresh-state="onRefreshState"
        :on-open-member-setup="onOpenMemberSetup"
        :on-open-roster-sync="onOpenRosterSync"
        :on-export-member-accounts="onExportMemberAccounts"
        :on-open-edit-user="onOpenEditUser"
        :on-open-delete-user="onOpenDeleteUser"
      />
    </template>
  </div>
</template>
