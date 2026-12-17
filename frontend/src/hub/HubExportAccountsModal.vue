<script setup lang="ts">
defineProps<{
  count: number;
  missingCodes: number;
}>();
</script>

<template>
  <div>
    <p>
      已导出 {{ count }} 个团队账号。表格含个人登录码、人员编号、姓名、角色与状态。管理员换电脑也可查看或导出。
    </p>
    <p v-if="missingCodes" class="hub-inline-note">
      有 {{ missingCodes }} 个账号尚未生成登录码，或旧码尚未补存。具体原因见表格「说明」列。
    </p>
  </div>
</template>
