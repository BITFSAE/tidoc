<script setup lang="ts">
import { computed, ref } from 'vue';
import PaymentAiSettings from '../payment/PaymentAiSettings.vue';
import { PaymentAiUI } from '../payment-ai-ui';
import { AdapterUI } from '../adapter-ui';
import { Api } from '../api';
import { HubUI } from '../hub-ui';
import { State } from '../workspace/state';
import {
  $,
  toast,
  TITLE_SHORT,
  BILIBILI_GUIDE_URL,
  DOC_GUIDE_URL,
  DOCS_SITE_URL,
  MULTI_CLAIMANT_KEY,
  THEME_KEY,
  AUTO_UPDATE_KEY,
  SHOW_CREATED_AT_KEY,
  normalizeThemeMode,
  applyTheme,
  animateThemeChange,
  OCR_CONSOLE_URL,
  fmtBytes,
  I,
  wrapSvg,
} from '../workspace/common';
import {
  refreshOcrStatus,
  applyOcrUiVisibility,
  scheduleAutoUpdateCheck,
  maybeAutoCheckUpdates,
  setUpdateNotice,
} from '../workspace/startup';
import { refreshEntries } from '../workspace/filters';
import { renderEntries } from '../workspace/entries';
import { confirmDialog } from '../workspace/modal';
import type { SettingsDialogState } from './types';

const props = defineProps<{
  state: SettingsDialogState;
  onCloseAndReopen: () => void;
  onOpenProfiles: () => void;
  onOpenUpdates: () => void;
  onOpenGuide: () => void;
  onOpenShortcuts: () => void;
}>();

const THEME_OPTIONS: Array<[string, string]> = [
  ['system', '跟随系统'],
  ['light', '浅色'],
  ['dark', '深色'],
];

const DEV_OPTIONS_STORAGE_KEY = 'tidoc.settings.devOptionsOpen';

function readDevOptionsOpen(): boolean {
  try {
    return localStorage.getItem(DEV_OPTIONS_STORAGE_KEY) === '1';
  } catch (_) {
    return false;
  }
}

const devOptionsOpen = ref(readDevOptionsOpen());


const multiClaimantBusy = ref(false);
const themeBusy = ref(false);
const showCreatedAtBusy = ref(false);
const watchPickBusy = ref(false);
const watchClearBusy = ref(false);
const verificationTrashBusy = ref(false);
const verificationAutoBusy = ref(false);
const autoUpdateBusy = ref(false);
const betaChannelBusy = ref(false);

const cleanupBusy = ref(false);
const cleanupDone = ref(false);
const cleanupBackupsBusy = ref(false);
const backupsCleaned = ref(false);

const ocrKeyId = ref('');
const ocrKeySecret = ref('');
const ocrSaveBusy = ref(false);
const ocrClearBusy = ref(false);

const githubIconHtml = computed(() => wrapSvg(I.github, 14));
const globeIconHtml = computed(() => wrapSvg(I.globe, 14));
const bilibiliIconHtml = computed(() => wrapSvg(I.bilibili, 14));
const docIconHtml = computed(() => wrapSvg(I.doc, 14));

const profileSummaryText = computed(() => {
  const count = State.profiles.length;
  if (!count) return '0 个';
  const def = State.profiles.find((p) => p.is_default);
  return `${count} 个${def ? ` · 默认 ${def.name}` : ''}`;
});

const hasAvailableUpdate = computed(() =>
  (State.updateStatus?.updates || []).some((item: any) => item.available),
);

const openExportsLabel = computed(() => {
  const size = props.state.maintenance?.exports_size;
  return '打开导出目录' + (size ? ` · ${fmtBytes(size)}` : '');
});

const cleanupDisabled = computed(() => {
  if (cleanupDone.value || cleanupBusy.value) return true;
  if (props.state.maintenanceError || !props.state.maintenance) return true;
  return !props.state.maintenance.files;
});

