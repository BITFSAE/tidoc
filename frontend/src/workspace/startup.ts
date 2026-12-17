import type { Batch, BatchListResponse } from '../api';
import type { SelectRecord } from '../primitives';
import { importBindleFlow, openBindleBatch } from '../bindle-ui';
import { AdapterUI } from '../adapter-ui';
import { Api } from '../api';
import { HubUI } from '../hub-ui';
import { preferenceState, profileState, updateState } from './state';
import { $, el, toast, PendingLaunchFiles } from './common';
import { refreshEntries } from './filters';
import { loadBatches, validateRestoredBatchFilter } from './batches';
import { bindEvents } from './events';
import { maybeShowFirstUseGuide } from './help';
import { updateOcrSuggestBar } from './ocr';
import {
  filterOptionsState,
  currentScopeFilters,
  applyTagOptions,
  refreshTagOptions,
  applyTitleOptions,
  refreshTitleOptions,
  knownTitleValues,
  titleChoiceOptions,
  setProfileChipHidden,
  applyProfileOptions,
  renderProfileSelects,
  syncStaticAdvancedOptions,
  syncViewFilterControls,
  type ScopeFilterOptions,
  type TitleOptionItem,
  type ProfileOptionItem,
  type FilterOptionsState,
} from './startup/filterOptions';
import {
  loadProfiles,
  reconcileGroupingForProfiles,
  openQuickProfileCreate,
} from './startup/profiles';
import {
  loadWorkflowPreferences,
  pendingViewWrites,
  persistViewPreference,
  flushViewPreferences,
  readViewPreference,
  applySortPreference,
  loadViewPreferences,
  applyPreferences,
} from './startup/preferences';
import {
  RELEASE_NOTES_SHOWN,
  changelogUrl,
  openReleaseHighlights,
  setUpdateNotice,
  coreUpdatePollTimer,
  coreUpdateStage,
  coreUpdateDownloadDetail,
  coreUpdateProgressView,
  renderCoreUpdateAction,
  refreshCoreUpdateRuntime,
  startCoreUpdatePolling,
  handleTopbarUpdateAction,
  type StartupUpdateState,
  type AutoUpdateStatus,
  type UpdateRuntime,
  type CoreUpdateProgressView,
} from './startup/update';

export {
  filterOptionsState,
  currentScopeFilters,
  applyTagOptions,
  refreshTagOptions,
  applyTitleOptions,
  refreshTitleOptions,
  knownTitleValues,
  titleChoiceOptions,
  setProfileChipHidden,
  applyProfileOptions,
  renderProfileSelects,
  syncStaticAdvancedOptions,
  syncViewFilterControls,
  loadProfiles,
  reconcileGroupingForProfiles,
  openQuickProfileCreate,
  loadWorkflowPreferences,
  pendingViewWrites,
  persistViewPreference,
  flushViewPreferences,
  readViewPreference,
  applySortPreference,
  loadViewPreferences,
  applyPreferences,
  RELEASE_NOTES_SHOWN,
  changelogUrl,
  openReleaseHighlights,
  setUpdateNotice,
  coreUpdatePollTimer,
  coreUpdateStage,
  coreUpdateDownloadDetail,
  coreUpdateProgressView,
  renderCoreUpdateAction,
  refreshCoreUpdateRuntime,
  startCoreUpdatePolling,
  handleTopbarUpdateAction,
};

export type {
  ScopeFilterOptions,
  TitleOptionItem,
  ProfileOptionItem,
  FilterOptionsState,
  StartupUpdateState,
  AutoUpdateStatus,
  UpdateRuntime,
  CoreUpdateProgressView,
};

// ------------------------------------------------------------------ 初始化
let launchFileCheckRunning = false;
let launchFileCheckAgain = false;
let preloadedBatchListing: BatchListResponse | Batch[] | null = null;

interface LaunchFileResult {
  path?: string;
}

export function consumeBatchListing(): BatchListResponse | Batch[] | null {
  const listing = preloadedBatchListing;
  preloadedBatchListing = null;
  return listing;
}

