<script setup lang="ts">
import { computed } from 'vue';
import type { HubUser } from './types';

const props = defineProps<{
  user: HubUser;
  supportsDelete: boolean;
  dialogState: { errorMessage: string };
}>();

const roleLabel = computed(() => (props.user.role === 'admin' ? '管理员' : '队员'));
const displayError = computed(() => {
  if (props.dialogState.errorMessage) return props.dialogState.errorMessage;
  if (!props.supportsDelete) {
    return '当前团队服务端版本较旧，尚未支持删除成员账号，请先升级服务端或改用「停用」。';
  }
  return '';
});
</script>

<template>
  <div class="hub-delete-user">
    <p>
      确定彻底删除成员账号 <b>{{ user.name }}</b>（{{ roleLabel }}{{ user.disabled ? ' · 已停用' : '' }}）吗？
    </p>
    <p class="hub-delete-user-warn">此操作不可恢复，将清除该账号及未过期的登录码。</p>
    <p class="hub-delete-user-warn">
      仅可删除未产生共享条目、附件、审核记录或共享批次等业务历史的误建账号；有历史记录的账号会被服务端拒绝，可改用「停用」。
    </p>
    <p
      id="hubDeleteUserError"
      class="hub-delete-user-error"
      :class="{ hidden: !displayError }"
      role="alert"
    >
      {{ displayError }}
    </p>
  </div>
</template>
