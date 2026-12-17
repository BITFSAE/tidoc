import { Api } from '../api';
import { el, mkBtn, modal, openOnce, toast } from '../app';
import { mountVue } from '../mount';
import ExportJobsDialog from './ExportJobsDialog.vue';
import PrintDialog from './PrintDialog.vue';
import { editFields, payees } from './entryFlows';
import { errorMessage } from './logic';
import type { ModalApi, SchemeRecord } from './types';

export function print(ids: string[]): Promise<unknown> | undefined {
  if (!ids?.length) {
    toast('请先选择条目', 'err');
    return undefined;
  }
  return openOnce('print', (pending) => printDialog(ids, pending), '打印导出', { wide: true });
}

async function printDialog(ids: string[], pending: ModalApi): Promise<void> {
  try {
    const [entries, initialPeople, component] = await Promise.all([
      Promise.all(ids.map((id) => Api.getEntry(id))),
      Api.listPayees(),
      Api.printComponentStatus(),
    ]);
    const schemeIds = [
      ...new Set(
        entries
          .filter((e) => Boolean(e.adapter?.definition && e.scheme_id))
          .map((e) => e.scheme_id as string),
      ),
    ];
    const liveSchemes = new Map<string, SchemeRecord>(
      await Promise.all(
        schemeIds.map(async (id): Promise<[string, SchemeRecord]> => [id, await Api.schemeDetails(id)]),
      ),
    );
    if (!pending.mask.isConnected) return;

    const body = el('div', 'settings-shell export-dialog');
    const note = el('span', 'modal-foot-note');
    let m: ModalApi | null = null;

    const cancel = mkBtn('取消', 'ghost', () => mounted.instance.handleCancel());
    const run = mkBtn('生成', 'primary', () => mounted.instance.handleRun());

    const mounted = mountVue<{
      handleRun: () => Promise<void>;
      handleCancel: () => Promise<void>;
      cleanup: () => void;
    }>(body, PrintDialog, {
      ids,
      entries,
      initialPeople,
      component,
      liveSchemes,
      hostEl: body,
      getModal: () => m,
      onSyncFooter: ({
        noteText,
        runDisabled,
        runText,
        cancelDisabled,
        cancelText,
      }: {
        noteText: string;
        runDisabled: boolean;
        runText: string;
        cancelDisabled: boolean;
        cancelText: string;
      }) => {
        note.textContent = noteText;
        run.disabled = runDisabled;
        run.textContent = runText;
        cancel.disabled = cancelDisabled;
        cancel.textContent = cancelText;
      },
      onOpenPayees: (sid: string | undefined, onClose: () => Promise<void>) => payees(sid, onClose),
      onEditFields: (scope: string, ownerId: string, sid: string, rev: string) =>
        editFields(scope, ownerId, sid, rev),
      onOpenJobs: (focusId: string | null) => jobs(focusId),
    });

    if (!pending.mask.isConnected) {
      mounted.unmount();
      return;
    }

    m = modal({
      title: '打印导出',
      subhead: `已选 ${entries.length} 个条目`,
      key: 'print',
      replace: pending.mask,
      wide: true,
      body,
      footer: [note, cancel, run],
      onClose: () => {
        mounted.instance.cleanup();
        mounted.unmount();
      },
    });
    if (!run.disabled) run.focus({ preventScroll: true });
  } catch (e) {
    if (pending.mask.isConnected) toast(errorMessage(e), 'err');
  }
}

export function jobs(focusId: string | null = null): Promise<unknown> {
  return openOnce('export-jobs', (pending) => jobsPage(focusId, pending), '导出记录', {
    wide: true,
  });
}

async function jobsPage(focusId: string | null = null, pending: ModalApi): Promise<void> {
  const records = await Api.listExportJobs();
  if (!pending.mask.isConnected) return;
  const body = el('div', 'settings-shell');
  let m: ModalApi;
  const mounted = mountVue(body, ExportJobsDialog, {
    records,
    focusId,
    hostEl: body,
    onCloseModal: () => m.close(),
    onReopenJobs: (id: string | null) => jobs(id),
  });
  m = modal({
    title: '导出记录',
    key: 'export-jobs',
    replace: pending.mask,
    wide: true,
    body,
    footer: [mkBtn('完成', 'primary', () => m.close())],
    onClose: () => mounted.unmount(),
  });
}
