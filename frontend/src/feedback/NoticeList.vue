<script setup lang="ts">
import NoticeItem from './NoticeItem.vue';
import { notices } from './notifications';
</script>

<template>
  <NoticeItem v-for="item in notices" :key="item.id" :item="item" />
</template>