// 浮动滚动条（macOS 默认的「根据鼠标或触控板」）不占布局位置；接了鼠标或设为「始终」时、以及 Windows 上是占位的经典滚动条。
// 启动时探测一次。报账人统计条和批次栏放不下、需要横向滚动时标上 .is-scrollable：浮动滚动条下在下方给滚动条留位置；
// 经典滚动条下把统计条滚动条的实际高度写进 --hscroll-h，用负外边距抵掉，免得滚动条把文字顶高、和「选择条目」对不齐。
export function detectOverlayScrollbars(): void {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;top:-200px;width:100px;height:100px;overflow:scroll;scrollbar-width:thin;visibility:hidden';
  document.body.appendChild(probe);
  document.documentElement.dataset.scrollbars = probe.offsetHeight === probe.clientHeight ? 'overlay' : 'classic';
  probe.remove();
  if (typeof ResizeObserver !== 'function') return;
  // 下一帧再改样式：在回调里直接改尺寸会触发 ResizeObserver 循环提示，被全局错误处理当成 JS 错误。
  // 观察 border-box：经典滚动条出现时只增高边框盒，内容盒尺寸不变。
  const observer = new ResizeObserver(() => requestAnimationFrame(syncHorizontalScrollers));
  const stats = $('#stats');
  const folders = $('#batchFolders');
  if (stats) observer.observe(stats, { box: 'border-box' });
  if (folders) observer.observe(folders);
}

export function syncHorizontalScrollers(): void {
  const stats = $('#stats');
  [stats, $('#batchFolders')?.querySelector('.batch-folder-track')].forEach((node) => {
    if (!node) return;
    const scrollable = node.scrollWidth > node.clientWidth;
    if (node.classList.contains('is-scrollable') !== scrollable) node.classList.toggle('is-scrollable', scrollable);
  });
  if (stats && document.documentElement.dataset.scrollbars === 'classic') {
    const bar = stats.classList.contains('is-scrollable') ? stats.offsetHeight - stats.clientHeight : 0;
    stats.style.setProperty('--hscroll-h', `${bar}px`);
  }
}

export async function init(): Promise<void> {
  detectOverlayScrollbars();
  setupFastTooltips();
  applyPreferences();
  bindEvents();
  enhanceNativeSelects();
  let startupUpdate: StartupUpdateState | null = null;
  try { startupUpdate = await Api.startupUpdateState(); } catch (e) {}
  refreshOcrStatus();
  HubUI.refreshState();
  await AdapterUI.setup();
  await AdapterUI.initializeViewPreference();
  await loadWorkflowPreferences();
  await loadViewPreferences();
  await loadProfiles();
  // 先取批次列表，校验上次查看的批次是否还在，再按恢复后的筛选拉条目。
  preloadedBatchListing = await loadBatches();
  if (preloadedBatchListing) validateRestoredBatchFilter();
  await refreshEntries();
  await refreshTagOptions();
  await handleSecondaryLaunch();
  try { await Api.markFrontendReady(); } catch (e) {}
  if (startupUpdate?.upgraded) {
    showCompletedUpdateWhenFree(startupUpdate);
  } else {
    await maybeShowFirstUseGuide();
  }
  setTimeout(() => { maybeAutoCheckUpdates(); }, 250);
}

export async function handleSecondaryLaunch(): Promise<void> {
  if (launchFileCheckRunning) {
    launchFileCheckAgain = true;
    return;
  }
  launchFileCheckRunning = true;
  try {
    let launch = await Api.takeLaunchFile() as LaunchFileResult | null;
    while (launch?.path) {
      if (!PendingLaunchFiles.includes(launch.path)) PendingLaunchFiles.push(launch.path);
      launch = await Api.takeLaunchFile() as LaunchFileResult | null;
    }
    if (!PendingLaunchFiles.length) return;
    const activeBatch = window.ActiveBindleBatch;
    if (activeBatch && $('#modalRoot')?.lastChild === activeBatch.mask) {
      if (activeBatch.isBusy()) {
        toast(`已收到 ${PendingLaunchFiles.length} 个绑定包，请等待当前导入结束后再处理`, 'ok');
        return;
      }
      activeBatch.addPaths(PendingLaunchFiles.splice(0));
      return;
    }
    if ($('#modalRoot')?.lastChild) {
      toast(PendingLaunchFiles.length > 1
        ? `已收到 ${PendingLaunchFiles.length} 个绑定包，关闭当前弹窗后将打开批量导入`
        : '已收到绑定包，关闭当前弹窗后将打开导入预览', 'ok');
      return;
    }
    if (PendingLaunchFiles.length > 1) {
      if (!profileState.currentProfileId) {
        PendingLaunchFiles.splice(0);
        toast('请先创建报账人，再导入绑定包', 'err');
        return;
      }
      openBindleBatch(PendingLaunchFiles.splice(0));
      return;
    }
    const path = PendingLaunchFiles.shift() as string;
    await importBindleFlow(path);
  } catch (e) {
    toast((e as Error).message, 'err');
  } finally {
    launchFileCheckRunning = false;
    if (launchFileCheckAgain) {
      launchFileCheckAgain = false;
      setTimeout(() => handleSecondaryLaunch(), 0);
    }
  }
}

