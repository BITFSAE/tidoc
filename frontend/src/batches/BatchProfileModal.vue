<script setup lang="ts">
import { ref } from 'vue';
import type { BatchProfileOption } from './types';

const props = defineProps<{
  profiles: BatchProfileOption[];
  selectedId: string;
}>();

const selectRef = ref<HTMLSelectElement | null>(null);
const selectedValue = ref(props.selectedId);

function getProfileId(): string {
  return selectRef.value?.value ?? selectedValue.value;
}

defineExpose({ getProfileId });
</script>

<template>
  <div class="form-row">
    <label>改为报账人</label>
    <div class="profile-picker-row">
      <select id="batchProfileSelect" ref="selectRef" v-model="selectedValue">
        <option v-for="p in profiles" :key="p.id" :value="p.id">
          {{ p.name }} · {{ p.reviewer }}
        </option>
      </select>
      <button
        type="button"
        class="btn small ghost profile-create-btn"
        data-create-profile
        data-profile-target="#batchProfileSelect"
      >
        新建报账人
      </button>
    </div>
  </div>
</template>
