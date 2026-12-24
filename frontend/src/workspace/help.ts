import { reactive } from 'vue';
import { Api } from '../api';
import { profileState, updateState } from './state';
import { $, toast, DOCS_SITE_URL, MOD_KEY, USAGE_GUIDE_SEEN_KEY, baseName } from './common';
import { refreshOcrStatus, setUpdateNotice } from './startup';
import { modal, openOnce, mkBtn, morphModalHeight } from './modal';
import { UPDATE_COMPONENTS } from './settings';
import UpdateDialog, { type UpdateDialogState } from '../settings/UpdateDialog.vue';
import UsageGuideDialog from '../settings/UsageGuideDialog.vue';
import ShortcutHelpDialog from '../settings/ShortcutHelpDialog.vue';
import type { AppInfo, ModalApi, ShortcutHelpRow, UpdateStatus, UsageGuideStep } from '../settings/types';

export const USAGE_GUIDE_STEPS: UsageGuideStep[] = [
  { title: '1 · 导入发票', description: '拖入或粘贴发票 PDF/XML；多张用“导入发票”。' },
  { title: '2 · 补齐材料', description: '在卡片或详情补齐方案要求的材料；右键可打开已有文件。' },
  { title: '3 · 核对条目', description: '从“待补充”或“识别提醒”进入详情，确认实付、明细和备注。' },
  { title: '4 · 组织批次', description: '选中条目后移动到批次；点击批次右侧“⋯”可编辑批次、填写批次备注、归档，已归档批次可从“已归档”查看并恢复。' },
  { title: '5 · 导出打印', description: '选中条目后导出绑定包、汇总或打印材料。' },
  { title: '6 · 后续查找', description: '用抬头、报账人、状态、日期、金额或关键词筛选。' },
];

export function openUpdateDialog() {
  return openOnce('update', openUpdateDialogImpl, '软件更新', { wide: true });
}

export async function openUpdateDialogImpl(pending: ModalApi): Promise<void> {
  let appInfo: AppInfo = { name: 'Tidoc', repository: 'https://github.com/totok22/tidoc', version: '', releases: 'https://github.com/totok22/tidoc/releases/latest' };
  try {
    appInfo = await Api.appInfo();
  } catch (e) {}
  if (!pending.mask.isConnected) return;

  const state = reactive<UpdateDialogState>({
    mode: 'loading',
    status: null,
    shownStatus: null,
    errorMessage: '',
    operationMessage: '',
    operationError: '',
    busyLabel: '',
    busy: false,
    renderSeq: 0,
  });

  let m: ReturnType<typeof modal>;

  const setBusy = (label: string) => {
    state.busy = true;
    state.busyLabel = label;
    state.operationError = '';
    state.operationMessage = '';
  };

  const openReleases = () => {
    Api.openExternalUrl(appInfo.releases || 'https://github.com/totok22/tidoc/releases/latest').catch((e) =>
      toast((e as Error).message, 'err'),
    );
  };

  const installDoneHint = (status: UpdateStatus | null) => {
    if (status?.platform === 'linux-appimage') {
      return '已打开下载目录。退出 Tidoc 后，用下载的 AppImage 替换旧文件，再双击启动。';
    }
    if (status?.platform === 'linux') {
      return '请用系统软件安装器安装下载的 .deb 文件，再退出并重新打开 Tidoc。';
    }
    return status?.platform === 'macos'
      ? 'DMG 已打开。请将 tidoc 拖到“应用程序”，再退出并重新打开。'
      : '安装器已打开。完成安装后请退出并重新打开 tidoc。';
  };

  // 上次检查的结果先显示出来，联网检查在后台进行；检查失败时保留这份结果并说明原因。
  const show = async (status: UpdateStatus, message = '', checking = false) => {
    state.shownStatus = status;
    await morphModalHeight(m, () => {
      state.mode = 'status';
      state.status = status;
      state.renderSeq += 1;
      state.busy = checking;
      state.busyLabel = checking ? '正在检查可用版本…' : '';
      state.operationError = '';
      state.operationMessage = message;
    });
  };

  const readChannel = async () => {
    try {
      const { channel } = await Api.updateChannel();
      updateState.betaChannel = channel === 'beta';
    } catch {
      updateState.betaChannel = null;
    }
  };

  const render = async (message = '') => {
    const status = (await Api.checkUpdates()) as UpdateStatus;
    if (!m.mask.isConnected) return;
    setUpdateNotice(status);
    try {
      updateState.coreUpdateRuntime = await Api.coreUpdateStatus();
    } catch (e) {}
    await show(status, message);
  };

  const renderError = async (message: string) => {
    if (state.shownStatus) {
      await show(state.shownStatus);
      if (!m.mask.isConnected) return;
      state.operationMessage = '';
      state.operationError = `暂时无法检查更新：${message}。下面是上次检查的结果。`;
      return;
    }
    await morphModalHeight(m, () => {
      state.mode = 'error';
      state.errorMessage = message;
      state.busy = false;
      state.busyLabel = '';
    });
  };

  const onRefresh = async () => {
    setBusy('正在重新检查版本…');
    if (updateState.betaChannel === null) await readChannel();
    try {
      await render();
    } catch (e) {
      await renderError((e as Error).message);
    }
  };

  const onDownloadCore = async () => {
    setBusy('正在下载并校验更新包，完成后会自动打开…');
    let ok = false;
    try {
      const r = await Api.downloadCoreUpdate();
      toast('已下载并校验 ' + baseName(r.file_path), 'ok');
      await render(installDoneHint(state.shownStatus));
      ok = true;
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      if (!ok) await render().catch((e) => renderError((e as Error).message));
    }
  };

  const onOpenCore = async () => {
    setBusy('正在打开已下载的更新包…');
    let ok = false;
    try {
      await Api.openDownloadedCoreUpdate();
      toast(state.shownStatus?.platform === 'linux-appimage' ? '已打开下载目录' : '更新包已打开', 'ok');
      await render(installDoneHint(state.shownStatus));
      ok = true;
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      if (!ok) await render().catch((e) => renderError((e as Error).message));
    }
  };

  const onInstallComponent = async (component: string) => {
    const comp = UPDATE_COMPONENTS[component];
    if (!comp) return;
    setBusy(comp.busy);
    let ok = false;
    try {
      const r = await comp.install();
      if (component === 'ocr') await refreshOcrStatus();
      toast(`${comp.name}已安装：v${r.version}`, 'ok');
      await render(`${comp.name}已安装：v${r.version}`);
      ok = true;
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      if (!ok) await render().catch((e) => renderError((e as Error).message));
    }
  };

  const bodyProps = {
    state,
    appInfo,
    components: UPDATE_COMPONENTS,
    onRefresh,
    onRetry: onRefresh,
    onChannelSaved: () => {
      // 切换通道后不再展示或安装上次检查的版本，即使新检查失败。
      state.shownStatus = null;
      state.status = null;
      state.mode = 'loading';
      if (m.mask.isConnected) void onRefresh();
    },
    onOpenReleases: openReleases,
    onDownloadCore,
    onOpenCore,
    onInstallComponent,
  };

  m = modal({
    replace: pending.mask,
    title: '软件更新',
    key: 'update',
    bodyComponent: UpdateDialog,
    bodyProps,
    wide: true,
    footer: [mkBtn('关闭', 'ghost', () => m.close())],
  });
  pending.close();

  try {
    await readChannel();
    const cached = (await Api.cachedUpdateStatus()) as UpdateStatus;
    if (m.mask.isConnected && cached.checked_at && cached.updates?.length) {
      try {
        updateState.coreUpdateRuntime = await Api.coreUpdateStatus();
      } catch (e) {}
      await show(cached, '', true);
    }
  } catch (e) {
    /* 没有可用的上次结果时直接等待检查 */
  }
  try {
    await render();
  } catch (e) {
    if (m.mask.isConnected) await renderError((e as Error).message);
  }
}

