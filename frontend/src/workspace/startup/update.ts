import type { UpdateItem, UpdateStatus, ModalApi } from '../../settings/types';
import { Api } from '../../api';
import { mountVue } from '../../mount';
import ReleaseHighlightsDialog from '../../dialogs/ReleaseHighlightsDialog.vue';
import { updateState } from '../state';
import { $, el, toast, DOCS_SITE_URL, isPrerelease, fmtBytes } from '../common';
import { modal, mkBtn } from '../modal';
import { openUpdateDialog, USAGE_GUIDE_STEPS } from '../help';

export interface StartupUpdateState {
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

export interface AutoUpdateStatus extends UpdateStatus {
  reason?: string;
  next_check_at?: number | string;
  error?: string;
  checked?: boolean;
}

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

export interface CoreUpdateProgressView {
  stageShort: string;
  stageLabel: string;
  detail: string;
  determinate: boolean;
  percent: number;
  hintText: string;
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
  const version = (available ? data.latest_version : data.current_version) || '';
  const previousVersion = (available ? data.current_version : data.previous_version) || '';
  const rawNotes = data.notes || [];
  const notes = Array.isArray(rawNotes) ? rawNotes : [rawNotes];
  let closed = false;
  const finish = (): void => {
    if (closed) return;
    closed = true;
    if (data.seen_key) Api.setAppPreference(data.seen_key, '1').catch(() => {});
    if (typeof onClosed === 'function') onClosed();
  };
  const body = el('div');
  const { unmount } = mountVue(body, ReleaseHighlightsDialog, {
    available,
    version,
    previousVersion,
    notes,
    shownLimit: RELEASE_NOTES_SHOWN,
    steps: USAGE_GUIDE_STEPS,
    onOpenChangelog: () => {
      Api.openExternalUrl(changelogUrl(version)).catch((e: Error) => toast(e.message, 'err'));
    },
  });
  let m!: ModalApi;
  const close = (): void => { m.close(); };
  const footer = available
    ? [
        mkBtn('稍后', 'ghost', close),
        mkBtn('前往更新', 'primary', () => { m.close(); openUpdateDialog(); }),
      ]
    : [mkBtn('继续使用', 'primary', close)];
  m = modal({
    title: available ? '发现新版本' : '更新完成',
    body,
    wide: true,
    footer,
    onClose: () => {
      unmount();
      finish();
    },
  });
}

export function setUpdateNotice(status: AutoUpdateStatus | null): void {
  updateState.updateStatus = status;
  const available = (status?.updates || []).filter((item: UpdateItem) => item.available);
  const core = available.find((item: UpdateItem) => item.component === 'core');
  const componentUpdates = available.filter((item: UpdateItem) => item.component !== 'core');
  const btn = $('#settingsBtn');
  if (btn) {
    btn.classList.toggle('has-update', componentUpdates.length > 0);
    btn.title = componentUpdates.length ? `设置 · ${componentUpdates.length} 项组件更新` : '设置';
  }
  renderCoreUpdateAction(core);
  refreshCoreUpdateRuntime(core).catch(() => {});
}

export let coreUpdatePollTimer: ReturnType<typeof setTimeout> | null = null;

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

export function coreUpdateProgressView(runtime: UpdateRuntime = {}): CoreUpdateProgressView {
  const stage = coreUpdateStage(runtime);
  const downloading = (runtime.stage || 'download') === 'download' || runtime.stage === 'starting';
  const detail = downloading ? coreUpdateDownloadDetail(runtime) : '';
  const determinate = downloading && Number(runtime.downloaded_bytes) > 0 && Number(runtime.total_bytes) > 0;
  const percent = determinate ? Math.round((Number(runtime.progress) || 0) * 100) : 0;
  const hintText = determinate
    ? `${stage.label} · ${percent}%${detail ? ` · ${detail}` : ''}`
    : `${stage.label}…${detail ? ` · ${detail}` : ''}`;
  return {
    stageShort: stage.short,
    stageLabel: stage.label,
    detail,
    determinate,
    percent,
    hintText,
  };
}

export function renderCoreUpdateAction(core: UpdateItem | null = null): void {
  const btn = $('#updateActionBtn');
  if (!btn) return;
  const runtime = (updateState.coreUpdateRuntime || {}) as UpdateRuntime;
  const state = runtime.state || '';
  const candidate = core || (updateState.updateStatus?.updates || []).find(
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
  try { updateState.coreUpdateRuntime = await Api.coreUpdateStatus(); } catch (e) {}
  renderCoreUpdateAction(core);
  const state = updateState.coreUpdateRuntime?.state;
  if (state === 'downloading') startCoreUpdatePolling();
}

export function startCoreUpdatePolling(): void {
  if (coreUpdatePollTimer) return;
  const poll = async (): Promise<void> => {
    try {
      updateState.coreUpdateRuntime = await Api.coreUpdateStatus();
      renderCoreUpdateAction();
      if (updateState.coreUpdateRuntime?.state !== 'downloading') {
        coreUpdatePollTimer = null;
        if (updateState.coreUpdateRuntime?.state === 'ready') toast('更新已下载，可以重启更新', 'ok');
        if (updateState.coreUpdateRuntime?.state === 'failed') toast(updateState.coreUpdateRuntime.error || '更新下载失败', 'err');
        return;
      }
    } catch (e) {}
    coreUpdatePollTimer = setTimeout(poll, 500);
  };
  coreUpdatePollTimer = setTimeout(poll, 500);
}

export async function handleTopbarUpdateAction(): Promise<void> {
  const runtime = (updateState.coreUpdateRuntime || {}) as UpdateRuntime;
  if (runtime.state === 'downloading' || runtime.state === 'installing') return;
  if (runtime.state === 'ready') {
    try {
      updateState.coreUpdateRuntime = { ...runtime, state: 'installing', stage: 'install' };
      renderCoreUpdateAction();
      updateState.coreUpdateRuntime = await Api.installCoreUpdate();
      renderCoreUpdateAction();
    } catch (e) {
      updateState.coreUpdateRuntime = runtime;
      renderCoreUpdateAction();
      toast((e as Error).message, 'err');
    }
    return;
  }
  const core = (updateState.updateStatus?.updates || []).find(
    (item: UpdateItem) => item.component === 'core' && item.available
  );
  if (!core?.asset?.auto_update || runtime.install_supported === false) {
    openUpdateDialog();
    return;
  }
  try {
    updateState.coreUpdateRuntime = {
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
    updateState.coreUpdateRuntime = await Api.startCoreUpdateDownload();
    renderCoreUpdateAction(core);
    startCoreUpdatePolling();
  } catch (e) {
    updateState.coreUpdateRuntime = { ...updateState.coreUpdateRuntime, state: 'failed', error: (e as Error).message };
    renderCoreUpdateAction(core);
    toast((e as Error).message, 'err');
  }
}
