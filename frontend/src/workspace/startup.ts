import type { Batch, BatchListResponse, Entry, EntryFilters, Profile } from '../api';
import type { SelectRecord } from '../primitives';
import type { ModalApi, UpdateItem, UpdateStatus } from '../settings/types';
import { importBindleFlow, openBindleBatch } from '../bindle-ui';
import { RailwayUI } from '../railway-ui';
import { AdapterUI } from '../adapter-ui';
import { Api } from '../api';
import { loadQrTipPreference } from '../qr-ticket';
import { HubUI } from '../hub-ui';
import { State } from './state';
import { $, el, esc, toast, TITLE_SHORT, configuredTitleNames, DOCS_SITE_URL, MULTI_CLAIMANT_KEY, DEFAULT_ENTRY_TITLE_KEY, THEME_KEY, VERIFICATION_WATCH_DIR_KEY, isPrerelease, SHOW_CREATED_AT_KEY, VIEW_BATCH_FILTER_KEY, VIEW_GROUP_BY_KEY, VIEW_GROUP_BY_EXPLICIT_KEY, VIEW_SORT_KEY, VIEW_SORT_DIR_KEY, VIEW_GROUP_BY_MODES, VIEW_SORT_FIELDS, PendingLaunchFiles, normalizeThemeMode, applyTheme, fmtBytes } from './common';
import { inUnbatchedView, inArchivedView, actualBatchId, SORT_DEFAULT_DIR, syncSortDirButton, refreshEntries } from './filters';
import { renderEntries, syncGroupingControls, showSearchHintIfEmpty } from './entries';
import { loadBatches, validateRestoredBatchFilter } from './batches';
import { bindEvents } from './events';
import { modal, mkBtn } from './modal';
import { openProfileManager } from './profiles';
import { openUpdateDialog, maybeShowFirstUseGuide, usageGuideStepsMarkup } from './help';
import { updateOcrSuggestBar } from './ocr';

// ------------------------------------------------------------------ 初始化
let launchFileCheckRunning = false;
let launchFileCheckAgain = false;
let preloadedBatchListing: BatchListResponse | Batch[] | null = null;

interface LaunchFileResult {
  path?: string;
}

interface StartupUpdateState {
  upgraded?: boolean;
  current_version?: string;
  previous_version?: string;
  latest_version?: string;
  notes?: string | string[];
  seen_key?: string;
  scheme_recovery?: {
    should_prompt?: boolean;
    [key: string]: unknown;
  };
}

interface AutoUpdateStatus extends UpdateStatus {
  reason?: string;
  next_check_at?: number | string;
  error?: string;
  checked?: boolean;
}

export interface ScopeFilterOptions {
  business_types?: string[];
  has_missing_passenger?: boolean;
  tags?: string[];
  titles?: string[];
  profile_ids?: string[];
}

type ViewFilterEntry = Partial<Entry>;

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
  observer.observe($('#stats'), { box: 'border-box' });
  observer.observe($('#batchFolders'));
}