const cleanupLabel = computed(() => {
  if (cleanupDone.value) return '暂无可清理文件';
  if (props.state.maintenanceError) return '临时文件统计失败';
  if (!props.state.maintenance) return '正在统计临时文件…';
  const size = props.state.maintenance.size;
  return '清理临时文件' + (size ? ` · ${fmtBytes(size)}` : '');
});

const cleanupBackupsLabel = computed(() => {
  const m = props.state.maintenance;
  if (!m?.old_backups) return '清理旧备份';
  return `清理旧备份 · ${m.old_backups} 份 · ${fmtBytes(m.old_backups_size)}`;
});

const captchaCostSuffix = computed(() => {
  const calls = props.state.verificationCaptchaCalls;
  if (!calls) return '';
  const cost = props.state.verificationCaptchaCost;
  const costPart = cost > 0 ? `，约 ${PaymentAiUI.money(cost)}` : '';
  return `；已识别 ${calls} 次${costPart}`;
});

const ocrKeyHintText = computed(() => {
  const ocr = props.state.ocrStatus;
  if (ocr?.credentials_configured) {
    return `已保存 ${ocr.access_key_id_masked || ''} · 本机累计调用 ${ocr.total_calls ?? 0} 次`;
  }
  return '未配置 · 建议使用只授权「文字识别 OCR」的 RAM 账号 Key';
});

function onDevOptionsToggle(ev: Event): void {
  const details = ev.currentTarget as HTMLDetailsElement | null;
  if (!details) return;
  devOptionsOpen.value = details.open;
  try {
    localStorage.setItem(DEV_OPTIONS_STORAGE_KEY, details.open ? '1' : '0');
  } catch (_) {
    /* 忽略 */
  }
}

function onChangeDefaultTitle(ev: Event): void {
  const select = ev.target as HTMLSelectElement;
  props.state.defaultTitle = select.value;
  localStorage.setItem('tidoc.defaultTitle', select.value);
  State.activeTitle = select.value;
  const titleSel = $('#filterTitle') as HTMLSelectElement | null;
  if (titleSel) titleSel.value = State.activeTitle;
  State.selected.clear();
  refreshEntries();
  toast('已保存', 'ok');
}

function onChangeDefaultDensity(ev: Event): void {
  const select = ev.target as HTMLSelectElement;
  props.state.defaultDensity = select.value;
  localStorage.setItem('tidoc.defaultDensity', select.value);
  State.density = select.value;
  const entryList = $('#entryList') as HTMLElement | null;
  if (entryList) entryList.dataset.density = State.density;
  toast('已保存', 'ok');
}

async function onChangeThemeMode(ev: Event): Promise<void> {
  const select = ev.target as HTMLSelectElement;
  const nextMode = normalizeThemeMode(select.value);
  if (nextMode === State.themeMode) return;
  const previousMode = State.themeMode;
  themeBusy.value = true;
  await animateThemeChange(nextMode, select, { persist: true });
  try {
    await Api.setAppPreference(THEME_KEY, nextMode);
    props.state.themeMode = nextMode;
    toast('外观主题已保存', 'ok');
  } catch (e) {
    applyTheme(previousMode, { persist: true });
    props.state.themeMode = previousMode;
    select.value = previousMode;
    toast((e as Error).message, 'err');
  } finally {
    themeBusy.value = false;
  }
}

async function onToggleMultiClaimant(ev: Event): Promise<void> {
  const input = ev.target as HTMLInputElement;
  const enabled = input.checked;
  const value = enabled ? '1' : '0';
  multiClaimantBusy.value = true;
  try {
    await Api.setAppPreference(MULTI_CLAIMANT_KEY, value);
    State.multiClaimantMode = enabled;
    props.state.multiMode = enabled;
    localStorage.setItem(MULTI_CLAIMANT_KEY, value);
    toast('已保存', 'ok');
  } catch (e) {
    input.checked = !enabled;
    toast((e as Error).message, 'err');
  } finally {
    multiClaimantBusy.value = false;
  }
}

