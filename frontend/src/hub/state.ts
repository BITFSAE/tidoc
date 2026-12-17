import { reactive } from 'vue';
import type {
  BatchBarSnapshot,
  HubBatchLink,
  HubSettingsState,
  HubSyncReport,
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
  batchBar: {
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
  },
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

export async function copySecretText(
  text: string,
  toastFn: (msg: string, kind?: string) => void,
  label = '个人登录码',
): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      toastFn(`已复制${label}`, 'ok');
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
        toastFn(`已复制${label}`, 'ok');
        return true;
      }
    }
  } catch {
    // ignore fallback errors
  }
  toastFn('未能写入剪贴板，请直接选中行内登录码复制', 'err');
  return false;
}