export function syncHorizontalScrollers(): void {
  [$('#stats') as HTMLElement | null, $('#batchFolders .batch-folder-track') as HTMLElement | null].forEach((node) => {
    if (!node) return;
    const scrollable = node.scrollWidth > node.clientWidth;
    if (node.classList.contains('is-scrollable') !== scrollable) node.classList.toggle('is-scrollable', scrollable);
  });
  const stats = $('#stats') as HTMLElement | null;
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
  showSearchHintIfEmpty();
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
    if (activeBatch && $('#modalRoot').lastChild === activeBatch.mask) {
      if (activeBatch.isBusy()) {
        toast(`已收到 ${PendingLaunchFiles.length} 个绑定包，请等待当前导入结束后再处理`, 'ok');
        return;
      }
      activeBatch.addPaths(PendingLaunchFiles.splice(0));
      return;
    }
    if ($('#modalRoot').lastChild) {
      toast(PendingLaunchFiles.length > 1
        ? `已收到 ${PendingLaunchFiles.length} 个绑定包，关闭当前弹窗后将打开批量导入`
        : '已收到绑定包，关闭当前弹窗后将打开导入预览', 'ok');
      return;
    }
    if (PendingLaunchFiles.length > 1) {
      if (!State.currentProfileId) {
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
    .then((status) => { State.ocrStatus = status; applyOcrUiVisibility(); updateOcrSuggestBar(); })
    .catch(() => { State.ocrStatus = null; applyOcrUiVisibility(); updateOcrSuggestBar(); });
}

export function invoiceCloudOcrVisible(): boolean {
  return !!State.ocrStatus?.available && AdapterUI.settings()['assist.cloud_ocr_visible'] !== false;
}

// 「云识别」同时承载发票 OCR 和付款截图 AI；两者都不可用时不显示入口。
export function cloudRecognitionVisible(): boolean {
  return invoiceCloudOcrVisible() || State.paymentAiAvailable;
}

// 批量查验依赖 AI 识别验证码：总开关打开、当前系统支持自动保存、已保存 Key 才显示入口。
export function verificationAutoVisible(): boolean {
  return State.verificationAutoCaptcha && State.verificationAutoSupported && State.paymentAiAvailable;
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
  return !!(State.ocrStatus?.available && State.ocrStatus?.credentials_configured);
}

// 原生 select 的弹出列表由系统绘制、样式不可控，这里换成应用自绘的下拉
// （组件见 select.js）。行内 chip、表单行、弹窗和网格单元格里的下拉都会接管，
// display:none 藏起来的保持原生。
export function enhanceNativeSelects(root?: ParentNode): SelectRecord[] {
  return window.TidocSelect?.enhanceSelects(root) || [];
}

export function setupFastTooltips(): void {
  const tooltip = el('div', 'fast-tooltip') as HTMLDivElement;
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
    if ($('#modalRoot').lastChild) {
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

// 更新弹窗只列前几条，其余在文档站的更新日志里；正式版直接定位到该版本，测试版没有对应条目，打开日志首页。
export const RELEASE_NOTES_SHOWN = 6;
export function changelogUrl(version?: string | null): string {
  const clean = String(version || '').replace(/^v/, '');
  return `${DOCS_SITE_URL}/update/changelog.html${clean && !isPrerelease(clean) ? `#v${clean}` : ''}`;
}

export function openReleaseHighlights(
  mode: 'available' | 'completed' | (string & {}),
  data: StartupUpdateState,
  onClosed: (() => void) | null = null,
): void {
  const available = mode === 'available';
  const version = available ? data.latest_version : data.current_version;
  const rawNotes = data.notes || [];
  const notes = Array.isArray(rawNotes) ? rawNotes : [rawNotes];
  const hiddenNotes = Math.max(0, notes.length - RELEASE_NOTES_SHOWN);
  let closed = false;
  const finish = (): void => {
    if (closed) return;
    closed = true;
    if (data.seen_key) Api.setAppPreference(data.seen_key, '1').catch(() => {});
    if (typeof onClosed === 'function') onClosed();
  };
  const body = el('div', 'release-highlights') as HTMLDivElement;
  const previousVersion = available ? data.current_version : data.previous_version;
  const versionLine = previousVersion
    ? `<span>v${esc(previousVersion)}</span><i aria-hidden="true">→</i><strong>v${esc(version || '')}</strong>`
    : `<strong>v${esc(version || '')}</strong>`;
  body.innerHTML = `
    <div class="release-version-line">
      <span class="release-version-label">${available ? '可更新版本' : '已更新版本'}</span>
      <div>${versionLine}</div>
    </div>
    <div class="release-change-list">
      <b>本次更新</b>
      ${notes.length
        ? `<ul>${notes.slice(0, RELEASE_NOTES_SHOWN).map((note) => `<li>${esc(note)}</li>`).join('')}</ul>`
        : '<p>此版本没有附加更新说明。</p>'}
      <button type="button" class="link-btn release-changelog-link" title="在浏览器打开文档站的更新日志">${hiddenNotes ? `还有 ${hiddenNotes} 项更改，查看完整更新日志` : '查看完整更新日志'}</button>
    </div>
    <details class="release-guide">
      <summary><span><b>使用指南</b><small>从导入发票到整理、打印的完整流程</small></span><em>6 步</em></summary>
      <div class="guide-steps">${usageGuideStepsMarkup()}</div>
    </details>`;
  (body.querySelector('.release-changelog-link') as HTMLElement).onclick = () => Api.openExternalUrl(changelogUrl(version)).catch((e: Error) => toast(e.message, 'err'));
  let m: ModalApi;
  const close = (): void => { m.close(); };
  const footer = available
    ? [
        mkBtn('稍后', 'ghost', close),
        mkBtn('前往更新', 'primary', () => { m.close(); openUpdateDialog(); }),
      ]
    : [mkBtn('继续使用', 'primary', close)];
  m = modal({
    title: available ? '发现新版本' : '更新完成',
    body, wide: true,
    footer,
    onClose: finish,
  });
}

export function setUpdateNotice(status: AutoUpdateStatus | null): void {
  State.updateStatus = status;
  const available = (status?.updates || []).filter((item: UpdateItem) => item.available);
  const core = available.find((item: UpdateItem) => item.component === 'core');
  const componentUpdates = available.filter((item: UpdateItem) => item.component !== 'core');
  const btn = $('#settingsBtn') as HTMLElement | null;
  if (btn) {
    btn.classList.toggle('has-update', componentUpdates.length > 0);
    btn.title = componentUpdates.length ? `设置 · ${componentUpdates.length} 项组件更新` : '设置';
  }
  renderCoreUpdateAction(core);
  refreshCoreUpdateRuntime(core).catch(() => {});
}

export let coreUpdatePollTimer: ReturnType<typeof setTimeout> | null = null;

export interface UpdateRuntime {
  state?: 'idle' | 'downloading' | 'ready' | 'failed' | 'installing' | string;
  stage?: string;
  version?: string;
  downloaded_bytes?: number;
  total_bytes?: number;
  progress?: number;
  speed_bps?: number;
  download_mode?: string;
  install_supported?: boolean;
  error?: string;
}

export function coreUpdateStage(runtime: UpdateRuntime = {}): { short: string; label: string } {
  if (runtime.stage === 'verify') return { short: '校验', label: '正在校验更新包完整性' };
  if (runtime.stage === 'extract') return { short: '准备', label: '正在准备更新文件' };
  if (runtime.stage === 'install') return { short: '更新', label: '正在退出并更新' };
  if (!(Number(runtime.downloaded_bytes) > 0)) return { short: '连接', label: '正在连接下载服务器' };
  if (!(Number(runtime.total_bytes) > 0)) return { short: '下载', label: '正在下载更新' };
  return { short: `${Math.round((Number(runtime.progress) || 0) * 100)}%`, label: '正在下载更新' };
}

export function coreUpdateDownloadDetail(runtime: UpdateRuntime = {}): string {
  const bits: string[] = [];
  const done = Number(runtime.downloaded_bytes) || 0;
  const total = Number(runtime.total_bytes) || 0;
  const speed = Number(runtime.speed_bps) || 0;
  if (total) bits.push(`${done ? fmtBytes(done) : '0 KB'} / ${fmtBytes(total)}`);
  else if (done) bits.push(`已下载 ${fmtBytes(done)}`);
  if (speed) bits.push(`${fmtBytes(speed)}/秒`);
  if (runtime.download_mode === 'segmented') bits.push('加速下载');
  return bits.join(' · ');
}

export function coreUpdateProgressMarkup(runtime: UpdateRuntime = {}): string {
  const stage = coreUpdateStage(runtime);
  const downloading = (runtime.stage || 'download') === 'download' || runtime.stage === 'starting';
  const detail = downloading ? coreUpdateDownloadDetail(runtime) : '';
  if (downloading && Number(runtime.downloaded_bytes) > 0 && Number(runtime.total_bytes) > 0) {
    const pct = Math.round((Number(runtime.progress) || 0) * 100);
    return `<div class="update-operation-status" aria-busy="true">
      <div class="update-progress determinate" role="progressbar" aria-label="下载更新" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></div>
      <div class="hint">${esc(stage.label)} · ${pct}%${detail ? ` · ${esc(detail)}` : ''}</div>
    </div>`;
  }
  return `<div class="update-operation-status" aria-busy="true">
    <div class="update-progress" role="progressbar" aria-label="${esc(stage.label)}"><span></span></div>
    <div class="hint">${esc(stage.label)}…${detail ? ` · ${esc(detail)}` : ''}</div>
  </div>`;
}

export function renderCoreUpdateDialogRuntime(): void {
  const row = $('#modalRoot [data-core-update]') as HTMLElement | null;
  if (!row) return;
  const runtime = (State.coreUpdateRuntime || {}) as UpdateRuntime;
  const state = runtime.state;
  const core = (State.updateStatus?.updates || []).find((item: UpdateItem) => item.component === 'core' && item.available);
  if (!core) return;
  const active = ['downloading', 'ready', 'failed', 'installing'].includes(state);
  if (!active && !(core.asset?.auto_update && runtime.install_supported)) return;
  const stage = coreUpdateStage(runtime);
  const busy = state === 'downloading' || state === 'installing';
  const label = state === 'ready' ? '已下载' : state === 'failed' ? '下载失败' : busy ? stage.short : '可更新';
  (row.querySelector('[data-core-update-state]') as HTMLElement).innerHTML = `<span class="update-badge ${state === 'ready' ? 'pending' : 'available'}">${esc(label)}</span>`;
  const action = row.querySelector('.update-component-action') as HTMLElement;
  const text = state === 'ready' ? '重启更新' : state === 'failed' ? '重试下载' : busy ? stage.label.replace(/^正在/, '') : '下载更新';
  action.innerHTML = `<button class="btn small" ${busy ? 'disabled' : state === 'ready' ? 'data-restart-core' : 'data-download-core'}>${esc(text)}</button>`;
  if (!busy) (action.querySelector('button') as HTMLButtonElement).onclick = handleTopbarUpdateAction;
  (row.querySelector('[data-core-update-progress]') as HTMLElement).innerHTML = busy
    ? coreUpdateProgressMarkup(runtime)
    : state === 'failed' ? `<div class="hint warn">${esc(runtime.error || '更新下载失败')}</div>` : '';
}

export function renderCoreUpdateAction(core: UpdateItem | null = null): void {
  renderCoreUpdateDialogRuntime();
  const btn = $('#updateActionBtn') as HTMLElement | null;
  if (!btn) return;
  const runtime = (State.coreUpdateRuntime || {}) as UpdateRuntime;
  const state = runtime.state || '';
  const candidate = core || (State.updateStatus?.updates || []).find(
    (item: UpdateItem) => item.component === 'core' && item.available
  );
  const visible = !!candidate || ['downloading', 'ready', 'failed', 'installing'].includes(state);
  btn.classList.toggle('hidden', !visible);
  btn.classList.toggle('downloading', state === 'downloading');
  btn.classList.toggle('ready', state === 'ready');
  btn.classList.toggle('failed', state === 'failed');
  btn.classList.toggle('installing', state === 'installing');
  const pct = btn.querySelector('[data-update-percent]');
  const stage = coreUpdateStage(runtime);
  if (pct) pct.textContent = stage.short;
  const version = runtime.version || candidate?.latest_version || '';
  const downloadDetail = ['download', 'starting'].includes(runtime.stage || 'download')
    ? coreUpdateDownloadDetail(runtime) : '';
  const labels: Record<string, string> = {
    downloading: `${stage.label} v${version}${downloadDetail ? ` · ${downloadDetail}` : ''}`,
    ready: `重启并更新到 v${version}`,
    failed: '下载失败，点击重试',
    installing: '正在退出并更新',
  };
  const label = labels[state] || `下载 v${version} 更新`;
  btn.title = label;
  btn.setAttribute('aria-label', label);
}

export async function refreshCoreUpdateRuntime(core: UpdateItem | null = null): Promise<void> {
  try { State.coreUpdateRuntime = await Api.coreUpdateStatus(); } catch (e) {}
  renderCoreUpdateAction(core);
  const state = State.coreUpdateRuntime?.state;
  if (state === 'downloading') startCoreUpdatePolling();
}

export function startCoreUpdatePolling(): void {
  if (coreUpdatePollTimer) return;
  const poll = async (): Promise<void> => {
    try {
      State.coreUpdateRuntime = await Api.coreUpdateStatus();
      renderCoreUpdateAction();
      if (State.coreUpdateRuntime?.state !== 'downloading') {
        coreUpdatePollTimer = null;
        if (State.coreUpdateRuntime?.state === 'ready') toast('更新已下载，可以重启更新', 'ok');
        if (State.coreUpdateRuntime?.state === 'failed') toast(State.coreUpdateRuntime.error || '更新下载失败', 'err');
        return;
      }
    } catch (e) {}
    coreUpdatePollTimer = setTimeout(poll, 500);
  };
  coreUpdatePollTimer = setTimeout(poll, 500);
}

export async function handleTopbarUpdateAction(): Promise<void> {
  const runtime = (State.coreUpdateRuntime || {}) as UpdateRuntime;
  if (runtime.state === 'downloading' || runtime.state === 'installing') return;
  if (runtime.state === 'ready') {
    try {
      State.coreUpdateRuntime = { ...runtime, state: 'installing', stage: 'install' };
      renderCoreUpdateAction();
      State.coreUpdateRuntime = await Api.installCoreUpdate();
      renderCoreUpdateAction();
    } catch (e) {
      State.coreUpdateRuntime = runtime;
      renderCoreUpdateAction();
      toast((e as Error).message, 'err');
    }
    return;
  }
  const core = (State.updateStatus?.updates || []).find(
    (item: UpdateItem) => item.component === 'core' && item.available
  );
  if (!core?.asset?.auto_update || runtime.install_supported === false) {
    openUpdateDialog();
    return;
  }
  try {
    State.coreUpdateRuntime = {
      ...runtime,
      state: 'downloading',
      version: core.latest_version || '',
      progress: 0,
      downloaded_bytes: 0,
      total_bytes: Number(core.asset.auto_update.size) || 0,
      speed_bps: 0,
      download_mode: 'starting',
      stage: 'starting',
      error: '',
    };
    renderCoreUpdateAction(core);
    State.coreUpdateRuntime = await Api.startCoreUpdateDownload();
    renderCoreUpdateAction(core);
    startCoreUpdatePolling();
  } catch (e) {
    State.coreUpdateRuntime = { ...State.coreUpdateRuntime, state: 'failed', error: (e as Error).message };
    renderCoreUpdateAction(core);
    toast((e as Error).message, 'err');
  }
}

export async function loadWorkflowPreferences(): Promise<void> {
  const local = localStorage.getItem(MULTI_CLAIMANT_KEY);
  const localTheme = normalizeThemeMode(localStorage.getItem(THEME_KEY));
  const legacyVerificationWatch = localStorage.getItem(VERIFICATION_WATCH_DIR_KEY) || '';
  State.multiClaimantMode = local === '1';
  try {
    const [multiMode, themeMode, verification, showCreatedAt] = await Promise.all([
      Api.appPreference(MULTI_CLAIMANT_KEY, local || ''),
      Api.appPreference(THEME_KEY, localTheme),
      Api.invoiceVerificationPreferences(),
      Api.appPreference(SHOW_CREATED_AT_KEY, '0'),
    ]);
    State.multiClaimantMode = multiMode === '1';
    State.showCreatedAt = showCreatedAt === '1';
    applyTheme(themeMode, { persist: true });
    await AdapterUI.refresh();
    State.verificationWatchDirectory = verification.watch_directory || '';
    State.verificationTrashSource = !!verification.trash_source_after_archive;
    State.verificationAutoCaptcha = verification.auto_captcha !== false;
    State.verificationAutoSupported = !!verification.auto_captcha_supported;
    applyOcrUiVisibility();
    if (!State.verificationWatchDirectory && legacyVerificationWatch) {
      const migrated = await Api.setInvoiceVerificationPreferences({
        watch_directory: legacyVerificationWatch,
      });
      State.verificationWatchDirectory = migrated.watch_directory || '';
    }
    if (legacyVerificationWatch) localStorage.removeItem(VERIFICATION_WATCH_DIR_KEY);
    if (multiMode) localStorage.setItem(MULTI_CLAIMANT_KEY, multiMode);
    if (State.defaultEntryTitle) localStorage.setItem(DEFAULT_ENTRY_TITLE_KEY, State.defaultEntryTitle);
  } catch (e) {}
  await loadQrTipPreference();
}

// 视图状态写入后不阻塞界面；测试可等待 flushViewPreferences() 确认落盘。
export const pendingViewWrites: Promise<void>[] = [];
export function persistViewPreference(key: string, value: string | number | boolean | null | undefined): Promise<void> {
  const text = String(value == null ? '' : value);
  try { localStorage.setItem(key, text); } catch (e) {}
  const write = (async () => {
    try { await Api.setAppPreference(key, text); } catch (e) {}
  })();
  pendingViewWrites.push(write);
  if (pendingViewWrites.length > 24) pendingViewWrites.splice(0, pendingViewWrites.length - 24);
  return write;
}

export function flushViewPreferences(): Promise<void[]> {
  return Promise.all(pendingViewWrites.slice());
}

// 以 SQLite 偏好为准，读不到时退回 localStorage；两者都没有时返回默认值。
export async function readViewPreference(key: string, fallback = ''): Promise<string> {
  let local = '';
  try { local = localStorage.getItem(key) || ''; } catch (e) {}
  try {
    const stored = await Api.appPreference(key, local || fallback);
    return stored || local || fallback;
  } catch (e) {
    return local || fallback;
  }
}

export function applySortPreference(field: string): boolean {
  const select = $('#sortSelect') as HTMLSelectElement | null;
  if (!select || !VIEW_SORT_FIELDS.includes(field)) return false;
  if (typeof select.querySelector === 'function' && !select.querySelector(`option[value="${field}"]`)) return false;
  select.value = field;
  return true;
}

// 恢复上次查看的批次、分组与排序；先于批次和条目请求执行，避免先显示全量再跳转。
export async function loadViewPreferences(): Promise<void> {
  const [batchFilter, groupBy, groupByExplicit, sort, sortDir] = await Promise.all([
    readViewPreference(VIEW_BATCH_FILTER_KEY),
    readViewPreference(VIEW_GROUP_BY_KEY),
    readViewPreference(VIEW_GROUP_BY_EXPLICIT_KEY),
    readViewPreference(VIEW_SORT_KEY),
    readViewPreference(VIEW_SORT_DIR_KEY),
  ]);
  State.batchFilter = String(batchFilter || '');
  State.groupByExplicit = groupByExplicit === '1';
  State.groupBy = State.groupByExplicit && VIEW_GROUP_BY_MODES.includes(groupBy) ? groupBy : 'none';
  // 没有铁路模块时「乘车人」「往返」分组不可用，直接退回不分组。
  if ((State.groupBy === 'passenger' || State.groupBy === 'corridor') && typeof RailwayUI === 'undefined') {
    State.groupBy = 'none';
  }
  const restoredSort = applySortPreference(sort) ? sort : '';
  const savedDir = sortDir === 'asc' || sortDir === 'desc' ? sortDir : '';
  // 排序字段没有恢复时按默认字段的方向，避免带着别的字段的方向。
  State.sortDir = restoredSort ? (savedDir || SORT_DEFAULT_DIR[restoredSort] || 'desc') : 'desc';
  syncSortDirButton();
  syncGroupingControls();
  // 铁路分组与「乘车时间」是否可用要等列表范围确定后再由 RailwayUI 校准，启动时不提前重置。
}

// 启动时套用用户在设置里选的默认抬头 / 密度
export function applyPreferences(): void {
  applyTheme(localStorage.getItem(THEME_KEY));
  const dt = localStorage.getItem('tidoc.defaultTitle') || '';
  if (dt) {
    State.activeTitle = dt;
    const titleSel = $('#filterTitle') as HTMLSelectElement | null;
    if (titleSel) titleSel.value = dt;
  }
  const dd = localStorage.getItem('tidoc.defaultDensity');
  if (dd) State.density = dd;
}

export function currentScopeFilters(): EntryFilters {
  const scope: EntryFilters = {};
  if (inUnbatchedView()) scope.unbatched = true;
  else if (inArchivedView()) scope.archived_only = true;
  else if (State.batchFilter) scope.batch_id = State.batchFilter;
  else scope.active_only = true;
  return scope;
}

export function applyTagOptions(
  scopeOpts: ScopeFilterOptions | null = State.scopeOptions,
  viewEntries: ViewFilterEntry[] | null = null,
): void {
  const sel = $('#filterTag') as HTMLSelectElement | null;
  if (!sel) return;
  const cur = State.tagFilter || '';
  const scopeTags = Array.isArray(scopeOpts?.tags) ? scopeOpts.tags : State.allTags;
  let tags = scopeTags;
  if (Array.isArray(viewEntries) && viewEntries.length > 0 && !cur) {
    const viewTags = new Set(viewEntries.flatMap((e) => e.tags || []).filter(Boolean));
    tags = scopeTags.filter((t) => viewTags.has(t));
  }
  // 选项在取列表之前刷新：当前标签不在范围里就清掉，避免留下看不见的筛选条件。
  if (cur && !scopeTags.includes(cur)) State.tagFilter = '';
  const activeTag = State.tagFilter || '';
  sel.innerHTML = '<option value="">全部</option>' +
    tags.map((t) => `<option value="${esc(t)}"${t === activeTag ? ' selected' : ''}>${esc(t)}</option>`).join('');
  sel.value = activeTag;
  // 没有标签或只有一个标签时筛选没有意义，和报账人下拉一样收起。
  sel.closest?.('.chip-select')?.classList.toggle('hidden',
    !activeTag && tags.length <= 1 && State.groupBy !== 'tag');
}

export async function refreshTagOptions(): Promise<void> {
  try { State.allTags = await Api.listTags(); } catch (e) { State.allTags = []; }
  applyTagOptions(State.scopeOptions, State.viewTypesKnown ? State.entries : null);
}

export function applyTitleOptions(
  batch: Partial<Batch> | null = null,
  scopeOpts: ScopeFilterOptions | null = State.scopeOptions,
  viewEntries: ViewFilterEntry[] | null = null,
): void {
  const sel = $('#filterTitle') as HTMLSelectElement | null;
  if (!sel) return;
  const configured = configuredTitleNames();
  const current = State.activeTitle || sel.value || '';
  let titles: string[];
  if (Array.isArray(scopeOpts?.titles)) {
    const scopeSet = new Set(scopeOpts.titles);
    titles = [
      ...configured.filter((title) => scopeSet.has(title)),
      ...scopeOpts.titles.filter((title) => !configured.includes(title)),
    ];
  } else if (actualBatchId()) {
    titles = (State.titleOptions as string[]).filter((title) => (batch?.stats?.by_title?.[title] || 0) > 0);
  } else {
    titles = State.titleOptions as string[];
  }
  if (Array.isArray(viewEntries) && viewEntries.length > 0 && !current) {
    const viewTitles = new Set(viewEntries.map((e) => (e.title || '').trim()).filter(Boolean));
    titles = titles.filter((title) => viewTitles.has(title));
  }
  sel.innerHTML = '<option value="">全部</option>' + titles.map((title) =>
    `<option value="${esc(title)}">${esc((TITLE_SHORT as Record<string, string>)[title] || title)}</option>`
  ).join('');
  State.activeTitle = (current && (titles.includes(current) || (scopeOpts?.titles || []).includes(current))) ? current : '';
  sel.value = State.activeTitle;
  sel.closest?.('.title-filter-chip')?.classList.toggle('has-custom-title',
    titles.some((title) => !configured.includes(title)));
}

export async function refreshTitleOptions(
  batchRequest: Promise<Batch> | null = null,
  isCurrent: () => boolean = () => true,
): Promise<void> {
  try {
    if (typeof Api.scopeFilterOptions === 'function') {
      const [scopeOpts, batch, usedTitles] = await Promise.all([
        Api.scopeFilterOptions(currentScopeFilters()) as Promise<ScopeFilterOptions>,
        batchRequest,
        Api.listTitles(),
      ]);
      if (!isCurrent()) return;
      State.scopeOptions = scopeOpts;
      const configured = configuredTitleNames();
      // 筛选候选按范围收窄，录入和导入使用的抬头目录仍保留全库值。
      State.titleOptions = [...configured, ...usedTitles.filter((title) => !configured.includes(title))];
      applyTitleOptions(batch, scopeOpts);
      applyProfileOptions(scopeOpts);
      applyTagOptions(scopeOpts);
      return;
    }
    const [usedTitles, batch] = await Promise.all([Api.listTitles(), batchRequest]);
    if (!isCurrent()) return;
    const configured = configuredTitleNames();
    const customTitles = usedTitles.filter((title) => !configured.includes(title));
    // 全库抬头仍供新建条目等入口使用，只有筛选下拉按当前批次与条目收窄。
    State.titleOptions = [...configured, ...customTitles];
    applyTitleOptions(batch);
  } catch (e) {
    // 抬头选项刷新失败不阻断条目列表，保留当前静态选项。
  }
}

export function knownTitleValues(): string[] {
  return [...new Set([
    ...configuredTitleNames(),
    ...State.titleOptions,
    ...State.entries.map((entry) => entry.title).filter(Boolean),
    State.defaultEntryTitle,
  ].filter(Boolean))];
}

export function titleChoiceOptions(selected = '', autoLabel = '自动识别'): string {
  const titles = [...new Set([...knownTitleValues(), selected].filter(Boolean))];
  return `<option value="">${esc(autoLabel)}</option>` + titles.map((title) =>
    `<option value="${esc(title)}"${title === selected ? ' selected' : ''}>${esc((TITLE_SHORT as Record<string, string>)[title] || title)}</option>`
  ).join('');
}

export async function loadProfiles(): Promise<void> {
  const previousCount = State.profiles.length;
  const hadLoaded = State.profilesLoaded;
  State.profiles = await Api.listProfiles();
  State.profilesLoaded = true;
  State.profileById = Object.fromEntries(State.profiles.map((p) => [p.id, p]));
  if (hadLoaded && previousCount < 2 && State.profiles.length >= 2 && !State.multiClaimantMode) {
    State.multiClaimantMode = true;
    localStorage.setItem(MULTI_CLAIMANT_KEY, '1');
    try { await Api.setAppPreference(MULTI_CLAIMANT_KEY, '1'); } catch (e) {}
    toast('已自动开启代填模式', 'ok');
  }
  const groupingChanged = reconcileGroupingForProfiles();
  renderProfileSelects();
  // 卡片上的报账人徽标只在有多个报账人时显示；人数跨过 1 个与多个的界线时，已显示的卡片要跟着刷新。
  if (hadLoaded && State.entries.length
    && ((previousCount > 1) !== (State.profiles.length > 1) || groupingChanged)) renderEntries();
  if (!State.profiles.length) {
    openProfileManager(true);
    return;
  }
  const def = State.profiles.find((p) => p.is_default) || State.profiles[0];
  State.currentProfileId = def.id;
}

export function setProfileChipHidden(profiles: Profile[]): void {
  const select = $('#filterProfile') as HTMLSelectElement | null;
  const hidden = profiles.length <= 1 && !(select?.value || '') && State.groupBy !== 'profile';
  select?.closest?.('.chip-select')?.classList.toggle('hidden', hidden);
}

export function applyProfileOptions(
  scopeOpts: ScopeFilterOptions | null = State.scopeOptions,
  viewEntries: ViewFilterEntry[] | null = null,
): void {
  const sel = $('#filterProfile') as HTMLSelectElement | null;
  if (!sel) return;
  const current = sel.value || '';
  const scopeSet = Array.isArray(scopeOpts?.profile_ids) ? new Set(scopeOpts.profile_ids) : null;
  let profiles = scopeSet ? State.profiles.filter((p) => scopeSet.has(p.id)) : State.profiles;
  if (Array.isArray(viewEntries) && viewEntries.length > 0 && !current) {
    const viewSet = new Set(viewEntries.map((e) => e.profile_id).filter(Boolean));
    profiles = profiles.filter((p) => viewSet.has(p.id));
  }
  const allowedIds = new Set(profiles.map((p) => p.id));
  const nextVal = allowedIds.has(current) ? current : '';
  sel.innerHTML = '<option value="">全部</option>' +
    profiles.map((p) => `<option value="${esc(p.id)}"${p.id === nextVal ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
  sel.value = nextVal;
  setProfileChipHidden(profiles);
}

export function renderProfileSelects(): void {
  applyProfileOptions(State.scopeOptions, State.viewTypesKnown ? State.entries : null);
}

// 两个及以上报账人时默认按报账人分组；用户自己选过分组就保持原选择。
export function reconcileGroupingForProfiles(): boolean {
  const previous = State.groupBy;
  if (State.profiles.length > 1) {
    if (!State.groupByExplicit && State.groupBy === 'none') State.groupBy = 'profile';
  } else if (State.groupBy === 'profile') {
    State.groupBy = 'none';
    if (State.groupByExplicit) persistViewPreference(VIEW_GROUP_BY_KEY, 'none');
  }
  if (State.groupBy === previous) return false;
  syncGroupingControls();
  if (typeof RailwayUI !== 'undefined') RailwayUI.syncControls();
  return true;
}

export function syncStaticAdvancedOptions(entries: ViewFilterEntry[] | null): void {
  const list = Array.isArray(entries) ? entries : [];
  const update = (id: string, presentSet: Set<string>, currentVal: string): void => {
    const select = $('#' + id) as HTMLSelectElement | null;
    if (!select || typeof select.querySelectorAll !== 'function') return;
    for (const opt of select.querySelectorAll('option')) {
      if (!opt.value) { opt.hidden = false; opt.disabled = false; continue; }
      // 这一项已经在筛选时不收窄，否则列表一变小，换了条件就选不回来；空列表时保持全部可选。
      const show = !list.length || !!currentVal || presentSet.has(opt.value);
      opt.hidden = !show;
      opt.disabled = !show;
    }
  };
  const checkSet = new Set<string>(list.map((e) => e.check_status || 'pass'));
  update('filterCheck', checkSet, ($('#filterCheck') as HTMLSelectElement | null)?.value || '');
  const notesSet = new Set<string>();
  if (list.some((e) => !!(e.fields?.notes?.current || '').trim())) notesSet.add('yes');
  if (list.some((e) => !(e.fields?.notes?.current || '').trim())) notesSet.add('no');
  update('filterNotes', notesSet, State.notesFilter || ($('#filterNotes') as HTMLSelectElement | null)?.value || '');
  const paySet = new Set<string>();
  if (list.some((e) => !Number(e.attachment_types?.payment_screenshot || 0))) paySet.add('none');
  if (list.some((e) => Number(e.attachment_types?.payment_screenshot || 0) > 1)) paySet.add('multiple');
  update('filterPaymentCount', paySet, State.paymentCountFilter || ($('#filterPaymentCount') as HTMLSelectElement | null)?.value || '');
}

export function syncViewFilterControls(entries: ViewFilterEntry[] | null): void {
  applyTitleOptions(State.currentBatch, State.scopeOptions, entries);
  applyProfileOptions(State.scopeOptions, entries);
  applyTagOptions(State.scopeOptions, entries);
  syncStaticAdvancedOptions(entries);
}

export function profileOptionsHtml(selectedId?: string | null): string {
  const selected = selectedId || State.currentProfileId || State.profiles[0]?.id || '';
  return State.profiles.map((p) =>
    `<option value="${esc(p.id)}"${p.id === selected ? ' selected' : ''}>${esc(p.name)} · ${esc(p.reviewer)}</option>`
  ).join('');
}

export function selectedClaimantId(root: ParentNode): string {
  return root.querySelector<HTMLSelectElement>('[data-claimant-select]')?.value || State.currentProfileId || State.profiles[0]?.id || '';
}

export function claimantConfirmHtml(selectedId = ''): string {
  return `
    <div class="form-row claimant-row">
      <label>报账人</label>
      <div class="profile-picker-row">
        <select data-claimant-select>${profileOptionsHtml(selectedId || State.currentProfileId)}</select>
        <button type="button" class="btn small ghost profile-create-btn" data-create-profile data-profile-target="[data-claimant-select]">新建报账人</button>
      </div>
    </div>`;
}

export function setupInlineProfileCreation(root: ParentNode): void {
  root.querySelectorAll<HTMLButtonElement>('[data-create-profile]').forEach((button) => {
    button.onclick = () => {
      const select = root.querySelector<HTMLSelectElement>(button.dataset.profileTarget || '');
      if (!select) return;
      openQuickProfileCreate((profile) => {
        select.innerHTML = profileOptionsHtml(profile.id);
        select.value = profile.id;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        select.focus();
      });
    };
  });
}

export function openQuickProfileCreate(onCreated: (profile: Profile) => void): void {
  const body = el('div') as HTMLDivElement;
  body.innerHTML = `
    <div class="form-grid">
      <div class="form-row"><label for="quickProfileName">姓名 *</label><input id="quickProfileName" autocomplete="off"/></div>
      ${AdapterUI.reviewerControl("quickProfileReviewer")}
    </div>`;
  let m: ModalApi;
  const createBtn = mkBtn('创建并选中', 'primary', async () => {
    const name = body.querySelector<HTMLInputElement>('#quickProfileName').value.trim();
    const reviewer = body.querySelector<HTMLInputElement>('#quickProfileReviewer').value.trim();
    if (!name || (AdapterUI.reviewerRequired() && !reviewer)) { toast(AdapterUI.reviewerRequired() ? '请填写姓名与审核人' : '请填写姓名', 'err'); return; }
    createBtn.disabled = true;
    try {
      const profile = await Api.createProfile(name, reviewer, State.profiles.length === 0, {});
      await loadProfiles();
      m.close();
      onCreated(profile);
      toast(`已新建报账人「${profile.name}」`, 'ok');
    } catch (e) {
      createBtn.disabled = false;
      toast((e as Error).message, 'err');
    }
  }) as HTMLButtonElement;
  m = modal({
    title: '新建报账人',
    compact: true,
    body,
    footer: [mkBtn('取消', 'ghost', () => m.close()), createBtn],
  });
  setTimeout(() => body.querySelector<HTMLInputElement>('#quickProfileName')?.focus(), 20);
}
