<script setup lang="ts">
import { computed } from 'vue';
import WorkspaceTips from './WorkspaceTips.vue';
import { Api } from '../api';
import { HubUI } from '../hub-ui';
import { updateState } from './state';
import { DOCS_SITE_URL, toast, toggleTheme } from './common';
import { coreUpdateActionView, handleTopbarUpdateAction, settingsUpdateCount } from './startup';
import { openNewEntry } from './create';
import { openBatchImport } from './import';
import { doImport } from './export';
import { openSettings } from './settings';

const repository = 'https://github.com/totok22/tidoc';
const hubConnected = computed(() => (
  typeof HubUI !== 'undefined' && typeof HubUI.isConnected === 'function' && HubUI.isConnected()
));
const updateAction = computed(() => coreUpdateActionView(updateState.coreUpdateRuntime, updateState.updateStatus));
const componentUpdateCount = computed(() => settingsUpdateCount(updateState.updateStatus));
const settingsTitle = computed(() => (
  componentUpdateCount.value ? `设置 · ${componentUpdateCount.value} 项组件更新` : '设置'
));
function openLink(url: string) {
  Api.openExternalUrl(url).catch((error: Error) => toast(error.message, 'err'));
}
</script>

<template>
  <header class="topbar">
    <div class="app-title" id="appTitle" @click="openLink(repository)" @keydown.enter.space.prevent="openLink(repository)" title="打开 GitHub 仓库" role="button" tabindex="0">
      <span class="app-mark">
        <img src="assets/tidoc-logo-128.png" alt="" />
      </span>
      <span class="app-title-text">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="84 21 501 141" fill="none" class="logo" id="appWordmark" role="img">
              <title>TiDoc logo</title>
              <g fill="currentColor" shape-rendering="geometricPrecision">

                <path fill-rule="evenodd" clip-rule="evenodd" d="M0 0 C71.96 0 71.96 0 89.8 9.49 C98.92 14.89 106.88 22.11 112.44 31.19 C113.31 32.78 114.17 34.38 115 36 C115.39 36.7 115.78 37.4 116.18 38.12 C121.35 47.77 121.45 57.26 121.43 68 C121.23 79.12 119.41 87.94 113.98 97.76 C107.82 108.22 100.11 116.26 89.67 122.5 C80.72 127.52 73.75 128.85 63 131 C42.21 131 21.42 131 0 131 C0 87.77 0 44.54 0 0 Z M29 26 L29 105 C50.5 105 55.52 108.15 70.76 100.64 C76.97 96.99 81.38 93.29 85.14 87.13 C88.69 80.53 91.14 73.46 91.31 65.94 C91.05 58.76 89.61 52.25 86.19 45.91 C81.67 38.66 75.75 33.67 68.36 29.52 C60.5 26 60.5 26 29 26 Z" transform="translate(248 25)"/>

                <path fill-rule="evenodd" clip-rule="evenodd" d="M0 0 C1.63 0.01 1.63 0.01 3.3 0.02 C12.78 0.28 20.5 2.1 28.81 6.62 C32.12 8.7 34.96 10.96 37.81 13.62 C38.42 14.12 39.03 14.62 39.66 15.13 C45.61 20.34 48.73 27.49 51.81 34.62 C54.35 43.18 53.66 53.83 52.13 62.52 C49.6 71.37 45.31 78.13 39.06 84.81 C32.39 91.15 24.69 95.42 15.84 97.93 C10.65 98.99 5.4 99.02 0.12 99.06 C-1.32 99.08 -1.32 99.08 -2.79 99.09 C-11.56 98.99 -19.26 97.05 -26.94 92.75 C-35.5 87.81 -40.86 81.9 -46.19 73.62 C-50.46 65.8 -52.29 58.26 -52.56 49.38 C-52.41 40.06 -49.98 32.54 -45.5 24.44 C-40.5 16.64 -34.05 10.44 -25.91 6 C-17.33 1.66 -9.6 -0.1 0 0 Z M5.8125 22.625 C11.7025 24.695 17.0925 27.385 21.3725 32.005 C24.0425 35.605 25.8925 39.215 26.8125 43.625 C27.3625 48.825 27.3425 53.815 25.6925 58.815 C23.3625 64.055 20.2825 68.395 16.0225 72.235 C12.4425 74.695 9.0525 75.705 4.7725 76.135 C-0.7275 76.455 -5.9375 76.505 -11.1075 74.485 C-13.3975 73.025 -15.2575 71.525 -17.1875 69.625 C-17.9475 68.905 -17.9475 68.905 -18.7275 68.175 C-21.5375 65.175 -23.3875 61.825 -24.6875 57.965 C-25.8675 52.475 -25.8075 46.865 -24.7575 41.355 C-23.2775 36.685 -20.5975 33.005 -17.2575 29.455 C-10.5675 23.545 -3.0375 20.935 5.8125 22.625 Z" transform="translate(429.1875 59.375)"/>

                <path d="M0 0 H97 V26 H63 V131 H34 V26 H0 Z" transform="translate(87 25)"/>

                <path d="M0 0 C5.84 1.93 10.59 4.53 15.38 8.38 C16.03 8.9 16.69 9.42 17.37 9.95 C20.42 12.47 23.35 14.93 25.38 18.38 C25.38 19.36 25.38 20.36 25.38 21.38 C22.79 23 20.21 24.63 17.62 26.25 C16.9 26.71 16.17 27.17 15.41 27.64 C14.71 28.09 14 28.53 13.27 28.99 C12.62 29.4 11.97 29.81 11.3 30.23 C9.37 31.38 7.4 32.39 5.38 33.38 C4.9 32.9 4.43 32.43 3.94 31.95 C-0.2 28.05 -3.82 25.32 -9.34 23.82 C-13.25 23.06 -16.69 22.67 -20.62 23.38 C-25.42 25.09 -29.41 27.19 -33.06 30.75 C-33.58 31.62 -34.09 32.48 -34.62 33.38 C-35.49 34.83 -35.49 34.83 -36.38 36.31 C-38.64 42.03 -38.23 48.37 -37.62 54.38 C-36.59 58.48 -35.06 61.73 -32.27 64.93 C-28.81 68.07 -25.05 70 -20.62 71.38 C-16 71.95 -11.68 71.95 -7.16 70.68 C-1.48 68.36 1.38 65.66 6.38 61.38 C12.64 65.33 18.91 69.3 25.38 73.38 C23.14 78.97 20.78 82.34 16.38 86.38 C8.85 91.7 0.86 95.63 -8.37 96.69 C-11.24 96.85 -14.07 96.89 -16.94 96.88 C-18.45 96.87 -18.45 96.87 -19.99 96.86 C-28.1 96.66 -34.52 95.51 -41.62 91.38 C-49.06 86.69 -55.57 80.37 -60.16 72.86 C-65.58 62.53 -66.16 52.91 -65.93 41.46 C-65.67 35.48 -64.51 30.63 -61.62 25.38 C-60.86 23.96 -60.86 23.96 -60.08 22.52 C-55.49 14.72 -50.09 9.28 -42.31 4.69 C-40.76 3.89 -39.2 3.12 -37.62 2.38 C-36.85 1.98 -36.08 1.59 -35.28 1.18 C-24.4 -3.63 -11.33 -2.92 0 0 Z" transform="translate(556.625 61.625)"/>

                <path d="M227 65 V157 H199 V72 L227 65 Z"/>
              </g>

              <circle cx="213" cy="38.6" r="14.25" fill="#1657FC" shape-rendering="geometricPrecision"/>
  </svg>
      </span>
    </div>
    <WorkspaceTips />
    <div class="topbar-actions">
      <button id="hubBtn" @click="HubUI.openWorkspace()" class="btn ghost icon-text" :class="{ hidden: !hubConnected }" title="加入或查看共享批次">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/><path d="M12 12v5m0-5-2 2m2-2 2 2"/></svg>
        <span>共享批次</span>
      </button>
      <button id="actionImport" @click="doImport()" class="btn ghost icon-text" title="导入别人导出的 .tidoc 绑定包">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/></svg>
        <span>导入包</span>
      </button>
      <button id="themeToggle" @click="toggleTheme()" class="btn ghost icon-only theme-toggle" title="切换到深色模式" aria-label="切换到深色模式">
        <svg class="theme-icon theme-icon-moon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>
        <svg class="theme-icon theme-icon-sun" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2m-7.07-17.07 1.41 1.41m11.32 11.32 1.41 1.41M2 12h2M20 12h2m-15.66 5.66-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>
      </button>
      <button id="docsBtn" @click="openLink(DOCS_SITE_URL)" class="btn ghost icon-only" title="打开使用文档（tidoc.bitfsae.com）" aria-label="打开使用文档">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>
      </button>
      <button
        id="updateActionBtn"
        @click="handleTopbarUpdateAction()"
        class="btn ghost update-action"
        :class="{
          hidden: !updateAction.visible,
          downloading: updateAction.state === 'downloading',
          ready: updateAction.state === 'ready',
          failed: updateAction.state === 'failed',
          installing: updateAction.state === 'installing',
        }"
        :title="updateAction.label"
        :aria-label="updateAction.label"
      >
        <svg class="update-action-download" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>
        <svg class="update-action-restart" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>
        <span data-update-percent>{{ updateAction.percentText }}</span>
      </button>
      <button
        id="settingsBtn"
        @click="openSettings()"
        class="btn ghost icon-only"
        :class="{ 'has-update': componentUpdateCount > 0 }"
        :title="settingsTitle"
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>
        <span class="update-notice-dot" aria-hidden="true"></span>
      </button>
      <span class="topbar-divider"></span>
      <button id="batchImportBtn" @click="openBatchImport()" class="btn" title="从文件夹或多文件导入发票 PDF，可自动匹配 XML">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/><path d="M12 10v6m-3-3 3-3 3 3"/></svg>
        <span>导入发票</span>
      </button>
      <button id="newEntryBtn" @click="openNewEntry()" class="btn primary" title="新建报账条目（N）">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
        <span>新建</span>
      </button>
    </div>
  </header>
</template>