// 单实例监听线程在第二次启动时调用；路径先入后端队列，界面空闲后再打开预览。
window.handleSecondaryLaunch = handleSecondaryLaunch;

export function refreshOcrStatus(): Promise<void> {
  return Api.ocrComponentStatus()
    .then((status) => { updateState.ocrStatus = status; applyOcrUiVisibility(); updateOcrSuggestBar(); })
    .catch(() => { updateState.ocrStatus = null; applyOcrUiVisibility(); updateOcrSuggestBar(); });
}

export function invoiceCloudOcrVisible(): boolean {
  return !!updateState.ocrStatus?.available && AdapterUI.settings()['assist.cloud_ocr_visible'] !== false;
}

// 「云识别」同时承载发票 OCR 和付款截图 AI；两者都不可用时不显示入口。
export function cloudRecognitionVisible(): boolean {
  return invoiceCloudOcrVisible() || preferenceState.paymentAiAvailable;
}

// 批量查验依赖 AI 识别验证码：总开关打开、当前系统支持自动保存、已保存 Key 才显示入口。
export function verificationAutoVisible(): boolean {
  return preferenceState.verificationAutoCaptcha && preferenceState.verificationAutoSupported && preferenceState.paymentAiAvailable;
}

export function applyOcrUiVisibility(): void {
  const invoiceEnabled = invoiceCloudOcrVisible();
  const cloudEnabled = cloudRecognitionVisible();
  document.querySelectorAll<HTMLElement>('[data-ocr-ui]').forEach((node) => {
    node.classList.toggle('hidden', !(node.dataset.view ? invoiceEnabled : cloudEnabled));
  });
  const autoVisible = verificationAutoVisible();
  document.querySelectorAll<HTMLElement>('[data-verification-auto-ui]').forEach((node) => {
    node.classList.toggle('hidden', !autoVisible);
  });
}

export function ocrReady(): boolean {
  return !!(updateState.ocrStatus?.available && updateState.ocrStatus?.credentials_configured);
}

// 原生 select 的弹出列表由系统绘制、样式不可控，这里换成应用自绘的下拉
// （组件见 select.ts）。行内 chip、表单行、弹窗和网格单元格里的下拉都会接管，
// display:none 藏起来的保持原生。
export function enhanceNativeSelects(root?: ParentNode): SelectRecord[] {
  return window.TidocSelect?.enhanceSelects(root) || [];
}

