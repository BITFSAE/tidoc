import { type Profile } from '../api';
import { HubUI } from '../hub-ui';
import { profileState } from './state';
import { modal, mkBtn } from './modal';
import ProfileManagerDialog from '../settings/ProfileManagerDialog.vue';
import EditProfileDialog from '../settings/EditProfileDialog.vue';
import { mountSettingsModal } from '../settings/mount';

// ------------------------------------------------------------------ 报账人管理
export function openProfileManager(forceCreate = false) {
  const { body, instance, unmount } = mountSettingsModal<{ submitAdd: () => Promise<void> }>(
    ProfileManagerDialog,
    { onEditProfile: editProfileFlow },
  );

  const addBtn = mkBtn('添加报账人', 'primary', () => instance.submitAdd());

  const m = modal({
    title: '报账人管理',
    key: 'profiles',
    wide: true,
    body,
    footer: [
      ...(forceCreate && !profileState.profiles.length
        ? [mkBtn('已有个人登录码，直接登录', 'ghost', () => {
            m.close();
            HubUI.openSettings();
          })]
        : []),
      addBtn,
      mkBtn('关闭', 'ghost', () => m.close()),
    ],
    onClose: unmount,
  });
  return m;
}

// 编辑已有报账人（后端 update_profile 支持全部字段）
export function editProfileFlow(p: Profile, onDone?: () => void) {
  let m: ReturnType<typeof modal>;
  const { body, instance, unmount } = mountSettingsModal<{ submitSave: () => Promise<void> }>(
    EditProfileDialog,
    {
      profile: p,
      onSaved: () => {
        m.close();
        if (onDone) onDone();
      },
    },
  );

  m = modal({
    title: '编辑报账人',
    body,
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      mkBtn('保存', 'primary', () => instance.submitSave()),
    ],
    onClose: unmount,
  });
  return m;
}

// 设置先显示可关闭的窗口；数据加载完成后在原层级替换，关闭后的响应不会重新打开它。