async function onToggleShowCreatedAt(ev: Event): Promise<void> {
  const input = ev.target as HTMLInputElement;
  const enabled = input.checked;
  showCreatedAtBusy.value = true;
  try {
    await Api.setAppPreference(SHOW_CREATED_AT_KEY, enabled ? '1' : '0');
    State.showCreatedAt = enabled;
    props.state.showCreatedAtMode = enabled;
    renderEntries();
    toast('已保存', 'ok');
  } catch (e) {
    input.checked = !enabled;
    toast((e as Error).message, 'err');
  } finally {
    showCreatedAtBusy.value = false;
  }
}

async function onPickVerificationWatch(): Promise<void> {
  watchPickBusy.value = true;
  try {
    const picked = await Api.pickFolder();
    if (!picked.path) return;
    const result = await Api.setInvoiceVerificationPreferences({
      watch_directory: picked.path,
    });
    State.verificationWatchDirectory = result.watch_directory || '';
    props.state.verificationWatchDir = State.verificationWatchDirectory;
    toast('查验单归档目录已保存', 'ok');
  } catch (e) {
    toast((e as Error).message, 'err');
  } finally {
    watchPickBusy.value = false;
  }
}

async function onClearVerificationWatch(): Promise<void> {
  watchClearBusy.value = true;
  try {
    const result = await Api.setInvoiceVerificationPreferences({
      watch_directory: '',
    });
    State.verificationWatchDirectory = result.watch_directory || '';
    props.state.verificationWatchDir = State.verificationWatchDirectory;
    toast('已恢复默认监测目录', 'ok');
  } catch (e) {
    toast((e as Error).message, 'err');
  } finally {
    watchClearBusy.value = false;
  }
}

async function onToggleVerificationTrash(ev: Event): Promise<void> {
  const input = ev.target as HTMLInputElement;
  const enabled = input.checked;
  verificationTrashBusy.value = true;
  try {
    const result = await Api.setInvoiceVerificationPreferences({
      trash_source_after_archive: enabled,
    });
    State.verificationTrashSource = !!result.trash_source_after_archive;
    props.state.verificationTrash = State.verificationTrashSource;
    toast(
      State.verificationTrashSource
        ? '归档后会把原 PDF 移到废纸篓或回收站'
        : '归档后将保留原 PDF',
      'ok',
    );
  } catch (e) {
    input.checked = !enabled;
    toast((e as Error).message, 'err');
  } finally {
    verificationTrashBusy.value = false;
  }
}

async function onToggleVerificationAuto(ev: Event): Promise<void> {
  const input = ev.target as HTMLInputElement;
  const enabled = input.checked;
  verificationAutoBusy.value = true;
  try {
    const result = await Api.setInvoiceVerificationPreferences({ auto_captcha: enabled });
    State.verificationAutoCaptcha = !!result.auto_captcha;
    props.state.verificationAuto = State.verificationAutoCaptcha;
    applyOcrUiVisibility();
    toast(
      State.verificationAutoCaptcha
        ? '在线查验时可以用 AI 自动填写验证码'
        : '已关闭，在线查验需要在官网手动填写验证码',
      'ok',
    );
  } catch (e) {
    input.checked = !enabled;
    toast((e as Error).message, 'err');
  } finally {
    verificationAutoBusy.value = false;
  }
}

async function onToggleAutoUpdate(ev: Event): Promise<void> {
  const input = ev.target as HTMLInputElement;
  const enabled = input.checked;
  autoUpdateBusy.value = true;
  try {
    await Api.setAppPreference(AUTO_UPDATE_KEY, enabled ? '1' : '0');
    props.state.autoUpdateMode = enabled;
    if (enabled) {
      toast('已开启自动检查', 'ok');
      maybeAutoCheckUpdates(true);
    } else {
      setUpdateNotice(null);
      scheduleAutoUpdateCheck({ reason: 'disabled' });
      toast('已关闭自动检查', 'ok');
    }
  } catch (e) {
    input.checked = !enabled;
    toast((e as Error).message, 'err');
  } finally {
    autoUpdateBusy.value = false;
  }
}

