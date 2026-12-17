import { reactive, type Component } from 'vue';
import { State, actualBatchId, el, modal } from '../app';
import { mountVue } from '../mount';
import type {
  ActionOptions,
  BatchBarSnapshot,
  HubBatchLink,
  HubEntryMeta,
  HubSettingsState,
  HubSpace,
  HubSyncReport,
  ModalHandle,
  ModalOptions,
  OnDoneCallback,
  TidocBatch,
} from './types';

export interface HubStore {
  state: HubSettingsState;
  batchLinks: Record<string, HubBatchLink>;
  expandedReportBatchId: string;
  cachedReports: Map<string, HubSyncReport>;
  reportLoading: Set<string>;
  receiveStatusText: string;
  batchBar: BatchBarSnapshot;
}

export function createEmptyBatchBarSnapshot(): BatchBarSnapshot {
  return {
    visible: false,
    batch: null,
    shared: null,
    status: 'manual',
    label: '手动同步',
    toneClass: 'is-calm',
    msgText: '',
    metaParts: [],
    metaTitle: '',
    needsFixCount: 0,
    updatedCount: 0,
    submittedCount: 0,
    lockedCount: 0,
    activeFilter: '',
    issueCount: 0,
    showDetailBtn: false,
    isExpanded: false,
    cachedReport: null,
    isLoadingReport: false,
    canOpenEntry: false,
  };
}

export const hubStore = reactive<HubStore>({
  state: {
    connected: false,
    default_url: 'https://www.bitfsae.com/tidoc-hub',
    server_url: '',
    user_id: '',
    name: '',
    reviewer: '',
    role: '',
    last_space_id: '',
  },
  batchLinks: {},
  expandedReportBatchId: '',
  cachedReports: new Map<string, HubSyncReport>(),
  reportLoading: new Set<string>(),
  receiveStatusText: '',
  batchBar: createEmptyBatchBarSnapshot(),
});

export interface HubRuntime {
  syncTimer: ReturnType<typeof setTimeout> | null;
  syncInFlight: boolean;
  syncGeneration: number;
  manualSyncPending: boolean;
  sessionEpoch: number;
  syncIdentity: string;
  quickReviewInFlight: Set<string>;
  quickPushInFlight: Set<string>;
}

export const hubRuntime: HubRuntime = {
  syncTimer: null,
  syncInFlight: false,
  syncGeneration: 0,
  manualSyncPending: false,
  sessionEpoch: 0,
  syncIdentity: '',
  quickReviewInFlight: new Set<string>(),
  quickPushInFlight: new Set<string>(),
};

export interface HubCrossModuleHandlers {
  openPullPreview: (
    space: Pick<HubSpace, 'id' | 'name'> & Partial<HubSpace>,
    opts?: { onDone?: OnDoneCallback; batchId?: string },
  ) => Promise<void>;
  pushSingleEntryToSpace: (
    entryId: string,
    spaceId: string,
    spaceName?: string,
    opts?: ActionOptions,
  ) => Promise<boolean>;
  openSettings: () => Promise<void>;
}

export const hubHandlers: HubCrossModuleHandlers = {
  openPullPreview: async () => {},
  pushSingleEntryToSpace: async () => false,
  openSettings: async () => {},
};

export interface HubSessionSnapshot {
  epoch: number;
  identity: string;
}

export function captureHubSession(): HubSessionSnapshot {
  return {
    epoch: hubRuntime.sessionEpoch,
    identity: hubRuntime.syncIdentity,
  };
}

export function isHubSessionCurrent(
  session: HubSessionSnapshot,
  { requireConnected = true, requireAdmin = false }: { requireConnected?: boolean; requireAdmin?: boolean } = {},
): boolean {
  if (session.epoch !== hubRuntime.sessionEpoch || session.identity !== hubRuntime.syncIdentity) {
    return false;
  }
  if (requireConnected && !hubStore.state.connected) return false;
  if (requireAdmin && !isAdmin()) return false;
  return true;
}

export function isConnected(): boolean {
  return !!hubStore.state.connected;
}

export function isAdmin(): boolean {
  return !!(hubStore.state.connected && hubStore.state.role === 'admin');
}

export function matchesCurrentHub(hub: HubEntryMeta | null | undefined): boolean {
  return !!(
    hubStore.state.connected
    && hub
    && hub.remote_entry_id
    && (!hub.server_url || hub.server_url === hubStore.state.server_url)
  );
}

export function batchInfo(batch: TidocBatch | null | undefined): HubBatchLink | null {
  if (!hubStore.state.connected || !batch) return null;
  return hubStore.batchLinks[batch.id] || batch.shared_batch || null;
}

export function canSyncBatch(batch: TidocBatch | null | undefined): boolean {
  const shared = batchInfo(batch);
  return !!(
    hubStore.state.connected
    && shared
    && (!shared.server_url || shared.server_url === hubStore.state.server_url)
    && (!shared.user_id || shared.user_id === hubStore.state.user_id)
  );
}

export function activeBatchIdFromState(): string {
  if (typeof State === 'undefined') return '';
  const filter = String(State.batchFilter || '');
  if (typeof actualBatchId === 'function') return actualBatchId();
  return filter === 'archived' || filter === 'unbatched' || filter.startsWith('__') ? '' : filter;
}

export function resolveBatchById(batchId: string): TidocBatch | null {
  if (!batchId || typeof State === 'undefined') return null;
  const batches = (State.batches || []) as TidocBatch[];
  const currentBatch = State.currentBatch as TidocBatch | null;
  return batches.find((item) => item.id === batchId)
    || (currentBatch?.id === batchId ? currentBatch : null);
}