export function setupFastTooltips(): void {
  const tooltip = el('div', 'fast-tooltip');
  tooltip.setAttribute('role', 'tooltip');
  document.body.appendChild(tooltip);

  let active: HTMLElement | null = null;
  let pendingTarget: HTMLElement | null = null;
  let showTimer: ReturnType<typeof setTimeout> | null = null;
  let hoverBlockedUntil = 0;

  const prepare = (root: Node): void => {
    const nodes: HTMLElement[] = [];
    if (root.nodeType === Node.ELEMENT_NODE && (root as Element).hasAttribute('title')) nodes.push(root as HTMLElement);
    if ('querySelectorAll' in root && typeof (root as ParentNode).querySelectorAll === 'function') {
      nodes.push(...(root as ParentNode).querySelectorAll<HTMLElement>('[title]'));
    }
    nodes.forEach((node) => {
      const value = node.getAttribute('title');
      if (!value) return;
      node.dataset.tooltip = value;
      node.removeAttribute('title');
      if (!node.getAttribute('aria-label') && !(node.textContent || '').trim()) node.setAttribute('aria-label', value);
    });
  };
  // 下拉列表或右键菜单展开时，只显示菜单内的提示；触发器和周围控件的提示会叠在菜单上。
  const coveredByMenu = (target: Element): boolean => !!document.querySelector('.select-menu:not([hidden]), .entry-context-menu')
    && !target.closest('.select-menu, .entry-context-menu');
  const cancelPending = (): void => {
    if (showTimer !== null) clearTimeout(showTimer);
    showTimer = null;
    pendingTarget = null;
  };
  const hide = (): void => {
    cancelPending();
    if (!active) return;
    active = null;
    tooltip.removeAttribute('data-instant');
    tooltip.classList.remove('visible');
  };
  prepare(document.body);
  new MutationObserver((records) => {
    records.forEach((record) => {
      if (record.type === 'attributes') prepare(record.target);
      else record.addedNodes.forEach(prepare);
    });
    if (active && (!active.isConnected || coveredByMenu(active))) hide();
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['title'] });

  const show = (target: HTMLElement | null | undefined, { instant = false }: { instant?: boolean } = {}): void => {
    cancelPending();
    if (target && target === active) return;
    if (target && coveredByMenu(target)) {
      hide();
      return;
    }
    const overflowText = target?.dataset.tooltipOverflow;
    if (overflowText && target.scrollWidth <= target.clientWidth && target.scrollHeight <= target.clientHeight) {
      hide();
      return;
    }
    const text = target?.dataset.tooltip || overflowText;
    if (!text) {
      hide();
      return;
    }
    active = target;
    tooltip.textContent = text;
    if (instant) tooltip.setAttribute('data-instant', '');
    else tooltip.removeAttribute('data-instant');
    tooltip.classList.add('visible');
    const menu = target.closest('.select-menu');
    if (menu) {
      const rect = target.getBoundingClientRect();
      const tip = tooltip.getBoundingClientRect();
      // 下拉列表里的提示放在列表右侧（放不下就放左侧），垂直对齐到选项，不盖住相邻选项。
      const box = menu.getBoundingClientRect();
      let left = Math.max(8, Math.min(rect.left + rect.width / 2 - tip.width / 2, window.innerWidth - tip.width - 8));
      const right = box.right + 8;
      let side = 'right';
      if (right + tip.width <= window.innerWidth - 8) left = right;
      else if (box.left - tip.width - 8 >= 8) { left = box.left - tip.width - 8; side = 'left'; }
      const top = Math.max(8, Math.min(rect.top + rect.height / 2 - tip.height / 2, window.innerHeight - tip.height - 8));
      tooltip.style.left = `${Math.round(left)}px`;
      tooltip.style.top = `${Math.round(top)}px`;
      tooltip.style.setProperty('--transform-origin', side === 'right' ? '0% 50%' : '100% 50%');
    } else if (window.TidocUI?.positionFloating) {
      window.TidocUI.positionFloating(tooltip, target, { placement: 'bottom', offset: 7, padding: 8 });
    } else {
      const rect = target.getBoundingClientRect();
      const tip = tooltip.getBoundingClientRect();
      const left = Math.max(8, Math.min(rect.left + rect.width / 2 - tip.width / 2, window.innerWidth - tip.width - 8));
      const below = rect.bottom + 7;
      const top = below + tip.height <= window.innerHeight - 8 ? below : Math.max(8, rect.top - tip.height - 7);
      tooltip.style.left = `${Math.round(left)}px`;
      tooltip.style.top = `${Math.round(top)}px`;
    }
  };
  const tooltipTarget = (node: EventTarget | null): HTMLElement | null => (
    (node as Element | null)?.closest?.('[data-tooltip], [data-tooltip-overflow]') as HTMLElement | null
  );
  const hover = (target: HTMLElement | null | undefined): void => {
    if (!target || performance.now() < hoverBlockedUntil) { hide(); return; }
    if (target === active || target === pendingTarget) return;
    // 整张卡片的抬头提示只在明确停留后出现，扫读列表时不跟着鼠标逐张弹出；
    // 按钮、徽标等小目标之间切换即时响应，跳过延迟与入场动画。
    const isCard = target.classList.contains('entry-card');
    if (active && !isCard) { show(target, { instant: true }); return; }
    if (active) hide();
    cancelPending();
    pendingTarget = target;
    // 停留后再读取尺寸；快速扫过卡片或滚动时不测量提示。
    showTimer = setTimeout(() => {
      showTimer = null;
      pendingTarget = null;
      if (target.isConnected && performance.now() >= hoverBlockedUntil) show(target);
    }, isCard ? 600 : 160);
  };
  document.addEventListener('pointerover', (ev) => {
    if (ev.pointerType === 'touch') return;
    hover(tooltipTarget(ev.target));
  });
  document.addEventListener('pointerout', (ev) => {
    const next = tooltipTarget(ev.relatedTarget);
    if (next !== active || pendingTarget) hover(next);
  });
  document.addEventListener('focusin', (ev) => {
    const target = tooltipTarget(ev.target);
    // 鼠标点击卡片后不重新弹出刚收起的提示；键盘聚焦仍显示抬头。
    if (target?.classList.contains('entry-card') && !(ev.target as Element).matches(':focus-visible')) hide();
    else show(target);
  });
  document.addEventListener('focusout', hide);
  // 按下鼠标或按键即收起提示（点开下拉、点按钮后提示不该继续挂在原地）。
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('keydown', hide, true);
  document.addEventListener('scroll', () => {
    hoverBlockedUntil = performance.now() + 160;
    hide();
  }, { capture: true, passive: true });
  window.addEventListener('blur', hide);
}