async function onToggleBetaChannel(ev: Event): Promise<void> {
  const input = ev.target as HTMLInputElement;
  const enabled = input.checked;
  betaChannelBusy.value = true;
  try {
    await Api.setUpdateChannel(enabled ? 'beta' : 'stable');
    props.state.betaChannel = enabled;
    setUpdateNotice(null);
    toast(enabled ? '已开启测试版更新' : '已改为只接收正式版', 'ok');
    // 立即按新通道检查一次（自动检查关闭时只等下次手动检查）。
    if (props.state.autoUpdateMode) maybeAutoCheckUpdates(true);
  } catch (e) {
    input.checked = !enabled;
    toast((e as Error).message, 'err');
  } finally {
    betaChannelBusy.value = false;
  }
}

async function onSaveOcrKey(): Promise<void> {
  const keyId = ocrKeyId.value.trim();
  const secret = ocrKeySecret.value.trim();
  if (!keyId || !secret) {
    toast('更换密钥需完整填写 AccessKey ID 和 Secret', 'err');
    return;
  }
  ocrSaveBusy.value = true;
  try {
    await Api.saveOcrCredentials(keyId, secret);
    const nextOcr = (await Api.ocrComponentStatus()) as typeof props.state.ocrStatus;
    State.ocrStatus = nextOcr;
    props.state.ocrStatus = nextOcr;
    ocrKeyId.value = '';
    ocrKeySecret.value = '';
    refreshOcrStatus();
    toast('阿里云密钥已保存', 'ok');
  } catch (e) {
    toast((e as Error).message, 'err');
  } finally {
    ocrSaveBusy.value = false;
  }
}

async function onClearOcrKey(): Promise<void> {
  const ok = await confirmDialog({
    title: '清除阿里云密钥？',
    message: '清除后云识别不可用，直到重新填写密钥。',
    confirmText: '清除密钥',
    danger: true,
  });
  if (!ok) return;
  ocrClearBusy.value = true;
  try {
    await Api.clearOcrCredentials();
    const nextOcr = (await Api.ocrComponentStatus()) as typeof props.state.ocrStatus;
    State.ocrStatus = nextOcr;
    props.state.ocrStatus = nextOcr;
    refreshOcrStatus();
    toast('已清除阿里云密钥', 'ok');
  } catch (e) {
    toast((e as Error).message, 'err');
  } finally {
    ocrClearBusy.value = false;
  }
}

function openExternal(url: string | undefined): void {
  if (!url) return;
  Api.openExternalUrl(url).catch((e) => toast((e as Error).message, 'err'));
}

function openPath(path: string): void {
  Api.openPath(path).catch((e) => toast((e as Error).message, 'err'));
}

async function onMigrateData(): Promise<void> {
  const ok = await confirmDialog({
    title: '迁移数据到新位置？',
    message: '接下来请选择一个空文件夹。迁移过程中请勿关闭软件。',
    confirmText: '选择文件夹',
  });
  if (!ok) return;
  try {
    const r = await Api.chooseAndMigrateDataRoot();
    if (r && r.changed) {
      toast('数据已迁移到新位置', 'ok');
      props.onCloseAndReopen();
    }
  } catch (e) {
    toast((e as Error).message, 'err');
  }
}

async function onResetData(): Promise<void> {
  const ok = await confirmDialog({
    title: '迁回系统默认位置？',
    message: '数据会从当前位置迁回系统默认位置。迁移过程中请勿关闭软件。',
    confirmText: '开始迁移',
  });
  if (!ok) return;
  try {
    const r = await Api.resetDataRootToDefault();
    if (r && r.changed) {
      toast('已恢复默认位置', 'ok');
      props.onCloseAndReopen();
    }
  } catch (e) {
    toast((e as Error).message, 'err');
  }
}

