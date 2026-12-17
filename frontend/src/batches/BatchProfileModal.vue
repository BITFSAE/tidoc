<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import SelectField from '../select/SelectField.vue';
import { profileState } from '../workspace/state';
import { openQuickProfileCreate } from '../workspace/startup';

const props = defineProps<{
  selectedId: string;
}>();

const selectedValue = ref(props.selectedId);

const picker = ref<InstanceType<typeof SelectField>>();
const options = computed(() => profileState.profiles.map(p => ({
  value: p.id, label: `${p.name} · ${p.reviewer}`,
})));
function createProfile(): void {
  openQuickProfileCreate((profile) => {
    selectedValue.value = profile.id;
    void nextTick(() => picker.value?.focus());
  });
}

function getProfileId(): string {
  return selectedValue.value;
}

defineExpose({ getProfileId });
</script>

<template>
  <div class="form-row">
    <label>改为报账人</label>
    <div class="profile-picker-row">
      <SelectField ref="picker" id="batchProfileSelect" v-model="selectedValue"
        :options="options" aria-label="改为报账人" block />
      <button
        type="button"
        class="btn small ghost profile-create-btn"
        @click="createProfile"
      >
        新建报账人
      </button>
    </div>
  </div>
</template>
