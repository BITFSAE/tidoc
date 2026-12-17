<script setup lang="ts">
defineProps<{
  assignedCount: number;
}>();
</script>

<template>
  <div>
    <p>账号对应已保存，已交接 {{ assignedCount }} 条共享记录。</p>
    <p class="hub-inline-note">队员使用姓名和个人登录码登录，批次变化时继续使用原码。</p>
  </div>
</template>
