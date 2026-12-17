<script setup lang="ts">
import type {
  BindlePreviewProfileStats,
  BindleProfile,
  BindleProfileMappingPreview,
} from './types';

defineProps<{
  packageProfiles: BindleProfile[];
  profilesOpen: boolean;
  profileSummaryText: string;
  hasMixedExistingAndNew: boolean;
  allEntriesSelected: boolean;
  someEntriesSelected: boolean;
  entryCount: number;
  profileOverrides: Record<string, { name: string; reviewer: string }>;
  profileMappings: Record<string, string>;
  profileStats: (sourceId: string) => BindlePreviewProfileStats;
  ambiguousIdentity: (sourceId: string) => BindleProfileMappingPreview | null;
}>();

const emit = defineEmits<{
  'update:profilesOpen': [open: boolean];
  toggleAllEntries: [checked: boolean];
  toggleProfile: [sourceId: string, checked: boolean];
  updateProfileOverride: [sourceId: string, field: 'name' | 'reviewer', value: string];
  updateProfileMapping: [sourceId: string, value: string];
}>();
</script>

<template>
  <details
    class="bindle-import-section bindle-profiles"
    data-bindle-review-target
    :hidden="!packageProfiles.length"
    :open="profilesOpen"
    @toggle="emit('update:profilesOpen', ($event.target as HTMLDetailsElement).open)"
  >
    <summary>报账人 <span id="bindleProfileSummary">{{ profileSummaryText }}</span></summary>
    <p v-if="hasMixedExistingAndNew" class="bindle-profile-note">
      仅新增条目可修改姓名
    </p>
    <div class="bindle-profile-list">
      <div class="bindle-profile-labels">
        <input
          type="checkbox"
          id="bindleSelectAll"
          aria-label="全选报账人"
          title="全选报账人"
          :checked="allEntriesSelected"
          :indeterminate.prop="someEntriesSelected"
          :disabled="!entryCount"
          @change="emit('toggleAllEntries', ($event.target as HTMLInputElement).checked)"
        />
        <span>报账人</span>
        <span>审核人</span>
        <span>条目</span>
      </div>
      <div
        v-for="profile in packageProfiles"
        :key="profile.sourceId"
        class="bindle-profile-row"
        :class="{ off: profileStats(profile.sourceId).selectedCount === 0 }"
        :data-bind-profile="profile.sourceId"
      >
        <input
          type="checkbox"
          data-bind-profile-enabled
          :aria-label="`导入 ${profile.name || '该报账人'}`"
          :checked="profileStats(profile.sourceId).allSelected"
          :indeterminate.prop="profileStats(profile.sourceId).someSelected"
          @change="emit('toggleProfile', profile.sourceId, ($event.target as HTMLInputElement).checked)"
        />
        <input
          data-bind-profile-name
          aria-label="报账人"
          :value="profileOverrides[profile.sourceId]?.name ?? ''"
          placeholder="填写报账人"
          :disabled="!profileStats(profile.sourceId).hasSelectedNew"
          @input="
            emit(
              'updateProfileOverride',
              profile.sourceId,
              'name',
              ($event.target as HTMLInputElement).value,
            )
          "
        />
        <input
          data-bind-profile-reviewer
          aria-label="审核人"
          :value="profileOverrides[profile.sourceId]?.reviewer ?? ''"
          placeholder="填写审核人"
          :disabled="!profileStats(profile.sourceId).hasSelectedNew"
          @input="
            emit(
              'updateProfileOverride',
              profile.sourceId,
              'reviewer',
              ($event.target as HTMLInputElement).value,
            )
          "
        />
        <span data-bind-profile-count>{{ profileStats(profile.sourceId).countLabel }}</span>
        <select
          v-if="ambiguousIdentity(profile.sourceId)"
          :data-bind-profile-mapping="profile.sourceId"
          aria-label="选择同名报账人"
          :value="profileMappings[profile.sourceId] ?? ''"
          @change="
            emit(
              'updateProfileMapping',
              profile.sourceId,
              ($event.target as HTMLSelectElement).value,
            )
          "
        >
          <option value="">请选择本机同名报账人</option>
          <option
            v-for="p in ambiguousIdentity(profile.sourceId)!.candidates"
            :key="p.id"
            :value="p.id"
          >
            {{ p.name }} · {{ p.reviewer || '无审核人' }}
          </option>
        </select>
      </div>
    </div>
  </details>
</template>
