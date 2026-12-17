import { reactive } from 'vue';
import { Api } from '../api';
import {
  loadProfiles,
  mkBtn,
  refreshEntries,
  taskProgress,
  toast,
} from '../app';
import { profileState } from '../workspace/state';
import HubDeleteUserModal from './HubDeleteUserModal.vue';
import HubEditUserModal from './HubEditUserModal.vue';
import HubExportAccountsModal from './HubExportAccountsModal.vue';
import HubMemberSetupDoneModal from './HubMemberSetupDoneModal.vue';
import HubMemberSetupModal from './HubMemberSetupModal.vue';
import HubRosterSyncModal from './HubRosterSyncModal.vue';
import HubSettingsModal from './HubSettingsModal.vue';
import {
  captureHubSession,
  hubStore,
  isHubSessionCurrent,
  isModalAlive,
  mountVueModal,
  setButtonBusy,
} from './state';
import {
  applyVisibility,
  refreshState,
  renderBatchBar,
  scheduleSync,
} from './sync';
import type {
  ApiError,
  HubUser,
  ModalHandle,
} from './types';

export async function exportMemberAccounts(): Promise<void> {
  try {
    const result = await Api.hubExportMemberAccounts();
    let dialog: ModalHandle;
    ({ modalHandle: dialog } = mountVueModal(
      HubExportAccountsModal,
      {
        count: Number(result.count),
        missingCodes: Number(result.missing_codes || 0),
      },
      {
        title: '账号表格已导出',
        footer: [
          mkBtn('关闭', 'ghost', () => dialog.close()),
          mkBtn('打开表格', 'primary', () => void Api.openPath(result.path)),
        ],
      },
    ));
  } catch (e) {
    toast((e as ApiError).message, 'err');
  }
}

export async function openMemberSetup(onDone?: () => void): Promise<void> {
  const progress = taskProgress('正在核对本机报账人和共享账号…');
  try {
    const preview = await Api.hubInitializeMembers(false);
    progress.close();
    const rows = preview.profiles || [];
    if (!rows.length) {
      toast('请先在本机创建报账人', 'err');
      return;
    }
    let dialog: ModalHandle;
    let busy = false;
    let vmRef: { getChoices: () => Record<string, string> } | null = null;
    const save = mkBtn('确认分配账号与条目', 'primary', async () => {
      if (!vmRef) return;
      const choices = vmRef.getChoices();
      if (Object.values(choices).some((value) => !value)) {
        toast('请先处理同名账号或关联冲突', 'err');
        return;
      }
      if (busy) return;
      busy = true;
      save.disabled = true;
      save.textContent = '正在分配…';
      try {
        const result = await Api.hubInitializeMembers(true, choices);
        dialog.close();
        if (typeof loadProfiles === 'function') await loadProfiles();
        await refreshEntries();
        onDone?.();
        let done: ModalHandle;
        ({ modalHandle: done } = mountVueModal(
          HubMemberSetupDoneModal,
          { assignedCount: Number(result.assigned_count || 0) },
          {
            title: '报账人账号已分配',
            footer: [
              mkBtn('关闭', 'ghost', () => done.close()),
              mkBtn('导出账号表格', 'primary', () => void exportMemberAccounts()),
            ],
          },
        ));
      } catch (e) {
        toast((e as ApiError).message, 'err');
      } finally {
        busy = false;
        save.disabled = false;
        save.textContent = '确认分配账号与条目';
      }
    });
    ({ modalHandle: dialog, vm: vmRef } = mountVueModal<{ getChoices: () => Record<string, string> }>(
      HubMemberSetupModal,
      { rows },
      {
        title: '初始化报账人账号',
        wide: true,
        guard: () => !busy,
        footer: [mkBtn('取消', 'ghost', () => dialog.close()), save],
      },
    ));
  } catch (e) {
    progress.close();
    toast((e as ApiError).message, 'err');
  }
}

