<script setup lang="ts">
import { computed, ref } from 'vue';
import { AdapterUI } from '../adapter-ui';
import { Api, type Profile } from '../api';
import { HubUI } from '../hub-ui';
import { State } from '../workspace/state';
import { toast } from '../workspace/common';
import { loadProfiles } from '../workspace/startup';

const props = defineProps<{
  onEditProfile: (profile: Profile, onDone: () => void) => void;
}>();

const nameInput = ref('');
const formGrid = ref<HTMLElement | null>(null);
const reviewerControlHtml = computed(() => AdapterUI.reviewerControl('pfReviewer'));

function hubNote(profile: Profile): string {
  if (profile.hub && typeof HubUI !== 'undefined' && HubUI.isConnected()) {
    return profile.hub.disabled ? ' · 共享账号已停用' : ' · 已关联共享账号';
  }
  return '';
}

async function onSetDefault(profile: Profile): Promise<void> {
  try {
    await Api.setDefaultProfile(profile.id);
    await loadProfiles();
  } catch (e) {
    toast((e as Error).message, 'err');
  }
}

async function onDelete(profile: Profile): Promise<void> {
  try {
    await Api.deleteProfile(profile.id);
    await loadProfiles();
    toast('已删除', 'ok');
  } catch (e) {
    toast((e as Error).message, 'err');
  }
}

async function submitAdd(): Promise<void> {
  const name = nameInput.value.trim();
  const reviewerEl = formGrid.value?.querySelector('#pfReviewer') as HTMLInputElement | null;
  const reviewer = (reviewerEl?.value || '').trim();
  if (!name || (AdapterUI.reviewerRequired() && !reviewer)) {
    toast(AdapterUI.reviewerRequired() ? '请填写姓名与审核人' : '请填写姓名', 'err');
    return;
  }
  try {
    await Api.createProfile(name, reviewer, State.profiles.length === 0, {});
    await loadProfiles();
    nameInput.value = '';
    if (reviewerEl) reviewerEl.value = '';
    toast('报账人已添加', 'ok');
  } catch (e) {
    toast((e as Error).message, 'err');
  }
}

defineExpose({ submitAdd });
</script>

<template>
  <div class="profile-list">
    <p v-if="!State.profiles.length" class="empty-sub">还没有报账人。</p>
    <div v-for="p in State.profiles" :key="p.id" class="profile-row">
      <div class="profile-row-main">
        <div class="profile-row-title">
          <b>{{ p.name }}</b>
          <span class="arrow">→</span>
          {{ p.reviewer }}
          <span v-if="p.is_default" class="badge pass">默认</span>
        </div>
        <div class="profile-row-extra">发票归属人{{ hubNote(p) }}</div>
      </div>
      <div class="profile-row-actions">
        <button class="btn small ghost" @click="props.onEditProfile(p, () => {})">编辑</button>
        <button v-if="!p.is_default" class="btn small ghost" @click="onSetDefault(p)">设为默认</button>
        <button class="btn small danger" @click="onDelete(p)">删除</button>
      </div>
    </div>
  </div>
  <div>
    <h3 class="detail-section" style="margin:18px 0 10px">
      <span>新增报账人</span>
      <span class="h3-line"></span>
    </h3>
    <div class="form-grid" ref="formGrid">
      <div class="form-row">
        <label>姓名 *</label>
        <input id="pfName" v-model="nameInput" placeholder="必填" />
      </div>
      <div style="display: contents" v-html="reviewerControlHtml"></div>
    </div>
  </div>
</template>
