import { Api, type Profile } from '../../api';
import { AdapterUI } from '../../adapter-ui';
import { RailwayUI } from '../../railway-ui';
import { mountVue } from '../../mount';
import QuickProfileCreateDialog from '../../dialogs/QuickProfileCreateDialog.vue';
import { entryState, filterState, profileState } from '../state';
import { el, toast, MULTI_CLAIMANT_KEY, VIEW_GROUP_BY_KEY } from '../common';
import { renderEntries, syncGroupingControls } from '../entries';
import { modal, mkBtn, type ModalApi } from '../modal';
import { openProfileManager } from '../profiles';
import { renderProfileSelects } from './filterOptions';
import { persistViewPreference } from './preferences';

export async function loadProfiles(): Promise<void> {
  const previousCount = profileState.profiles.length;
  const hadLoaded = profileState.profilesLoaded;
  profileState.profiles = await Api.listProfiles();
  profileState.profilesLoaded = true;
  profileState.profileById = Object.fromEntries(profileState.profiles.map((p) => [p.id, p]));
  if (hadLoaded && previousCount < 2 && profileState.profiles.length >= 2 && !profileState.multiClaimantMode) {
    profileState.multiClaimantMode = true;
    localStorage.setItem(MULTI_CLAIMANT_KEY, '1');
    try { await Api.setAppPreference(MULTI_CLAIMANT_KEY, '1'); } catch (e) {}
    toast('已自动开启代填模式', 'ok');
  }
  const groupingChanged = reconcileGroupingForProfiles();
  renderProfileSelects();
  // 卡片上的报账人徽标只在有多个报账人时显示；人数跨过 1 个与多个的界线时，已显示的卡片要跟着刷新。
  if (hadLoaded && entryState.entries.length
    && ((previousCount > 1) !== (profileState.profiles.length > 1) || groupingChanged)) renderEntries();
  if (!profileState.profiles.length) {
    openProfileManager(true);
    return;
  }
  const def = profileState.profiles.find((p) => p.is_default) || profileState.profiles[0];
  profileState.currentProfileId = def.id;
}

// 两个及以上报账人时默认按报账人分组；用户自己选过分组就保持原选择。
export function reconcileGroupingForProfiles(): boolean {
  const previous = filterState.groupBy;
  if (profileState.profiles.length > 1) {
    if (!filterState.groupByExplicit && filterState.groupBy === 'none') filterState.groupBy = 'profile';
  } else if (filterState.groupBy === 'profile') {
    filterState.groupBy = 'none';
    if (filterState.groupByExplicit) persistViewPreference(VIEW_GROUP_BY_KEY, 'none');
  }
  if (filterState.groupBy === previous) return false;
  syncGroupingControls();
  if (typeof RailwayUI !== 'undefined') RailwayUI.syncControls();
  return true;
}

export function openQuickProfileCreate(onCreated: (profile: Profile) => void): void {
  const body = el('div');
  const { instance, unmount } = mountVue<{
    getValues: () => { name: string; reviewer: string };
    focusName: () => void;
  }>(body, QuickProfileCreateDialog, {});
  let m!: ModalApi;
  const createBtn = mkBtn('创建并选中', 'primary', async () => {
    const { name, reviewer } = instance.getValues();
    if (!name || (AdapterUI.reviewerRequired() && !reviewer)) {
      toast(AdapterUI.reviewerRequired() ? '请填写姓名与审核人' : '请填写姓名', 'err');
      return;
    }
    createBtn.disabled = true;
    try {
      const profile = await Api.createProfile(name, reviewer, profileState.profiles.length === 0, {});
      await loadProfiles();
      m.close();
      onCreated(profile);
      toast(`已新建报账人「${profile.name}」`, 'ok');
    } catch (e) {
      createBtn.disabled = false;
      toast((e as Error).message, 'err');
    }
  }) as HTMLButtonElement;
  m = modal({
    title: '新建报账人',
    compact: true,
    body,
    onClose: unmount,
    footer: [mkBtn('取消', 'ghost', () => m.close()), createBtn],
  });
  setTimeout(() => instance.focusName(), 20);
}