export async function openRosterSync(onDone?: () => void): Promise<void> {
  if (typeof Api.hubPreviewRosterSync !== 'function') return;
  const progress = taskProgress('正在读取团队成员名册…');
  try {
    const preview = await Api.hubPreviewRosterSync();
    progress.close();
    const rows = preview.rows || [];
    const staleProfiles = preview.stale_profiles || [];
    if (!rows.length && !staleProfiles.length) {
      toast('团队服务器暂无可同步的成员账号', 'ok');
      return;
    }
    const localProfiles = preview.local_profiles || [];
    let dialog: ModalHandle;
    let busy = false;
    let vmRef: { getChoices: () => Record<string, string> } | null = null;
    const applyBtn = mkBtn('确认同步到本机', 'primary', async () => {
      if (!vmRef) return;
      const choices = vmRef.getChoices();
      if (Object.values(choices).some((v) => !v)) {
        toast('请先处理同名成员或关联冲突', 'err');
        return;
      }
      const boundPids = Object.values(choices).filter((v) => v.startsWith('bind:'));
      if (new Set(boundPids).size !== boundPids.length) {
        toast('不能将两位团队成员关联到同一个本机报账人', 'err');
        return;
      }
      if (busy) return;
      busy = true;
      setButtonBusy(applyBtn, true, '同步中…');
      try {
        const res = await Api.hubApplyRosterSync(choices, preview.preview_id);
        dialog.close();
        if (typeof loadProfiles === 'function') await loadProfiles();
        await refreshEntries();
        onDone?.();
        const summary = [
          res.created ? `新建 ${res.created} 位` : '',
          res.updated ? `更新 ${res.updated} 位` : '',
          res.bound ? `关联 ${res.bound} 位` : '',
          res.unbound ? `解绑 ${res.unbound} 位` : '',
        ].filter(Boolean).join('，');
        toast(summary ? `已同步团队成员：${summary}` : '团队成员已是最新', 'ok');
      } catch (e) {
        toast((e as ApiError).message, 'err');
      } finally {
        busy = false;
        if (isModalAlive(dialog)) setButtonBusy(applyBtn, false);
      }
    });
    ({ modalHandle: dialog, vm: vmRef } = mountVueModal<{ getChoices: () => Record<string, string> }>(
      HubRosterSyncModal,
      { rows, staleProfiles, localProfiles },
      {
        title: '同步团队成员到本机报账人',
        wide: true,
        guard: () => !busy,
        footer: [mkBtn('取消', 'ghost', () => { if (!busy) dialog.close(); }), applyBtn],
      },
    ));
  } catch (e) {
    progress.close();
    toast((e as ApiError).message, 'err');
  }
}

export function openEditUserDialog(
  user: HubUser,
  onDone?: (res?: { isSelf?: boolean; user?: HubUser }) => void | Promise<void>,
): void {
  const isSelf = user.id === hubStore.state.user_id;
  let busy = false;
  let d: ModalHandle;
  let vmRef: { getValues: () => { name: string; reviewer: string; role: string } } | null = null;
  const saveBtn = mkBtn('保存成员信息', 'primary', async () => {
    if (busy || !vmRef) return;
    const { name: nextName, reviewer: nextReviewer, role: nextRole } = vmRef.getValues();
    if (!nextName) {
      toast('姓名不能为空', 'err');
      return;
    }
    busy = true;
    setButtonBusy(saveBtn, true, '保存中…');
    try {
      const res = await Api.hubUpdateUser(user.id, {
        name: nextName,
        reviewer: nextReviewer,
        role: isSelf ? undefined : nextRole,
      });
      d.close();
      if (res.hub) hubStore.state = { ...hubStore.state, ...res.hub };
      if (isSelf) await refreshState();
      await onDone?.({ isSelf, user: res.user });
      if (res.credentials_revoked) {
        toast(`已更新「${nextName}」角色并撤销原登录码与会话，请重新生成登录码`, 'ok');
      } else {
        toast(`已保存「${nextName}」`, 'ok');
      }
    } catch (e) {
      toast((e as ApiError).message, 'err');
    } finally {
      busy = false;
      if (isModalAlive(d)) setButtonBusy(saveBtn, false);
    }
  });
  ({ modalHandle: d, vm: vmRef } = mountVueModal<{
    getValues: () => { name: string; reviewer: string; role: string };
  }>(
    HubEditUserModal,
    { user, currentUserId: hubStore.state.user_id },
    {
      title: `编辑成员 · ${user.name}`,
      compact: true,
      guard: () => !busy,
      footer: [mkBtn('取消', 'ghost', () => { if (!busy) d.close(); }), saveBtn],
    },
  ));
}

