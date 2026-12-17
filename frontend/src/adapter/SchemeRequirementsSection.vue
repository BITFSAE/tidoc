<script setup lang="ts">
import { sameValue } from './logic';
import type { FixedMaterialRow, RequirementRowState } from './schemeModel';

defineProps<{
  fixedMaterials: FixedMaterialRow[];
  requirementRows: RequirementRowState[];
}>();
</script>

<template>
  <section class="settings-block">
    <div class="settings-block-title">材料要求</div>
    <div class="settings-row is-locked">
      <div class="settings-row-copy">
        <b>{{ fixedMaterials[0].label }}</b>
        <span>{{ fixedMaterials[0].help }}</span>
      </div>
      <span class="settings-fixed-required">{{ fixedMaterials[0].state }}</span>
    </div>

    <div
      v-for="req in requirementRows"
      :key="req.key"
      :class="['settings-row', { 'is-dirty': !sameValue(req.value, req.initial) }]"
    >
      <div class="settings-row-copy">
        <b>
          {{ req.label }}
          <small class="setting-flag is-changed" :hidden="sameValue(req.value, req.baseline)">
            已自定义
          </small>
          <button
            type="button"
            class="link-btn"
            :hidden="sameValue(req.value, req.baseline)"
            @click="req.value = req.baseline"
          >
            恢复默认
          </button>
        </b>
        <span>{{ req.help }}</span>
      </div>
      <div class="settings-row-control">
        <label class="switch-line">
          <input v-model="req.value" type="checkbox" />
          <span>{{ req.value ? '必需' : '可选' }}</span>
        </label>
      </div>
    </div>

    <div v-for="fixed in fixedMaterials.slice(1)" :key="fixed.id" class="settings-row is-locked">
      <div class="settings-row-copy">
        <b>{{ fixed.label }}</b>
        <span>{{ fixed.help }}</span>
      </div>
      <span class="settings-fixed-required">{{ fixed.state }}</span>
    </div>
  </section>
</template>
