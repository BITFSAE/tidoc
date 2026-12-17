<script setup lang="ts">
defineProps<{
  wide?: boolean;
}>();
</script>

<template>
  <div class="modal-loading" :class="{ wide }" role="status">
    <span class="modal-loading-line"></span>
    <span class="modal-loading-line"></span>
    <span class="modal-loading-line short"></span>
    <span class="sr-only">正在读取，请稍候…</span>
  </div>
</template>
