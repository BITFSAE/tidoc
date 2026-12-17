<script setup lang="ts">
import ReviewNotices from './workspace/ReviewNotices.vue';
import TopBar from './workspace/TopBar.vue';
import FilterToolbar from './workspace/FilterToolbar.vue';
import SelectionBar from './workspace/SelectionBar.vue';
import { openNewEntry } from './workspace/create';
</script>

<template>
  <div class="main">
    <TopBar />
    <FilterToolbar />
    <main class="content">
      <div class="ocr-suggest hidden" id="ocrSuggestBar"></div>
      <div class="content-head">
        <div class="content-summary">
          <div class="stats" id="stats"></div>
        </div>
        <div class="chip-toggle" id="railwayGroupControl"><span>分组</span><select id="entryGroupSelect" aria-label="列表分组"><option value="none">不分组</option><option value="title">抬头</option><option value="profile">报账人</option><option value="tag">标签</option><option value="passenger" hidden disabled>乘车人</option><option value="corridor" hidden disabled>往返</option></select></div>
        <SelectionBar />
      </div>

      <div class="hub-batch-bar hidden" id="hubBatchBar"></div>

      <ReviewNotices />

      <div id="entryList" class="entry-list" data-density="comfortable" role="listbox" aria-label="报账条目" aria-multiselectable="true"></div>

      <div id="emptyState" class="empty-state" hidden>
        <div class="empty-illus" id="emptyIllus"></div>
        <h2 class="empty-title" id="emptyTitle">还没有报账条目</h2>
        <p class="empty-sub" id="emptySub"></p>
        <button class="btn primary" id="emptyNew" @click="openNewEntry()">新建第一条</button>
      </div>
    </main>
  </div>
</template>
