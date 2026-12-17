<script setup lang="ts">
import { ref } from 'vue';
import ReviewerField from '../settings/ReviewerField.vue';
import { AdapterUI } from '../adapter-ui';
import { Api, type Profile } from '../api';
import { toast } from '../workspace/common';
import { loadProfiles } from '../workspace/startup';

const props = defineProps<{
  profile: Profile;
  onSaved: () => void;
}>();

const nameInput = ref(props.profile.name || '');
const reviewerInput = ref(props.profile.reviewer || '');

async function submitSave(): Promise<void> {
  const name = nameInput.value.trim();
  const reviewer = reviewerInput.value.trim();
  if (!name || (AdapterUI.reviewerRequired() && !reviewer)) {
    toast(AdapterUI.reviewerRequired() ? '请填写姓名与审核人' : '请填写姓名', 'err');
    return;
  }
  try {
    await Api.updateProfile(props.profile.id, { name, reviewer });
    await loadProfiles();
    props.onSaved();
    toast('已保存', 'ok');
  } catch (e) {
    toast((e as Error).message, 'err');
  }
}

defineExpose({ submitSave });
</script>

<template>
  <div class="form-grid">
    <div class="form-row">
      <label>姓名 *</label>
      <input id="epName" v-model="nameInput" />
    </div>
    <ReviewerField id="epReviewer" v-model="reviewerInput" />
  </div>
</template>
