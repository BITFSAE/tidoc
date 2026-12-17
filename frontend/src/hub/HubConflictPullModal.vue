<script setup lang="ts">
defineProps<{
  errorText: string;
}>();
</script>

<template>
  <div>
    <div class="diagnostic-section is-warning hub-push-result">
      <b>共享区版本有更新</b>
      <div>{{ errorText }}</div>
    </div>
  </div>
</template>