async function onCleanupCache(): Promise<void> {
  cleanupBusy.value = true;
  try {
    const r = await Api.cleanupAppCache();
    cleanupDone.value = true;
    toast(r.files ? `已释放 ${fmtBytes(r.size)}` : '暂无可清理文件', 'ok');
  } catch (e) {
    toast((e as Error).message, 'err');
  } finally {
    cleanupBusy.value = false;
  }
}

async function onCleanupBackups(): Promise<void> {
  const m = props.state.maintenance;
  const ok = await confirmDialog({
    title: '清理旧备份？',
    message: `升级软件时会先保存一份数据库副本，需要回到升级前的状态时可以用它恢复。\n将删除较早的 ${m?.old_backups ?? 0} 份（共 ${fmtBytes(m?.old_backups_size ?? 0)}），保留最近 2 份。删除后不能恢复。`,
    confirmText: '清理旧备份',
    danger: true,
  });
  if (!ok) return;
  cleanupBackupsBusy.value = true;
  try {
    const r = await Api.cleanupOldBackups();
    backupsCleaned.value = true;
    toast(r.count ? `已清理 ${r.count} 份备份，释放 ${fmtBytes(r.size)}` : '没有需要清理的备份', 'ok');
  } catch (e) {
    cleanupBackupsBusy.value = false;
    toast((e as Error).message, 'err');
  }
}
</script>

