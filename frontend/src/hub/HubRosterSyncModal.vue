<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref } from 'vue';
import { enhanceSelectsIn } from './state';
import type {
  HubRosterStaleProfile,
  HubRosterSyncRow,
  TidocProfile,
} from './types';

const props = defineProps<{
  rows: HubRosterSyncRow[];
  staleProfiles: HubRosterStaleProfile[];
  localProfiles: TidocProfile[];
}>();

const rootRef = ref<HTMLElement | null>(null);
const choices = reactive<Record<string, string>>(
  Object.fromEntries(
    props.rows.map((row) => [row.user?.id || '', row.choice || '']),
  ),
);

const staleNames = computed(() => props.staleProfiles.map((p) => p.name).join('、'));

function describeRow(row: HubRosterSyncRow): string {
  if (row.action === 'conflict') return row.conflict_reason || '有同名或映射冲突，请手动选择';
  if (row.action === 'update') return '服务端姓名或审核人已修改，将同步更新本机报账人';
  if (row.action === 'disabled') return '服务端已停用，保留本机历史并标为已停用';
  if (row.action === 'unchanged') return '已与本机报账人关联一致';
  if (row.action === 'bind') return '可关联到本机已有报账人';
  if (row.action === 'create') return '将在本机新建对应报账人并建立关联';
  if (row.action === 'skip_disabled') return '服务端已停用，默认不新建';
  return '';
}

function statusTagsFor(row: HubRosterSyncRow): string {
  const u = row.user;
  if (!u) return '';
  return [u.role === 'admin' ? '管理员' : '队员', u.disabled ? '已停用' : '']
    .filter(Boolean)
    .join(' · ');
}

function candidatesFor(row: HubRosterSyncRow): TidocProfile[] {
  if (row.bound_profile) {
    return props.localProfiles.filter((p) => p.id !== row.bound_profile!.id);
  }
  return row.local_candidates || props.localProfiles;
}

function getChoices(): Record<string, string> {
  return { ...choices };
}

onMounted(() => {
  void nextTick(() => enhanceSelectsIn(rootRef.value));
});

defineExpose({ getChoices });
</script>

<template>
  <div ref="rootRef" class="hub-member-setup">
    <p>将团队名册同步到本机报账人，换电脑或由其他管理员代上传时沿用同一账号。</p>
    <p v-if="staleProfiles.length" class="hub-inline-note">
      {{ staleNames }}的原共享账号已删除。确认后解除失效关联，保留本机条目和材料；也可在下方选择关联新账号。
    </p>
    <div class="hub-member-table-wrap">
      <table class="hub-member-table">
        <thead>
          <tr>
            <th>团队成员</th>
            <th>同步到本机报账人</th>
            <th>说明</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, idx) in rows" :key="row.user?.id || idx">
            <td>
              <b>{{ row.user?.name || '' }}</b>
              <small v-if="row.user?.reviewer">{{ row.user.reviewer }}</small>
              <small v-if="statusTagsFor(row)">{{ statusTagsFor(row) }}</small>
            </td>
            <td>
              <select
                v-model="choices[row.user?.id || '']"
                :data-roster-user="row.user?.id || ''"
                :aria-label="`同步${row.user?.name || ''}到本机报账人`"
              >
                <option v-if="!row.choice" value="">有同名或冲突，请选择</option>
                <template v-if="row.bound_profile">
                  <option value="update">同步更新本机「{{ row.bound_profile.name }}」</option>
                  <option value="keep">保持本机「{{ row.bound_profile.name }}」不变</option>
                  <option value="unbind">解除当前关联</option>
                </template>
                <template v-else>
                  <option
                    v-for="p in candidatesFor(row)"
                    :key="p.id"
                    :value="`bind:${p.id}`"
                  >
                    关联到本机「{{ p.name }}」{{ p.reviewer ? ` · ${p.reviewer}` : '' }}
                  </option>
                  <option value="create">新建本机报账人「{{ row.user?.name || '' }}」</option>
                  <option value="skip">暂不同步</option>
                </template>
              </select>
            </td>
            <td>
              <span :class="['hub-inline-note', { 'hub-conflict-hint': row.action === 'conflict' }]">
                {{ describeRow(row) }}
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