export let autoUpdateCheckTimer: ReturnType<typeof setTimeout> | null = null;

export function scheduleAutoUpdateCheck(status: AutoUpdateStatus | null | undefined): void {
  if (autoUpdateCheckTimer) clearTimeout(autoUpdateCheckTimer);
  autoUpdateCheckTimer = null;
  if (status?.reason === 'disabled') return;
  const now = Math.floor(Date.now() / 1000);
  const next = Number(status?.next_check_at || 0);
  const delay = next
    ? Math.max(60 * 1000, (next - now) * 1000)
    : 60 * 60 * 1000;
  autoUpdateCheckTimer = setTimeout(() => { maybeAutoCheckUpdates(); }, delay);
}

export async function maybeAutoCheckUpdates(showCurrent = false): Promise<void> {
  try {
    const status = await Api.autoCheckUpdates() as AutoUpdateStatus;
    if (status.reason === 'disabled') {
      setUpdateNotice(null);
      scheduleAutoUpdateCheck(status);
      return;
    }
    setUpdateNotice(status);
    scheduleAutoUpdateCheck(status);
    if (status.reason === 'error') {
      if (showCurrent) toast(status.error || '暂时无法检查更新', 'err');
      return;
    }
    const available = (status.updates || []).filter((item) => item.available);
    if ((status.checked || showCurrent) && available.length && showCurrent) {
      toast(available.some((item) => item.component === 'core') ? '发现新版本' : '发现可用组件更新', 'ok');
    } else if (status.checked && showCurrent) {
      toast('已是最新版本', 'ok');
    }
  } catch (e) {
    if (showCurrent) toast((e as Error).message, 'err');
    if (autoUpdateCheckTimer) clearTimeout(autoUpdateCheckTimer);
    autoUpdateCheckTimer = setTimeout(() => { maybeAutoCheckUpdates(); }, 10 * 60 * 1000);
  }
}

export function showCompletedUpdateWhenFree(data: StartupUpdateState): void {
  const show = (): void => {
    if ($('#modalRoot')?.lastChild) {
      setTimeout(show, 600);
      return;
    }
    openReleaseHighlights('completed', data, () => {
      if (data?.scheme_recovery?.should_prompt) {
        setTimeout(() => AdapterUI.maybePromptBitfsaeRecovery(data.scheme_recovery), 0);
      }
    });
  };
  show();
}