export function openDeleteUserDialog(
  user: HubUser,
  {
    supportsDelete = true,
    onDone,
  }: { supportsDelete?: boolean; onDone?: (res: { deleted?: boolean; disabled?: boolean; userId: string }) => void | Promise<void> } = {},
): void {
  if (!user || user.id === hubStore.state.user_id) {
    toast('不能删除当前正在使用的管理员账号', 'err');
    return;
  }
  const session = captureHubSession();
  const dialogState = reactive({ errorMessage: '' });
  let busy = false;
  let d: ModalHandle;
  const cancelBtn = mkBtn('取消', 'ghost', () => {
    if (!busy) d.close();
  });
  let disableInsteadBtn: HTMLButtonElement | null = null;
  const delBtn = mkBtn('确认彻底删除', 'danger', async () => {
    if (busy) return;
    if (!isHubSessionCurrent(session, { requireConnected: false })) {
      d.close();
      toast('共享区账号已切换，已取消删除操作', 'err');
      return;
    }
    busy = true;
    cancelBtn.disabled = true;
    if (disableInsteadBtn) disableInsteadBtn.disabled = true;
    dialogState.errorMessage = '';
    setButtonBusy(delBtn, true, '删除中…');
    try {
      await Api.hubDeleteUser(user.id);
      d.close();
      if (isHubSessionCurrent(session, { requireConnected: false })) {
        toast(`已彻底删除「${user.name}」`, 'ok');
        await onDone?.({ deleted: true, userId: user.id });
      }
    } catch (e) {
      const msg = (e as ApiError)?.message || '删除失败';
      dialogState.errorMessage = msg;
      if (disableInsteadBtn && !user.disabled && /停用|历史|旧|升级/.test(msg)) {
        disableInsteadBtn.classList.remove('hidden');
      }
    } finally {
      busy = false;
      if (isModalAlive(d)) {
        cancelBtn.disabled = false;
        if (disableInsteadBtn) disableInsteadBtn.disabled = false;
        setButtonBusy(delBtn, false);
      }
    }
  });
  if (!supportsDelete) delBtn.disabled = true;

  const footer: HTMLButtonElement[] = [cancelBtn];
  if (!user.disabled) {
    const btn: HTMLButtonElement = mkBtn('改用停用', 'primary', async () => {
      if (busy) return;
      if (!isHubSessionCurrent(session, { requireConnected: false })) {
        d.close();
        toast('共享区账号已切换，已取消停用操作', 'err');
        return;
      }
      busy = true;
      cancelBtn.disabled = true;
      delBtn.disabled = true;
      setButtonBusy(btn, true, '停用中…');
      try {
        await Api.hubUpdateUser(user.id, { disabled: true });
        d.close();
        if (isHubSessionCurrent(session, { requireConnected: false })) {
          toast(`已停用「${user.name}」，历史记录已保留`, 'ok');
          await onDone?.({ disabled: true, userId: user.id });
        }
      } catch (e) {
        dialogState.errorMessage = (e as ApiError)?.message || '停用失败';
      } finally {
        busy = false;
        if (isModalAlive(d)) {
          cancelBtn.disabled = false;
          if (supportsDelete) delBtn.disabled = false;
          setButtonBusy(btn, false);
        }
      }
    });
    if (supportsDelete) btn.classList.add('hidden');
    footer.push(btn);
    disableInsteadBtn = btn;
  }
  footer.push(delBtn);

  ({ modalHandle: d } = mountVueModal(
    HubDeleteUserModal,
    {
      user,
      supportsDelete,
      dialogState,
    },
    {
      title: `删除成员账号 · ${user.name}`,
      compact: true,
      guard: () => !busy,
      footer,
    },
  ));
  cancelBtn.focus?.();
}

export async function openSettings(): Promise<void> {
  await refreshState();
  const profiles = (typeof profileState !== 'undefined' && profileState.profiles
    ? profileState.profiles
    : []) as Array<{ name?: string; reviewer?: string; is_default?: boolean }>;
  const defaultProfile = profiles.find((p) => p.is_default) || profiles[0] || {};
  let m: ModalHandle;
  let vmRef: { refreshAdminIfMounted: () => Promise<void> } | null = null;

  ({ modalHandle: m, vm: vmRef } = mountVueModal<{ refreshAdminIfMounted: () => Promise<void> }>(
    HubSettingsModal,
    {
      defaultProfileName: defaultProfile.name || '',
      defaultProfileReviewer: defaultProfile.reviewer || '',
      onRefreshState: refreshState,
      onApplyVisibility: () => {
        applyVisibility();
        renderBatchBar();
      },
      onScheduleSync: scheduleSync,
      onOpenMemberSetup: openMemberSetup,
      onOpenRosterSync: openRosterSync,
      onExportMemberAccounts: exportMemberAccounts,
      onOpenEditUser: openEditUserDialog,
      onOpenDeleteUser: openDeleteUserDialog,
    },
    {
      title: '协同共享区',
      key: 'hub-settings',
      wide: true,
      footer: [mkBtn('关闭', 'ghost', () => m.close())],
    },
  ));

  if (hubStore.state.connected && typeof Api.hubRefreshMe === 'function') {
    const session = captureHubSession();
    Api.hubRefreshMe()
      .then(async (res) => {
        if (!isModalAlive(m) || !isHubSessionCurrent(session)) return;
        const prevRole = hubStore.state.role;
        const prevName = hubStore.state.name;
        if (res?.hub) hubStore.state = { ...hubStore.state, ...res.hub };
        if (
          res?.role_changed
          || res?.name_changed
          || hubStore.state.role !== prevRole
          || hubStore.state.name !== prevName
        ) {
          applyVisibility();
          renderBatchBar();
          await vmRef?.refreshAdminIfMounted();
        }
      })
      .catch(() => {});
  }
}