export async function maybeShowFirstUseGuide(): Promise<void> {
  if (!profileState.profiles.length || localStorage.getItem(USAGE_GUIDE_SEEN_KEY) || $('#modalRoot')?.lastChild) return;
  try {
    if (await Api.appPreference(USAGE_GUIDE_SEEN_KEY, '')) {
      localStorage.setItem(USAGE_GUIDE_SEEN_KEY, '1');
      return;
    }
  } catch (e) {}
  setTimeout(() => {
    if (!$('#modalRoot')?.lastChild && !localStorage.getItem(USAGE_GUIDE_SEEN_KEY)) openUsageGuide(true);
  }, 450);
}

export function openUsageGuide(firstRun = false) {
  let m: ReturnType<typeof modal>;
  const markSeen = () => {
    if (firstRun && !localStorage.getItem(USAGE_GUIDE_SEEN_KEY)) {
      localStorage.setItem(USAGE_GUIDE_SEEN_KEY, '1');
      Api.setAppPreference(USAGE_GUIDE_SEEN_KEY, '1').catch(() => {});
    }
  };
  m = modal({
    title: firstRun ? '开始使用' : '使用提示',
    transient: true,
    bodyComponent: UsageGuideDialog,
    bodyProps: { steps: USAGE_GUIDE_STEPS },
    footer: [mkBtn('知道了', 'primary', () => m.close())],
    onClose: markSeen,
  });
  return m;
}

// 快捷键速查：主界面按 ?，或设置底部「快捷键」打开。只列常用的几项，完整说明在文档站。
export function openShortcutHelp() {
  const rows: ShortcutHelpRow[] = [
    ['/', '搜索；输入后按 ↓ 跳到结果'],
    ['N', '新建条目'],
    ['↑ ↓ / Tab', '在卡片之间移动'],
    ['空格', '选中当前卡片；加 Shift 连续选择'],
    ['Shift + 点击', '连续选择卡片'],
    [`${MOD_KEY}A`, '选择当前列表'],
    ['Enter', '打开当前卡片的详情'],
    ['← → / 鼠标侧键', '在详情弹窗切换上一条 / 下一条'],
    ['T', '给已选条目添加或移除标签'],
    ['右键 / Shift + F10', '打开条目菜单'],
    ['Esc', '关闭弹窗或菜单；取消选择'],
    [`${MOD_KEY}V`, '粘贴发票或材料；拖入文件也可以'],
    [`${MOD_KEY}Enter`, '在备注框里保存'],
  ];
  let m: ReturnType<typeof modal>;
  const docsBtn = mkBtn('完整说明', 'ghost', () =>
    Api.openExternalUrl(`${DOCS_SITE_URL}/guide/keyboard.html`).catch((e) =>
      toast((e as Error).message, 'err'),
    ),
  );
  docsBtn.title = '在浏览器打开文档站的键盘快捷键说明';
  m = modal({
    title: '快捷键',
    key: 'shortcut-help',
    compact: true,
    transient: true,
    bodyComponent: ShortcutHelpDialog,
    bodyProps: { rows },
    footer: [docsBtn, mkBtn('知道了', 'primary', () => m.close())],
  });
  return m;
}