export function activeBatchObject(): TidocBatch | null {
  return resolveBatchById(activeBatchIdFromState());
}

// 「未进批次」看板不是批次；聚焦本地批次但未共享时也没有可审核的条目。
export function batchReviewAvailable(): boolean {
  if (!isAdmin()) return false;
  if (typeof State === 'undefined') return false;
  if (String(State.batchFilter || '') === 'unbatched') return false;
  const batchId = activeBatchIdFromState();
  if (!batchId) return true;
  const batch = resolveBatchById(batchId);
  return !!batch && !!batchInfo(batch);
}

export function summaryText(): string {
  if (!hubStore.state.connected) return '未连接（纯离线模式）';
  const roleLabel = hubStore.state.role === 'admin' ? '管理员' : '队员';
  return `已连接 · ${hubStore.state.name || '未命名'}（${roleLabel}）`;
}

export function isModalAlive(handle: ModalHandle | null | undefined): boolean {
  if (!handle) return false;
  return handle.mask ? handle.mask.isConnected : !handle.closed;
}

export function mountVueModal<TExpose = Record<string, unknown>>(
  component: Component,
  props: Record<string, unknown>,
  options: ModalOptions,
): { modalHandle: ModalHandle; vm: TExpose } {
  const host = el('div');
  const { instance: vm, unmount: cleanup } = mountVue<TExpose>(host, component, props);
  const modalHandle = modal({
    title: options.title,
    wide: options.wide,
    compact: options.compact,
    key: options.key,
    guard: options.guard,
    body: host,
    footer: options.footer,
    onClose: () => {
      cleanup();
      options.onClose?.();
    },
  }) as ModalHandle;
  if (modalHandle.body && !modalHandle.body.contains(host)) {
    cleanup();
  }
  return { modalHandle, vm };
}

export function nextSubmissionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '');
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function formatSyncTime(iso?: string | null): string {
  if (!iso) return '';
  const s = String(iso);
  const m = s.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  if (!m) return '';
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return m[1] === today ? m[2] : `${m[1].slice(5)} ${m[2]}`;
}

export function enhanceSelectsIn(root: ParentNode | null | undefined): void {
  if (!root || typeof window === 'undefined') return;
  const tidocSelect = (window as unknown as {
    TidocSelect?: { enhanceSelects?: (node: ParentNode) => unknown; prune?: () => void };
  }).TidocSelect;
  tidocSelect?.prune?.();
  tidocSelect?.enhanceSelects?.(root);
}

export function setButtonBusy(
  button: HTMLButtonElement | null | undefined,
  busy: boolean,
  busyLabel?: string,
): void {
  if (!button) return;
  const tidocUi = (window as unknown as {
    TidocUI?: { setBusy?: (btn: HTMLButtonElement, isBusy: boolean, label?: string) => void };
  }).TidocUI;
  if (tidocUi?.setBusy) {
    tidocUi.setBusy(button, busy, busyLabel);
    return;
  }
  if (busy) {
    if (button.dataset.uiIdleText == null) button.dataset.uiIdleText = button.textContent || '';
    button.disabled = true;
    button.classList.add('is-busy');
    button.setAttribute('aria-busy', 'true');
    if (busyLabel) button.textContent = busyLabel;
  } else {
    button.disabled = false;
    button.classList.remove('is-busy');
    button.removeAttribute('aria-busy');
    if (button.dataset.uiIdleText != null) {
      button.textContent = button.dataset.uiIdleText;
      delete button.dataset.uiIdleText;
    }
  }
}

export async function runWithBusyButton<T>(
  button: HTMLButtonElement | null | undefined,
  busyLabel: string,
  fn: () => Promise<T>,
): Promise<T> {
  const origText = button ? button.textContent : '';
  const origDisabled = button ? !!button.disabled : false;
  if (button) {
    setButtonBusy(button, true, busyLabel);
  }
  try {
    return await fn();
  } finally {
    if (button && (!('isConnected' in button) || button.isConnected)) {
      const tidocUi = (window as unknown as { TidocUI?: { setBusy?: unknown } }).TidocUI;
      setButtonBusy(button, false);
      if (!tidocUi?.setBusy) {
        button.textContent = origText;
      }
      button.disabled = origDisabled;
    }
  }
}

export async function copyTextToClipboard(
  text: string,
  toastFn: (msg: string, kind?: string) => void,
  {
    successMessage,
    failureMessage,
    failureKind = 'err',
  }: {
    successMessage: string;
    failureMessage: string;
    failureKind?: string;
  },
): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      toastFn(successMessage, 'ok');
      return true;
    }
  } catch {
    // 剪贴板 API 不可用时回退到隐藏输入框复制，避免把明文写进提示日志。
  }
  try {
    if (
      typeof document !== 'undefined'
      && typeof document.createElement === 'function'
      && document.body?.appendChild
      && typeof document.execCommand === 'function'
    ) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (ok) {
        toastFn(successMessage, 'ok');
        return true;
      }
    }
  } catch {
    // ignore fallback errors
  }
  toastFn(failureMessage, failureKind);
  return false;
}

export async function copySecretText(
  text: string,
  toastFn: (msg: string, kind?: string) => void,
  label = '个人登录码',
): Promise<boolean> {
  return copyTextToClipboard(text, toastFn, {
    successMessage: `已复制${label}`,
    failureMessage: '未能写入剪贴板，请直接选中行内登录码复制',
  });
}
