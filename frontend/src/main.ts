import './styles/index.css';
import './ui-primitives';
import {
  batchState, entryState, profileState, refreshEntries, refreshEntryCard, setEntryGrouping, selectEntryFromCard,
  focusBatch, openBatchMenu, renameBatchFlow, openBatchReimbursementDialog,
  newBatchFlow, addSelectionToBatch, openCheckMenu, closeEntryMenu,
  openUpdateDialog, openBatchImportPreview, detailEntryIds, openEntryDetail, doExport,
} from './app';
import { Api } from './api';
import { AdapterUI } from './adapter-ui';
import { HubUI } from './hub-ui';
import { importBindleFlow, openBindleBatch } from './bindle-ui';

import { createApp } from 'vue';
import App from './App.vue';
import NoticeList from './feedback/NoticeList.vue';

createApp(App).mount('#app');
createApp(NoticeList).mount('#toastRoot');

// Only the local documentation harness drives these actions from outside the bundle.
if (location.protocol === 'http:' && location.hostname === '127.0.0.1') {
  Object.assign(window, {
    batchState, entryState, profileState, Api, HubUI, AdapterUI, importBindleFlow, openBindleBatch,
    refreshEntries, refreshEntryCard, setEntryGrouping, selectEntryFromCard,
    focusBatch, openBatchMenu, renameBatchFlow, openBatchReimbursementDialog,
    newBatchFlow, addSelectionToBatch, openCheckMenu, closeEntryMenu,
    openUpdateDialog, openBatchImportPreview, detailEntryIds, openEntryDetail, doExport,
  });
}
