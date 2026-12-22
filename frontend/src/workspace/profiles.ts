import { type Profile } from '../api';
import { HubUI } from '../hub-ui';
import { profileState } from './state';
import { modal, mkBtn } from './modal';
import ProfileManagerDialog from '../settings/ProfileManagerDialog.vue';
import EditProfileDialog from '../settings/EditProfileDialog.vue';

// ------------------------------------------------------------------ 报账人管理
export function openProfileManager(forceCreate = false) {
  const m = modal({
    title: '报账人管理',
    key: 'profiles',
    wide: true,
    bodyComponent: ProfileManagerDialog,
    bodyProps: { onEditProfile: editProfileFlow },
    footer: [
      ...(forceCreate && !profileState.profiles.length && profileState.scheme?.package_id === 'org.bitfsae.reimbursement'
        ? [mkBtn('用团队共享区登录码登录', 'ghost', () => {
            m.close();
            HubUI.openSettings();
          })]
        : []),
      mkBtn('添加报账人', 'primary', () => m.getBodyComponent<InstanceType<typeof ProfileManagerDialog>>()?.submitAdd()),
      mkBtn('关闭', 'ghost', () => m.close()),
    ],
  });
  return m;
}

// 编辑已有报账人（后端 update_profile 支持全部字段）
export function editProfileFlow(p: Profile, onDone?: () => void) {
  const m = modal({
    title: '编辑报账人',
    bodyComponent: EditProfileDialog,
    bodyProps: {
      profile: p,
      onSaved: () => {
        m.close();
        onDone?.();
      },
    },
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      mkBtn('保存', 'primary', () => m.getBodyComponent<InstanceType<typeof EditProfileDialog>>()?.submitSave()),
    ],
  });
  return m;
}
