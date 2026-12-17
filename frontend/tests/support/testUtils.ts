import { createApp, nextTick, toRaw, type App, type Component } from 'vue';
import type { Batch, Entry, EntryDetail, Profile } from '@/api';
import type { WorkspaceEntry } from '@/entries/types';
import { collapsedEntryGroups, entryCardNodes, entryCardOrder, entryCardPositions, entrySelectionGroups } from '@/workspace/common';
import { batchState, entryState, filterState, preferenceState, profileState, selectionState, updateState } from '@/workspace/state';
import { railwayBarState } from '@/railway/state';

export interface BridgeCallRecord {
  method: string;
  args: unknown[];
}

export type BridgeHandler = (...args: unknown[]) => unknown | Promise<unknown>;

export interface MockBridge {
  calls: BridgeCallRecord[];
  setHandlers(overrides: Record<string, BridgeHandler>): void;
  callsFor(method: string): BridgeCallRecord[];
}

const activeApps = new Set<App<Element>>();
let bridgeHandlers: Record<string, BridgeHandler> = {};
const bridgeCalls: BridgeCallRecord[] = [];

function ensureBridgeProxy(): void {
  if (window.pywebview?.api && typeof window.pywebview.api.list_profiles === 'function') return;
  const api = new Proxy({} as Record<string, (...args: unknown[]) => Promise<unknown>>, {
    get(_target, prop) {
      if (typeof prop !== 'string') return undefined;
      return async (...args: unknown[]) => {
        bridgeCalls.push({ method: prop, args });
        const handler = bridgeHandlers[prop];
        if (handler) {
          const data = await handler(...args);
          return { ok: true, data };
        }
        return { ok: true, data: defaultBridgeResult(prop) };
      };
    },
  });
  Object.defineProperty(window, 'pywebview', {
    value: { api },
    configurable: true,
    writable: true,
  });
}

function defaultBridgeResult(method: string): unknown {
  if (
    method === 'list_profiles' ||
    method === 'list_entries' ||
    method === 'list_batches' ||
    method === 'list_schemes' ||
    method === 'list_tags' ||
    method === 'list_title_profiles'
  ) {
    return [];
  }
  if (method === 'scope_filter_options' || method === 'railway_filter_options') {
    return {};
  }
  if (method === 'get_settings') {
    return {};
  }
  return {};
}

export function resetBridge(overrides: Record<string, BridgeHandler> = {}): MockBridge {
  bridgeHandlers = { ...overrides };
  bridgeCalls.length = 0;
  ensureBridgeProxy();
  return {
    calls: bridgeCalls,
    setHandlers(next: Record<string, BridgeHandler>) {
      bridgeHandlers = { ...bridgeHandlers, ...next };
    },
    callsFor(method: string) {
      return bridgeCalls.filter((item) => item.method === method);
    },
  };
}

export function resetDom(): { app: HTMLElement; modalRoot: HTMLElement; toastRoot: HTMLElement } {
  for (const app of activeApps) {
    app.unmount();
  }
  activeApps.clear();

  for (const ghost of document.querySelectorAll('.modal-mask.is-leaving')) {
    ghost.remove();
  }

  let app = document.getElementById('app');
  if (!app) {
    app = document.createElement('div');
    app.id = 'app';
    app.className = 'app';
    document.body.appendChild(app);
  }
  app.innerHTML = '';
  app.inert = false;

  let modalRoot = document.getElementById('modalRoot');
  if (!modalRoot) {
    modalRoot = document.createElement('div');
    modalRoot.id = 'modalRoot';
    document.body.appendChild(modalRoot);
  }
  modalRoot.innerHTML = '';

  let toastRoot = document.getElementById('toastRoot');
  if (!toastRoot) {
    toastRoot = document.createElement('div');
    toastRoot.id = 'toastRoot';
    toastRoot.className = 'toast-root';
    document.body.appendChild(toastRoot);
  }
  toastRoot.innerHTML = '';

  localStorage.clear();
  return { app, modalRoot, toastRoot };
}

// Keep the same reactive objects mounted components observe. Capture defaults before
// the first suite mutates them, including nested railway options and preferences.
const domains = [batchState, entryState, filterState, preferenceState, profileState, updateState, railwayBarState];
const defaults = domains.map(domain => structuredClone(toRaw(domain)));

export function resetWorkspaceState(): void {
  domains.forEach((domain, i) => Object.assign(domain, structuredClone(defaults[i])));
  selectionState.selected.clear();
  selectionState.lastSelectedId = null;
  selectionState.focusedEntryId = null;

  entryCardNodes.clear();
  entryCardOrder.length = 0;
  entryCardPositions.clear();
  entrySelectionGroups.clear();
  collapsedEntryGroups.clear();
}

export interface MountedComponent<TProps extends Record<string, unknown> = Record<string, unknown>> {
  host: HTMLElement;
  instance: ReturnType<App<Element>['mount']>;
  unmount(): void;
}

export function mountComponent<TProps extends Record<string, unknown> = Record<string, unknown>>(
  component: Component,
  props: TProps = {} as TProps,
  host?: HTMLElement,
): MountedComponent<TProps> {
  const target = host || document.createElement('div');
  if (!host) {
    document.getElementById('app')?.appendChild(target);
  }
  const app = createApp(component, props);
  activeApps.add(app);
  const instance = app.mount(target);
  const unmount = () => {
    if (!activeApps.has(app)) return;
    activeApps.delete(app);
    app.unmount();
    if (!host) target.remove();
  };
  return { host: target, instance, unmount };
}

export async function flush(turns = 2): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await nextTick();
    await Promise.resolve();
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  await nextTick();
}

export function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: 'p1',
    name: '林远',
    reviewer: '陈工',
    is_default: true,
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

export function makeEntry(overrides: Partial<WorkspaceEntry> = {}): Entry {
  const id = overrides.id || 'entry-1';
  return {
    id,
    profile_id: 'p1',
    invoice_type: 'general',
    invoice_no: '251100001',
    invoice_date: '2026-03-10',
    seller: '北理工机械加工厂',
    buyer_name: '北京理工大学',
    buyer_tax_id: '12100000400000001A',
    total: '150.00',
    status: 'partial',
    check_status: 'pass',
    check_messages: [],
    check_lines: [],
    check_open: [],
    fields: {
      paid_amount: { origin: '', current: '', modified: false, value_source: 'manual' },
      actual_item_name: { origin: '铝材加工', current: '铝材加工', modified: false, value_source: 'invoice' },
      notes: { origin: '', current: '', modified: false, value_source: 'manual' },
    },
    items: [],
    batches: [],
    tags: [],
    completeness: { ready: false, status: 'partial', missing: ['payment_screenshot'] },
    created_at: '2026-03-10 09:00:00',
    updated_at: '2026-03-10 09:00:00',
    ...overrides,
  } as unknown as Entry;
}

export function makeEntryDetail(overrides: Partial<EntryDetail> = {}): EntryDetail {
  const base = makeEntry(overrides);
  return {
    ...base,
    attachments: [],
    history: [],
    ...overrides,
  } as EntryDetail;
}

export function makeBatch(overrides: Partial<Batch> = {}): Batch {
  return {
    id: 'batch-1',
    name: '3 月第一批',
    note: '',
    archived: false,
    reimbursement_stage: 'organizing',
    reimbursement_date: '',
    created_at: '2026-03-01 00:00:00',
    stats: { count: 0, total: '0', incomplete: 0, by_person: [], by_title: {} },
    ...overrides,
  } as Batch;
}

export type { WorkspaceEntry };
