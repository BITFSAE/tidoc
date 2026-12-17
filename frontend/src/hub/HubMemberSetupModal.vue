<script setup lang="ts">
import { nextTick, onMounted, reactive, ref } from 'vue';
import { enhanceSelectsIn } from './state';
import type { HubMemberCandidate, HubMemberSetupRow } from './types';

const props = defineProps<{
  rows: HubMemberSetupRow[];
}>();

const rootRef = ref<HTMLElement | null>(null);
const choices = reactive<Record<string, string>>(
  Object.fromEntries(props.rows.map((row) => [row.id, row.user_id || ''])),
);

function candidateLabel(u: HubMemberCandidate): string {
  const parts = [
    u.name,
    u.reviewer || '',
  ].filter(Boolean).join(' · ');
  const disabledPart = u.disabled ? '（已停用）' : '';
  const created = (u.created_at || '').replace('T', ' ').replace('Z', '');
  const devicePart = u.device_name ? ` · ${u.device_name}` : '';
  return `${parts}${disabledPart} · ${created} 创建${devicePart}`;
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
    <p>确认后将本机报账人与团队固定账号关联，并将表中共享条目交给本人查看、补材料和接收审核意见。</p>
    <div class="hub-member-table-wrap">
      <table class="hub-member-table">
        <thead>
          <tr>
            <th>本机报账人</th>
            <th>共享账号</th>
            <th>已有共享条目</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.id">
            <td>
              <b>{{ row.name }}</b>
              <small v-if="row.reviewer">{{ row.reviewer }}</small>
              <small v-if="row.conflict_reason" class="hub-conflict-hint">{{ row.conflict_reason }}</small>
            </td>
            <td>
              <select
                v-model="choices[row.id]"
                :data-member-profile="row.id"
                :aria-label="`${row.name}对应的共享账号`"
              >
                <option v-if="!row.user_id" value="">
                  {{ row.binding_conflict ? '关联有冲突，请选择' : '有同名账号，请选择' }}
                </option>
                <option
                  v-for="u in row.candidates || []"
                  :key="u.id"
                  :value="u.id"
                >
                  {{ candidateLabel(u) }}
                </option>
                <option value="new">新建固定账号</option>
                <option v-if="row.bound_user_id" value="unbind">
                  解除当前关联（保留本机报账人与条目）
                </option>
                <option value="skip">暂不分配</option>
              </select>
            </td>
            <td>{{ Number(row.entry_count) }} 条</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p class="hub-inline-note">
      已有个人登录码保持不变；新账号会生成登录码，可导出表格分别交给本人。
    </p>
  </div>
</template>
