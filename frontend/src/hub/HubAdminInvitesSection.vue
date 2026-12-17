<script setup lang="ts">
import { ref } from 'vue';
import { Api } from '../api';
import { toast } from '../app';
import SelectField from '../select/SelectField.vue';
import { copyTextToClipboard } from './state';
import type { ApiError, HubInvite } from './types';

const inviteRoleOptions = [
  { value: 'member', label: '队员' },
  { value: 'admin', label: '管理员' },
];

const props = defineProps<{
  invites: HubInvite[];
  open: boolean;
  onToggle: (ev: Event) => void;
  onReload: () => Promise<void>;
}>();

const invRole = ref('member');
const invUses = ref<number>(20);
const invNote = ref('');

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
    await props.onReload();
  } catch (e) {
    toast((e as ApiError).message, 'err');
  }
}

function handleCopyInvite(code: string): void {
  void copyTextToClipboard(code, toast, {
    successMessage: '已复制邀请码',
    failureMessage: `邀请码：${code}`,
    failureKind: 'ok',
  });
}

async function handleRevokeInvite(code: string): Promise<void> {
  try {
    await Api.hubRevokeInvite(code);
    toast('已撤销邀请码', 'ok');
    await props.onReload();
  } catch (e) {
    toast((e as ApiError).message, 'err');
  }
}
</script>

<template>
  <details
    class="detail-section minor-section"
    data-hub-section="invites"
    :open="open"
    @toggle="onToggle"
  >
    <summary>邀请码（{{ invites.length }}）</summary>
    <div class="hub-quick-create" style="margin-bottom:8px">
      <SelectField
        id="hubAdmInvRole"
        v-model="invRole"
        :options="inviteRoleOptions"
        aria-label="邀请角色"
      />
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
</template>
