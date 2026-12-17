import { Api } from '../api';
import {
  el,
  mkBtn,
  modal,
  TITLE_CLASS,
  TITLE_SHORT,
} from '../app';
import { preferenceState, profileState } from '../workspace/state';
import { mountVue } from '../mount';
import OperationDialog from './OperationDialog.vue';
import {
  payeeModes as computePayeeModes,
  reviewerRequiredFor,
  titleColors,
  usesPayee as computeUsesPayee,
} from './logic';
import type { SchemeDefinition, SchemeRecord } from './types';

let schemes: SchemeRecord[] = [];
let current: SchemeRecord | null = null;

export function getSchemes(): SchemeRecord[] {
  return schemes;
}

export function getCurrentScheme(): SchemeRecord | null {
  return current;
}

export function settings(): Record<string, unknown> {
  return current?.definition?.effective_settings || {};
}

export function reviewerRequired(): boolean {
  return reviewerRequiredFor(settings());
}

export function payeeModes(
  definition: SchemeDefinition | undefined = current?.definition,
): Set<string> {
  return computePayeeModes(definition);
}

export function usesPayee(
  definition: SchemeDefinition | undefined = current?.definition,
): boolean {
  return computeUsesPayee(definition);
}

export async function operation<T>(message: string, action: (id: string) => Promise<T>): Promise<T> {
  const id =
    typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : Date.now().toString(16) + Math.random().toString(16).slice(2);
  const body = el('div');
  body.setAttribute('aria-busy', 'true');
  const mounted = mountVue<{ setStatus: (text: string) => void }>(body, OperationDialog, {
    initialMessage: message,
  });

  let settled = false;
  let polling = false;
  const cancel = mkBtn('取消操作', 'ghost', async () => {
    cancel.disabled = true;
    mounted.instance.setStatus('正在取消，等待当前步骤完成…');
    await Api.cancelAdapterOperation(id);
  });
  const dialog = modal({
    title: message,
    body,
    footer: [cancel],
    onClose: () => {
      mounted.unmount();
      if (!settled) Api.cancelAdapterOperation(id).catch(() => {});
    },
  });
  const timer = window.setInterval(async () => {
    if (polling || settled) return;
    polling = true;
    try {
      const state = await Api.adapterOperationStatus(id);
      if (state && !cancel.disabled) {
        mounted.instance.setStatus(
          (state.message || message) + (state.total ? ` ${state.completed}/${state.total}` : ''),
        );
      }
    } catch {
      // ignore transient polling failure
    } finally {
      polling = false;
    }
  }, 400);
  try {
    return await action(id);
  } finally {
    settled = true;
    clearInterval(timer);
    dialog.close();
  }
}

export async function refresh(): Promise<void> {
  schemes = await Api.listSchemes();
  current = schemes.find((s) => s.is_default) || schemes[0] || null;
  profileState.schemes = schemes;
  profileState.scheme = current;
  profileState.titleProfiles = current?.definition?.scheme?.titles || [];
  for (const key of Object.keys(TITLE_CLASS)) delete TITLE_CLASS[key];
  for (const key of Object.keys(TITLE_SHORT)) delete TITLE_SHORT[key];
  const colors = titleColors(profileState.titleProfiles);
  profileState.titleProfiles.forEach((title, index) => {
    TITLE_CLASS[title.name] = `title-${colors[index]}`;
    TITLE_SHORT[title.name] = title.short_name || title.name;
  });
  preferenceState.defaultPaidToInvoice = Boolean(settings()['entry.default_paid_to_invoice']);
  preferenceState.defaultEntryTitle =
    profileState.titleProfiles.find((t) => t.id === settings()['entry.default_title_id'])?.name || '';
  preferenceState.materialRequirements = await Api.materialRequirements();
  const paymentAi = await Api.paymentAiSettings();
  preferenceState.paymentAiEnabled = Boolean(paymentAi.enabled && paymentAi.available);
  preferenceState.paymentAiAvailable = Boolean(paymentAi.available);
}
