import { reactive } from 'vue';
import { AdapterUI } from '../adapter-ui';
import { Api } from '../api';
import { HubUI } from '../hub-ui';
import { profileState, filterState, preferenceState, updateState } from './state';
import {
  toast,
  configuredTitleNames,
  MULTI_CLAIMANT_KEY,
  AUTO_UPDATE_KEY,
  SHOW_CREATED_AT_KEY,
} from './common';
import {
  applyOcrUiVisibility,
} from './startup';
import { modal, openOnce, mkBtn } from './modal';
import { openProfileManager } from './profiles';
import { openUpdateDialog, openUsageGuide, openShortcutHelp } from './help';
import { updateOcrSuggestBar } from './ocr';
import SettingsDialog from '../settings/SettingsDialog.vue';
import { mountSettingsModal } from '../settings/mount';
import type {
  BuildSettingsOptions,
  OcrComponentStatus,
  PrintComponentStatus,
  SettingsData,
  SettingsDialogState,
  StorageMaintenanceStatus,
  UpdateComponentConfig,
} from '../settings/types';

export function openSettings() {
  return openOnce('settings', (pending) => buildSettings({ replace: pending }), '设置', { wide: true });
}

export async function buildSettings(options: BuildSettingsOptions = {}): Promise<void> {
  let settingsData: SettingsData;
  let printStatus: PrintComponentStatus;
  let ocrStatus: OcrComponentStatus;
  const themeMode = preferenceState.themeMode;
  try {
    const [data, print, ocr] = await Promise.all([
      Api.settingsData(),
      Api.printComponentStatus(),
      Api.ocrComponentStatus(),
    ]);
    if (!options.replace?.mask.isConnected) return;
    settingsData = data as SettingsData;
    printStatus = print as PrintComponentStatus;
    ocrStatus = ocr as OcrComponentStatus;
  } catch (e) {
    if (options.replace?.mask.isConnected) toast((e as Error).message, 'err');
    return;
  }

  const {
    paths,
    app_info: appInfo,
    verification: verificationPrefs = {},
    payment_ai: paymentAi,
  } = settingsData;
  const preferences = settingsData.preferences || {};
  const multiMode = (preferences[MULTI_CLAIMANT_KEY] || (profileState.multiClaimantMode ? '1' : '0')) === '1';
  const autoUpdateMode = preferences[AUTO_UPDATE_KEY] === '1';
  const showCreatedAtMode = preferences[SHOW_CREATED_AT_KEY] === '1';
  const betaChannel = settingsData.channel === 'beta';

  const titleOptions = filterState.titleOptions.length ? [...filterState.titleOptions] : configuredTitleNames();
  const savedTitle = localStorage.getItem('tidoc.defaultTitle') || '';
  const initialDefaultTitle = titleOptions.includes(savedTitle) ? savedTitle : '';

  const dialogState = reactive<SettingsDialogState>({
    appInfo,
    paths,
    printStatus,
    ocrStatus,
    paymentAi,
    usesPayee: AdapterUI.usesPayee(),
    hubSummary: HubUI.summaryText(),
    hubConnected: HubUI.isConnected(),
    multiMode,
    titleOptions,
    defaultTitle: initialDefaultTitle,
    defaultDensity: localStorage.getItem('tidoc.defaultDensity') || 'comfortable',
    themeMode,
    showCreatedAtMode,
    verificationWatchDir: verificationPrefs.watch_directory || '',
    verificationTrash: !!verificationPrefs.trash_source_after_archive,
    verificationAutoSupported: !!verificationPrefs.auto_captcha_supported,
    verificationAuto: !!verificationPrefs.auto_captcha,
    verificationCaptchaCalls: verificationPrefs.captcha_calls || 0,
    verificationCaptchaCost: verificationPrefs.captcha_cost || 0,
    autoUpdateMode,
    betaChannel,
    schemeName: profileState.scheme?.name || '未选择',
    maintenance: null,
    maintenanceError: false,
  });

  const previous = options.replace || null;
  if (previous && !previous.mask.isConnected) return; // 加载期间用户已经关掉了占位窗口

  let m: ReturnType<typeof modal>;
  const { body, unmount } = mountSettingsModal(SettingsDialog, {
    state: dialogState,
    onCloseAndReopen: () => {
      m.close();
      openSettings();
    },
    onOpenProfiles: () => openProfileManager(false),
    onOpenUpdates: () => openUpdateDialog(),
    onOpenGuide: () => openUsageGuide(false),
    onOpenShortcuts: openShortcutHelp,
  });

  m = modal({
    title: '设置',
    body,
    wide: true,
    key: 'settings',
    replace: previous?.mask,
    footer: [mkBtn('关闭', 'ghost', () => m.close())],
    onClose: unmount,
  });

  (m.mask as HTMLElement & { _onResume?: (closed: HTMLElement) => Promise<void> | void })._onResume = async (closed) => {
    if (closed.dataset.modalKey === 'scheme-page') {
      dialogState.schemeName = profileState.scheme?.name || '未选择';
      dialogState.usesPayee = AdapterUI.usesPayee();
      const nextTitles = filterState.titleOptions.length ? [...filterState.titleOptions] : configuredTitleNames();
      dialogState.titleOptions = nextTitles;
      if (!nextTitles.includes(dialogState.defaultTitle)) {
        dialogState.defaultTitle = '';
      }
    }
    if (closed.dataset.modalKey === 'hub-settings') {
      await HubUI.refreshState();
      dialogState.hubSummary = HubUI.summaryText();
      dialogState.hubConnected = HubUI.isConnected();
    }
    if (closed.dataset.modalKey === 'profiles') {
      dialogState.multiMode = profileState.multiClaimantMode;
    }
    if (closed.dataset.modalKey === 'update') {
      try {
        const [print, ocr] = await Promise.all([
          Api.printComponentStatus(),
          Api.ocrComponentStatus(),
        ]);
        if (!m.mask.isConnected) return;
        updateState.ocrStatus = ocr;
        applyOcrUiVisibility();
        updateOcrSuggestBar();
        dialogState.printStatus = print as PrintComponentStatus;
        dialogState.ocrStatus = ocr as OcrComponentStatus;
      } catch (e) {
        if (m.mask.isConnected) toast((e as Error).message, 'err');
      }
    }
  };

  // 文件统计晚于窗口显示，结果只更新维护按钮，不重建设置表单。
  setTimeout(async () => {
    if (!m.mask.isConnected) return;
    try {
      const result = (await Api.storageMaintenanceStatus()) as StorageMaintenanceStatus;
      if (!m.mask.isConnected) return;
      dialogState.maintenance = result;
    } catch (e) {
      if (m.mask.isConnected) dialogState.maintenanceError = true;
    }
  }, 40);

  // previous 是 openOnce 的加载占位窗口，设置窗口已插在它上面。
  previous?.close();
}

// 更新对话框里的可选组件：安装/修复走同一套流程，只差名称与安装入口
export const UPDATE_COMPONENTS: Record<string, UpdateComponentConfig> = {
  print: {
    name: '打印导出组件',
    description: '负责材料 PDF 拼接、图片排版与编号，以及当前报账方案定义的 Word 文档。',
    busy: '正在下载、校验并安装打印导出组件…',
    install: () => Api.installPrintComponent(),
  },
  ocr: {
    name: 'OCR 识别组件',
    description: '负责调用阿里云发票识别，补齐本地遗漏并提供结果比对；需要在「设置 › 开发者选项」里填写密钥后使用；独立版本。',
    busy: '正在下载、校验并安装 OCR 识别组件…',
    install: () => Api.installOcrComponent(),
  },
};