<template>
  <div class="settings-shell">
    <div class="settings-block">
      <div class="settings-row" id="setPayeeRow" :hidden="!state.usesPayee">
        <div class="settings-row-copy">
          <b>个人收款信息</b>
          <span>只保存在本机</span>
        </div>
        <button class="btn small" id="setPayees" @click="AdapterUI.payees()">填写</button>
      </div>
      <div class="settings-row">
        <div class="settings-row-copy">
          <b>导出记录</b>
          <span>查看历史导出，或按原数据重新生成</span>
        </div>
        <button class="btn small" id="setExportJobs" @click="AdapterUI.jobs()">查看</button>
      </div>
      <div class="settings-row">
        <div class="settings-row-copy">
          <b>协同共享区</b>
          <span id="setHubSummary">{{ state.hubSummary }}</span>
        </div>
        <button class="btn small" id="setHubManage" @click="HubUI.openSettings()">
          {{ state.hubConnected ? '管理' : '配置' }}
        </button>
      </div>
    </div>

    <!-- 报账人 -->
    <div class="settings-block">
      <div class="settings-row" id="setProfiles">
        <div class="settings-row-copy">
          <b>报账人</b>
          <span id="setProfileSummary">{{ profileSummaryText }}</span>
        </div>
        <button class="btn small" id="setProfilesManage" @click="onOpenProfiles()">管理</button>
      </div>
      <div class="settings-row">
        <div class="settings-row-copy">
          <b>代填模式</b>
          <span>新建/导入时选择报账人</span>
        </div>
        <label class="switch-line">
          <input
            type="checkbox"
            role="switch"
            id="setMultiClaimant"
            :checked="state.multiMode"
            :disabled="multiClaimantBusy"
            @change="onToggleMultiClaimant"
          />
          <span>{{ state.multiMode ? '已开启' : '已关闭' }}</span>
        </label>
      </div>
    </div>

    <!-- 偏好 -->
    <div class="settings-block">
      <div class="settings-block-title">偏好</div>
      <div class="settings-row">
        <div class="settings-row-copy">
          <b>启动默认抬头</b>
          <span>打开软件时默认聚焦哪个抬头分区</span>
        </div>
        <select
          id="setDefaultTitle"
          class="settings-select"
          :value="state.defaultTitle"
          @change="onChangeDefaultTitle"
        >
          <option value="">全部</option>
          <option v-for="title in state.titleOptions" :key="title" :value="title">
            {{ TITLE_SHORT[title] || title }}
          </option>
        </select>
      </div>
      <div class="settings-row">
        <div class="settings-row-copy">
          <b>默认列表密度</b>
          <span>条目列表的默认松紧</span>
        </div>
        <select
          id="setDefaultDensity"
          class="settings-select"
          :value="state.defaultDensity"
          @change="onChangeDefaultDensity"
        >
          <option value="comfortable">标准</option>
          <option value="compact">精简</option>
        </select>
      </div>
      <div class="settings-row">
        <div class="settings-row-copy">
          <b>外观主题</b>
          <span>跟随系统时会随电脑的浅色、深色外观切换</span>
        </div>
        <select
          id="setThemeMode"
          class="settings-select"
          :value="state.themeMode"
          :disabled="themeBusy"
          @change="onChangeThemeMode"
        >
          <option v-for="[value, label] in THEME_OPTIONS" :key="value" :value="value">
            {{ label }}
          </option>
        </select>
      </div>
      <div class="settings-row">
        <div class="settings-row-copy">
          <b>卡片显示创建时间</b>
          <span>精确到分钟</span>
        </div>
        <label class="switch-line">
          <input
            type="checkbox"
            role="switch"
            id="setShowCreatedAt"
            :checked="state.showCreatedAtMode"
            :disabled="showCreatedAtBusy"
            @change="onToggleShowCreatedAt"
          />
          <span>{{ state.showCreatedAtMode ? '已开启' : '已关闭' }}</span>
        </label>
      </div>
    </div>

    <!-- 查验单归档 -->
    <div class="settings-block">
      <div class="settings-block-title">查验单</div>
      <div class="settings-row">
        <div class="settings-row-copy">
          <b>额外归档目录</b>
          <span>用于手动另存的查验单；除下载、桌面和文档外，再监测一个保存位置</span>
          <code
            class="settings-inline-path"
            id="setVerificationWatchPath"
            :data-tooltip-overflow="state.verificationWatchDir"
          >{{ state.verificationWatchDir || '未设置' }}</code>
        </div>
        <div class="settings-row-controls">
          <button
            class="btn small ghost"
            id="setVerificationWatchPick"
            :disabled="watchPickBusy"
            @click="onPickVerificationWatch"
          >选择</button>
          <button
            class="btn small ghost"
            id="setVerificationWatchClear"
            :disabled="watchClearBusy || !state.verificationWatchDir"
            @click="onClearVerificationWatch"
          >清除</button>
        </div>
      </div>
      <div class="settings-row">
        <div class="settings-row-copy">
          <b>归档后清理原 PDF</b>
          <span>手动另存的 PDF 归档后，将外部原文件移到废纸篓或回收站；自动保存不受此项影响</span>
        </div>
        <label class="switch-line">
          <input
            type="checkbox"
            role="switch"
            id="setVerificationTrash"
            :checked="state.verificationTrash"
            :disabled="verificationTrashBusy"
            @change="onToggleVerificationTrash"
          />
          <span>{{ state.verificationTrash ? '已开启' : '已关闭' }}</span>
        </label>
      </div>
    </div>

    <!-- 数据位置 -->
    <div class="settings-block">
      <div class="settings-block-title">数据位置</div>
      <div class="settings-datapath">
        <code :data-tooltip-overflow="state.paths.root">{{ state.paths.root }}</code>
        <span class="settings-datapath-tag">{{ state.paths.is_default ? '系统默认位置' : '自定义位置' }}</span>
      </div>
      <div class="settings-row-actions">
        <button class="btn small ghost" id="setOpenData" @click="openPath(state.paths.root)">打开文件夹</button>
        <button class="btn small ghost" id="setOpenExports" @click="openPath(state.paths.exports)">
          {{ openExportsLabel }}
        </button>
        <button
          class="btn small ghost"
          id="setCleanup"
          :disabled="cleanupDisabled"
          @click="onCleanupCache"
        >{{ cleanupLabel }}</button>
        <button
          v-if="!backupsCleaned"
          class="btn small ghost"
          id="setCleanupBackups"
          :hidden="!state.maintenance?.old_backups"
          :disabled="cleanupBackupsBusy"
          @click="onCleanupBackups"
        >{{ cleanupBackupsLabel }}</button>
      </div>
      <details class="settings-advanced">
        <summary>高级数据维护</summary>
        <div class="settings-row-actions">
          <button class="btn small" id="setMigrate" @click="onMigrateData">迁移到新位置…</button>
          <button v-if="!state.paths.is_default" class="btn small ghost" id="setResetData" @click="onResetData">
            恢复默认位置
          </button>
        </div>
      </details>
    </div>

    <!-- 可选组件与更新 -->
    <div class="settings-block">
      <div class="settings-block-title">组件与更新</div>
      <div class="settings-row is-actionable" id="setComponentsUpdate" @click="onOpenUpdates()">
        <div class="settings-row-copy">
          <b>软件与组件 <span v-if="hasAvailableUpdate" class="settings-warn">有可用更新</span></b>
          <span>
            tidoc v{{ state.appInfo.version }} · 打印导出组件
            <span :class="state.printStatus.available ? 'settings-ok' : 'settings-warn'">
              {{ state.printStatus.available ? '已安装' : '未安装' }}
            </span>
            · OCR 识别组件
            <span :class="state.ocrStatus.available ? 'settings-ok' : 'settings-warn'">
              {{ state.ocrStatus.available ? '已安装' : '未安装' }}
            </span>
          </span>
        </div>
        <button class="btn small ghost">管理</button>
      </div>
      <div class="settings-row">
        <div class="settings-row-copy">
          <b>启动后检查更新</b>
        </div>
        <label class="switch-line">
          <input
            type="checkbox"
            role="switch"
            id="setAutoUpdate"
            :checked="state.autoUpdateMode"
            :disabled="autoUpdateBusy"
            @change="onToggleAutoUpdate"
          />
          <span>{{ state.autoUpdateMode ? '已开启' : '已关闭' }}</span>
        </label>
      </div>
      <div class="settings-row">
        <div class="settings-row-copy">
          <b>接收测试版更新</b>
          <span>提前体验新功能，稳定性较低</span>
        </div>
        <label class="switch-line">
          <input
            type="checkbox"
            role="switch"
            id="setBetaChannel"
            :checked="state.betaChannel"
            :disabled="betaChannelBusy"
            @change="onToggleBetaChannel"
          />
          <span>{{ state.betaChannel ? '已开启' : '已关闭' }}</span>
        </label>
      </div>
    </div>

    <!-- 开发者选项：需要自备服务账号、按量计费或面向方案维护的功能 -->
    <details
      class="settings-block dev-options"
      id="setDevOptions"
      :open="devOptionsOpen"
      @toggle="onDevOptionsToggle"
    >
      <summary class="settings-block-title">
        开发者选项<small>报账方案、付款截图 AI 识别、查验验证码 AI 识别、发票阿里云 OCR</small>
      </summary>
      <section class="dev-subsection" aria-label="报账方案">
        <div class="settings-row">
          <div class="settings-row-copy">
            <b>报账方案</b>
            <span id="setSchemeSummary">当前使用「{{ state.schemeName }}」</span>
          </div>
          <button class="btn small" id="setAdapters" @click="AdapterUI.openSettings()">管理</button>
        </div>
      </section>
      <PaymentAiSettings :initial="state.paymentAi" />
      <section v-if="state.verificationAutoSupported" class="dev-subsection" aria-label="在线查验验证码 AI 识别">
        <div class="dev-subsection-title">在线查验验证码 AI 识别 <small>实验性</small></div>
        <div class="settings-row">
          <div class="settings-row-copy">
            <b>用 AI 自动填写验证码</b>
            <span>
              查验时由 AI 识别并提交验证码，使用上方服务商和 Key；验证码图片会上传到该服务商，按量计费{{ captchaCostSuffix }}
            </span>
          </div>
          <label class="switch-line">
            <input
              type="checkbox"
              role="switch"
              id="setVerificationAuto"
              aria-label="用 AI 自动填写验证码"
              :checked="state.verificationAuto"
              :disabled="verificationAutoBusy"
              @change="onToggleVerificationAuto"
            />
            <span>{{ state.verificationAuto ? '已开启' : '已关闭' }}</span>
          </label>
        </div>
      </section>
      <section class="dev-subsection" aria-label="阿里云 OCR">
        <div class="dev-subsection-title">发票阿里云 OCR</div>
        <div class="settings-row is-actionable" id="setOcrManage" @click="onOpenUpdates()">
          <div class="settings-row-copy">
            <b>
              识别组件
              <span :class="state.ocrStatus.available ? 'settings-ok' : 'settings-warn'">
                {{ state.ocrStatus.available ? '已安装' : '未安装' }}
              </span>
            </b>
            <span>补齐本地遗漏并提供云端结果比对；按量计费</span>
          </div>
          <button class="btn small ghost">管理</button>
        </div>
        <div class="settings-row ocr-key-row">
          <div class="settings-row-copy">
            <b>AccessKey</b>
            <span id="setOcrKeyHint">{{ ocrKeyHintText }}</span>
          </div>
          <div class="ocr-key-controls">
            <input
              id="setOcrKeyId"
              v-model="ocrKeyId"
              placeholder="AccessKey ID"
              autocomplete="off"
            />
            <input
              id="setOcrKeySecret"
              v-model="ocrKeySecret"
              type="password"
              placeholder="AccessKey Secret"
              autocomplete="new-password"
            />
            <button
              class="btn small"
              id="setOcrSaveKey"
              :disabled="ocrSaveBusy"
              @click="onSaveOcrKey"
            >保存</button>
            <button
              class="btn small ghost"
              id="setOcrClearKey"
              :disabled="ocrClearBusy || !state.ocrStatus.credentials_configured"
              @click="onClearOcrKey"
            >清除</button>
          </div>
        </div>
        <div class="settings-note">
          密钥仅存本机，不随导出或绑定包外传；仅在点击「云识别」时调用。
          <button class="link-btn" id="setOcrConsole" @click="openExternal(OCR_CONSOLE_URL)">
            阿里云 OCR 控制台
          </button>
        </div>
      </section>
    </details>

    <!-- 关于 -->
    <div class="settings-block about">
      <img src="assets/tidoc-logo-128.png" alt="" />
      <div class="settings-about-copy">
        <b>{{ state.appInfo.name }}<small>v{{ state.appInfo.version }}</small></b>
        <div class="settings-credit">
          <button class="link-btn" id="setBitfsae" @click="openExternal('https://www.bitfsae.com')">BITFSAE</button>
          <span>出品</span>
        </div>
        <div class="settings-about-actions">
          <button class="link-btn with-icon" id="setRepo" @click="openExternal(state.appInfo.repository)">
            <span style="display: contents" v-html="githubIconHtml" />
            <span>GitHub</span>
          </button>
          <button class="link-btn with-icon" id="setDocsSite" @click="openExternal(DOCS_SITE_URL)">
            <span style="display: contents" v-html="globeIconHtml" />
            <span>文档站</span>
          </button>
          <button class="link-btn with-icon" id="setBilibili" @click="openExternal(BILIBILI_GUIDE_URL)">
            <span style="display: contents" v-html="bilibiliIconHtml" />
            <span>视频说明</span>
          </button>
          <button class="link-btn with-icon" id="setDocGuide" @click="openExternal(DOC_GUIDE_URL)">
            <span style="display: contents" v-html="docIconHtml" />
            <span>说明文档</span>
          </button>
          <button class="link-btn" id="setGuide" @click="onOpenGuide()">使用提示</button>
          <button
            class="link-btn"
            id="setShortcuts"
            title="也可以在主界面按 ? 打开"
            @click="onOpenShortcuts()"
          >快捷键</button>
        </div>
      </div>
    </div>
  </div>
</template>
