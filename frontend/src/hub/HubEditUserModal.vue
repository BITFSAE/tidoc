<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import { enhanceSelectsIn } from './state';
import type { HubUser } from './types';

const props = defineProps<{
  user: HubUser;
  currentUserId: string;
}>();

const rootRef = ref<HTMLElement | null>(null);
const name = ref(props.user.name || '');
const reviewer = ref(props.user.reviewer || '');
const role = ref<string>(props.user.role || 'member');
const isSelf = computed(() => props.user.id === props.currentUserId);
const isDemotion = computed(() => props.user.role === 'admin' && role.value !== 'admin');

function getValues(): { name: string; reviewer: string; role: string } {
  return {
    name: name.value.trim(),
    reviewer: reviewer.value.trim(),
    role: role.value,
  };
}

onMounted(() => {
  void nextTick(() => enhanceSelectsIn(rootRef.value));
});

defineExpose({ getValues });
</script>

<template>
  <div ref="rootRef" class="hub-edit-user">
    <div class="form-grid compact">
      <div class="form-row">
        <label for="hubEditUserName">姓名</label>
        <input id="hubEditUserName" v-model="name" />
      </div>
      <div class="form-row">
        <label for="hubEditUserReviewer">对应审核人</label>
        <input id="hubEditUserReviewer" v-model="reviewer" placeholder="可选" />
      </div>
    </div>
    <div class="form-row">
      <label for="hubEditUserRole">角色权限</label>
      <div style="display: contents">
        <select id="hubEditUserRole" v-model="role" :disabled="isSelf">
          <option value="member">队员（仅同步本人条目）</option>
          <option value="admin">管理员（可审核、管理成员与报销进度）</option>
        </select>
      </div>
      <p v-if="isSelf" class="hub-inline-note">当前正在使用的管理员账号不能自行降级。</p>
    </div>
    <p id="hubRoleChangeWarn" class="hub-inline-note" :class="{ hidden: !isDemotion }">
      降级为队员后，该账号原有的登录码、访问令牌和旧设备会话会立即失效，请为其重新生成登录码。
    </p>
  </div>
</template>
