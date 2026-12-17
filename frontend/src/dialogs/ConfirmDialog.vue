<script setup lang="ts">
defineProps<{
  message: string;
}>();
</script>

<template>
  <p class="confirm-message">{{ message }}</p>
</template>
