import { Api, type ApiRecord, type Entry } from '../api';
import { mountVue } from '../mount';
import { el, toast } from '../workspace/common';
import { mkBtn, modal } from '../workspace/modal';
import { refreshTagOptions } from '../workspace/startup';
import { batchState, entryState, filterState } from '../workspace/state';
import TagManageModal from './TagManageModal.vue';
import TagRenameModal from './TagRenameModal.vue';
import TagSelectionModal from './TagSelectionModal.vue';
import { asErrMessage, resolveSelectionIds } from './shared';
import type {
  BatchFlowCallbacks,
  BatchModalHandle,
  BatchSelectionArg,
  TagChoiceItem,
} from './types';

type TagRefreshCallbacks = Pick<BatchFlowCallbacks, 'loadBatches' | 'refreshEntries'>;

async function loadAllTags(): Promise<string[]> {
  try {
    batchState.allTags = await Api.listTags();
  } catch {
    batchState.allTags = [];
  }
  return batchState.allTags;
}

async function refreshAfterTagChange(callbacks: TagRefreshCallbacks): Promise<void> {
  await refreshTagOptions();
  await callbacks.refreshEntries();
  await callbacks.loadBatches();
}

export function buildTagChoices(
  entries: Entry[],
  ids: string[],
  allTags: string[],
): TagChoiceItem[] {
  const idSet = new Set(ids);
  const tagCounts = new Map<string, number>();
  for (const entry of entries) {
    if (!idSet.has(entry.id)) continue;
    for (const tag of entry.tags || []) {
      tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
    }
  }
  return allTags.map((tag) => ({
    tag,
    count: tagCounts.get(tag) || 0,
  }));
}

export async function runTagSelectionFlow(
  idsArg: BatchSelectionArg,
  callbacks: TagRefreshCallbacks,
): Promise<void> {
  const { ids } = resolveSelectionIds(idsArg);
  if (!ids.length) {
    toast('请先选择条目', 'err');
    return;
  }
  const allTags = await loadAllTags();
  const choices = buildTagChoices(entryState.entries, ids, allTags);

  const body = el('div') as HTMLElement;
  let dialog: BatchModalHandle;
  const mounted = mountVue<{ focus: () => void }>(body, TagSelectionModal, {
    choices,
    total: ids.length,
    onApply: async (rawTag: string, mode: 'add' | 'remove') => {
      const tag = (rawTag || '').trim();
      if (!tag) return;
      try {
        const res = (mode === 'remove'
          ? await Api.removeTag(ids, tag)
          : await Api.addTag(ids, tag)) as ApiRecord;
        await refreshAfterTagChange(callbacks);
        toast(
          mode === 'remove' ? `已从 ${res.changed} 条移除「${tag}」` : `已给 ${res.changed} 条打上「${tag}」`,
          'ok',
        );
        dialog.close();
      } catch (err) {
        toast(asErrMessage(err), 'err');
      }
    },
  });

  dialog = modal({
    title: `标签 · ${ids.length} 条`,
    body,
    onClose: () => mounted.unmount(),
    footer: [
      ...(allTags.length ? [mkBtn('管理标签', 'ghost', () => { dialog.close(); void runManageTagsFlow(callbacks); })] : []),
      mkBtn('关闭', 'ghost', () => dialog.close()),
    ],
  });
  setTimeout(() => mounted.instance.focus?.(), 20);
}

export async function runManageTagsFlow(callbacks: TagRefreshCallbacks): Promise<void> {
  const allTags = await loadAllTags();
  const body = el('div') as HTMLElement;
  let dialog: BatchModalHandle;

  const mounted = mountVue(body, TagManageModal, {
    tags: [...allTags],
    onRename: (tag: string) => {
      dialog.close();
      runRenameTagFlow(tag, callbacks);
    },
    onDelete: async (tag: string) => {
      if (!confirm(`从所有条目删除标签「${tag}」？`)) return;
      try {
        const res = (await Api.deleteTag(tag)) as ApiRecord;
        if (filterState.tagFilter === tag) filterState.tagFilter = '';
        dialog.close();
        await refreshAfterTagChange(callbacks);
        toast(`已从 ${res.changed} 条删除「${tag}」`, 'ok');
        void runManageTagsFlow(callbacks);
      } catch (err) {
        toast(asErrMessage(err), 'err');
      }
    },
  });

  dialog = modal({
    title: '管理标签',
    body,
    onClose: () => mounted.unmount(),
    footer: [mkBtn('关闭', 'ghost', () => dialog.close())],
  });
}

export function runRenameTagFlow(oldTag: string, callbacks: TagRefreshCallbacks): void {
  const body = el('div') as HTMLElement;
  const mounted = mountVue<{ getValue: () => string; focus: () => void }>(
    body,
    TagRenameModal,
    { oldTag },
  );

  const dialog = modal({
    title: '重命名标签',
    body,
    onClose: () => mounted.unmount(),
    footer: [
      mkBtn('取消', 'ghost', () => { dialog.close(); void runManageTagsFlow(callbacks); }),
      mkBtn('保存', 'primary', async () => {
        const newTag = mounted.instance.getValue().trim();
        if (!newTag || newTag === oldTag) return;
        try {
          const res = (await Api.renameTag(oldTag, newTag)) as ApiRecord;
          if (filterState.tagFilter === oldTag) filterState.tagFilter = newTag;
          dialog.close();
          await refreshAfterTagChange(callbacks);
          toast(`已更新 ${res.changed} 条`, 'ok');
          void runManageTagsFlow(callbacks);
        } catch (err) {
          toast(asErrMessage(err), 'err');
        }
      }),
    ],
  });
  setTimeout(() => mounted.instance.focus?.(), 20);
}
