<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue';
import {
  attachTypeLabel,
  baseName,
  enhanceNativeSelects,
  fmtMoney,
  openEntryDetail,
  openUpdateDialog,
  State,
  toast,
} from '../app';
import BindleMergePanel from './BindleMergePanel.vue';
import {
  bindleBatchOptionLabel,
  BindlePreview,
  sortBindleBatches,
} from './helpers';
import type {
  BindleBatchRecord,
  BindleEntry,
  BindleImportOptions,
  BindleImportPreviewOptions,
  BindleInspection,
  BindlePreviewActions,
  BindlePreviewFooterState,
  BindleProfile,
  BindleProfileMappingPreview,
  BindleTargetResult,
  CollectedBindleImport,
  EntryBatchOverride,
  MaterialRole,
} from './types';

const props = defineProps<{
  path: string;
  insp: BindleInspection;
  options: BindleImportPreviewOptions;
  batches: BindleBatchRecord[];
  tags: string[];
  entryMaterialRoles: Record<number, MaterialRole[]>;
  schemeChooserHtml: string;
  sourceScheme: string | null;
  onFooterUpdate: (state: BindlePreviewFooterState) => void;
  onChangeScheme: (schemeId: string, resetSelect: () => void) => Promise<void>;
  onRegisterActions: (actions: BindlePreviewActions) => void;
}>();

const fallbackProfile = (
  State.currentProfileId ? State.profileById[State.currentProfileId] : undefined
) as { name?: string; reviewer?: string } | undefined;
const entries = props.insp.entries || [];
const packageProfiles = BindlePreview.profiles(props.insp, fallbackProfile);
const profileBySourceId = new Map<string, BindleProfile>(
  packageProfiles.map((p) => [p.sourceId, p]),
);
const targetBatches = sortBindleBatches(props.batches);
const activeBatches = targetBatches.filter((batch) => !batch.archived);

const preset = props.options.defaults || null;
const presetBatchValid = Boolean(
  preset?.batchMode === 'existing' &&
    targetBatches.some((batch) => batch.id === preset.batchId),
);
const defaultBatchMode: 'none' | 'existing' | 'new' =
  preset?.batchMode === 'none'
    ? 'none'
    : preset?.batchMode === 'new'
      ? 'new'
      : presetBatchValid
        ? 'existing'
        : activeBatches.length
          ? 'existing'
          : 'new';
const initialBatchTarget = presetBatchValid
  ? preset!.batchId || ''
  : targetBatches[0]?.id || '';
const suggestedBatchName =
  (preset?.batchMode === 'new' && String(preset.batchName || '').trim()) ||
  props.options.suggestedBatchName ||
  (baseName(props.path) || '').replace(/\.tidoc$/i, '').trim();
const initialMoveExisting = Boolean(preset?.moveExisting && defaultBatchMode !== 'none');
const initialTag = String(preset?.tag || '').trim();
const sourceLabel = props.options.sourceLabel || baseName(props.path);
const sourceBanner = props.options.sourceBanner || '';
const comparisonLabel = props.options.comparisonLabel || '包内';
const recognitionSummary = BindlePreview.recognitionSummary(entries);
const hasNewerRecognition = entries.some(
  (entry) => entry.invoice_recognition_state === 'newer',
);
const hasAnyExisting = entries.some((entry) => BindlePreview.isExisting(entry));
const hasMixedExistingAndNew =
  entries.some((entry) => !BindlePreview.isExisting(entry)) && hasAnyExisting;
const attachmentCount = entries.reduce(
  (sum, entry) => sum + (entry.attachments || []).length,
  0,
);
const conflictEntryCount = entries.filter(
  (entry) => entry.import_action === 'conflict',
).length;

const identities = props.insp.profile_mapping_preview || {};
function ambiguousIdentity(sourceId: string): BindleProfileMappingPreview | null {
  const identity = identities[sourceId];
  return identity && identity.status === 'ambiguous' ? identity : null;
}

const profilesOpen = ref<boolean>(
  packageProfiles.some((p) => ambiguousIdentity(p.sourceId) !== null),
);
const allowTampered = ref<boolean>(false);
const tamperedCheckRef = ref<HTMLInputElement | null>(null);
const reviewBoxRef = ref<HTMLElement | null>(null);
const batchSelectRef = ref<HTMLSelectElement | null>(null);
const newBatchInputRef = ref<HTMLInputElement | null>(null);
const schemeWrapRef = ref<HTMLElement | null>(null);
let schemeSelectEl: HTMLSelectElement | null = null;

const selectedFlags = ref<boolean[]>(entries.map(() => true));

const initialProfileOverrides: Record<string, { name: string; reviewer: string }> = {};
const initialProfileMappings: Record<string, string> = {};
for (const profile of packageProfiles) {
  initialProfileOverrides[profile.sourceId] = {
    name: profile.name || '',
    reviewer: profile.reviewer || '',
  };
  if (ambiguousIdentity(profile.sourceId)) {
    initialProfileMappings[profile.sourceId] = '';
  }
}
const profileOverrides = reactive(initialProfileOverrides);
const profileMappings = reactive(initialProfileMappings);

const initialMergeDecisions: Record<number, Record<string, string>> = {};
const initialRoleMappings: Record<number, Record<string, string>> = {};
entries.forEach((entry, idx) => {
  if (entry.merge_preview?.items?.length) {
    initialMergeDecisions[idx] = BindlePreview.defaultDecisions(entry);
  }
  const explicit = entry.role_mapping_preview?.requires_explicit_mapping;
  if (explicit?.length) {
    const map: Record<string, string> = {};
    for (const role of explicit) map[role] = '';
    initialRoleMappings[idx] = map;
  }
});
const mergeDecisionsByEntry = reactive(initialMergeDecisions);
const roleMappings = reactive(initialRoleMappings);

const batchMode = ref<'none' | 'existing' | 'new'>(defaultBatchMode);
const batchId = ref<string>(initialBatchTarget);
const newBatchName = ref<string>(suggestedBatchName);
const moveExisting = ref<boolean>(initialMoveExisting);
const tag = ref<string>(initialTag);
const activeFilter = ref<'all' | 'new' | 'conflict' | 'merge' | 'unchanged'>('all');
const searchQuery = ref<string>('');
const expandedMergeSet = ref<Set<number>>(new Set());
const expandedOverrideIndex = ref<number | null>(null);
const entryOverrides = reactive(
  entries.map(() => ({ value: 'default', newBatchName: '' })),
);
const reviewing = ref<boolean>(false);

const mergePanelRefs = new Map<number, InstanceType<typeof BindleMergePanel>>();
const compareBtnRefs = new Map<number, HTMLButtonElement>();
const adjustBtnRefs = new Map<number, HTMLButtonElement>();
const overridePanelRefs = new Map<number, HTMLElement>();
const overrideSelectRefs = new Map<number, HTMLSelectElement>();
const overrideNewBatchRefs = new Map<number, HTMLInputElement>();

function setMergePanelRef(idx: number, instance: unknown): void {
  if (instance) mergePanelRefs.set(idx, instance as InstanceType<typeof BindleMergePanel>);
  else mergePanelRefs.delete(idx);
}
function setCompareBtnRef(idx: number, el: unknown): void {
  if (el instanceof HTMLButtonElement) compareBtnRefs.set(idx, el);
  else compareBtnRefs.delete(idx);
}
function setAdjustBtnRef(idx: number, el: unknown): void {
  if (el instanceof HTMLButtonElement) adjustBtnRefs.set(idx, el);
  else adjustBtnRefs.delete(idx);
}
function setOverridePanelRef(idx: number, el: unknown): void {
  if (el instanceof HTMLElement) overridePanelRefs.set(idx, el);
  else overridePanelRefs.delete(idx);
}
function setOverrideSelectRef(idx: number, el: unknown): void {
  if (el instanceof HTMLSelectElement) overrideSelectRefs.set(idx, el);
  else overrideSelectRefs.delete(idx);
}
function setOverrideNewBatchRef(idx: number, el: unknown): void {
  if (el instanceof HTMLInputElement) overrideNewBatchRefs.set(idx, el);
  else overrideNewBatchRefs.delete(idx);
}

const filterButtons = computed(() => [
  { key: 'all' as const, label: '全部', count: entries.length },
  {
    key: 'new' as const,
    label: '新增',
    count: entries.filter((e) => !BindlePreview.isExisting(e)).length,
  },
  ...(entries.some((e) => e.import_action === 'conflict')
    ? [
        {
          key: 'conflict' as const,
          label: '已有·待确认',
          count: entries.filter((e) => e.import_action === 'conflict').length,
        },
      ]
    : []),
  {
    key: 'merge' as const,
    label: '已有·可更新',
    count: entries.filter((e) => e.import_action === 'merge').length,
  },
  {
    key: 'unchanged' as const,
    label: '已有·无变化',
    count: entries.filter((e) => e.import_action === 'unchanged').length,
  },
]);

function profileKeyOf(entry: BindleEntry): string {
  return entry.profile_id || '__fallback__';
}

function ownerText(entryIndex: number): string {
  const entry = entries[entryIndex];
  const key = profileKeyOf(entry);
  const isExisting = BindlePreview.isExisting(entry);
  if (isExisting && entry.existing_profile?.id) {
    return `${entry.existing_profile.name || entry.profile_name || '未填写'} · ${entry.existing_profile.reviewer || entry.reviewer || '未填写'}`;
  }
  const override = profileOverrides[key];
  if (!isExisting && override) {
    return `${override.name.trim() || '未填写'} · ${override.reviewer.trim() || '未填写'}`;
  }
  const profile = profileBySourceId.get(key);
  return `${profile?.name || entry.profile_name || '未填写'} · ${profile?.reviewer || entry.reviewer || '未填写'}`;
}

function actionDetailText(entry: BindleEntry): string {
  const reviewLabel = entry.hub_review_changed
    ? props.options.entryReviewLabel?.(entry)
    : undefined;
  const changeDetail =
    entry.import_action === 'merge' || entry.import_action === 'conflict'
      ? [...(entry.merge_preview?.labels || []), reviewLabel]
          .filter(Boolean)
          .join('、')
      : entry.import_action === 'unchanged'
        ? ''
        : `材料 ${(entry.attachments || []).length} 份`;
  return [changeDetail, BindlePreview.recognitionLabel(entry)]
    .filter(Boolean)
    .join(' · ');
}

function targetFor(entryIndex: number): BindleTargetResult {
  const entry = entries[entryIndex];
  const ov = entryOverrides[entryIndex];
  const target = BindlePreview.target(
    entry,
    ov.value,
    ov.newBatchName,
    batchMode.value,
    batchId.value,
    newBatchName.value,
    moveExisting.value && batchMode.value !== 'none',
  );
  if (target.mode === 'existing') {
    const batch = targetBatches.find((item) => item.id === target.id);
    target.label = batch
      ? `${batch.name}${batch.archived ? '（已归档）' : ''}`
      : '待选择批次';
    target.archived = Boolean(batch?.archived);
  } else if (target.mode === 'keep') {
    target.archived = (entry.existing_batches || []).some(
      (batch) => batch.archived,
    );
  } else if (target.mode === 'new') {
    target.label = `${target.label || ''}（新建）`;
  }
  const currentBatches = entry.existing_batches || [];
  target.unchanged =
    BindlePreview.isExisting(entry) &&
    ((target.mode === 'existing' &&
      currentBatches.length === 1 &&
      currentBatches[0].id === target.id) ||
      (target.mode === 'none' && !currentBatches.length));
  return target;
}

function locationSummaryText(entryIndex: number): string {
  const entry = entries[entryIndex];
  const target = targetFor(entryIndex);
  if (target.mode === 'keep' || target.unchanged) {
    return `保留 · ${target.label}`;
  }
  if (BindlePreview.isExisting(entry)) {
    return `${BindlePreview.batchNames(entry)} → ${target.label}`;
  }
  return `导入到 · ${target.label}`;
}

function isEntryVisible(entryIndex: number): boolean {
  const entry = entries[entryIndex];
  const actionKey = entry.import_action || 'new';
  if (activeFilter.value !== 'all' && actionKey !== activeFilter.value) {
    return false;
  }
  const query = searchQuery.value.trim().toLocaleLowerCase();
  if (!query) return true;
  const key = profileKeyOf(entry);
  const profile = profileBySourceId.get(key);
  const haystack = [
    entry.invoice_no,
    entry.seller,
    entry.title,
    profile?.name,
    profile?.reviewer,
    ownerText(entryIndex),
    BindlePreview.batchNames(entry),
  ]
    .join(' ')
    .toLocaleLowerCase();
  return haystack.includes(query);
}

const visibleIndexes = computed(() => {
  const out: number[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    if (isEntryVisible(i)) out.push(i);
  }
  return out;
});

const selectedCount = computed(
  () => selectedFlags.value.filter(Boolean).length,
);

const allEntriesSelected = computed(
  () => selectedCount.value > 0 && selectedCount.value === entries.length,
);
const someEntriesSelected = computed(
  () => selectedCount.value > 0 && selectedCount.value < entries.length,
);

const selectedVisibleCount = computed(
  () => visibleIndexes.value.filter((i) => selectedFlags.value[i]).length,
);
const allVisibleSelected = computed(
  () =>
    visibleIndexes.value.length > 0 &&
    selectedVisibleCount.value === visibleIndexes.value.length,
);
const someVisibleSelected = computed(
  () =>
    selectedVisibleCount.value > 0 &&
    selectedVisibleCount.value < visibleIndexes.value.length,
);

const selectionCountText = computed(() => {
  const hiddenSelected = selectedCount.value - selectedVisibleCount.value;
  return `已选 ${selectedCount.value} / ${entries.length}${hiddenSelected ? `（筛选外 ${hiddenSelected} 条）` : ''}`;
});

function profileStats(sourceId: string) {
  let total = 0;
  let selected = 0;
  let hasSelectedNew = false;
  entries.forEach((entry, idx) => {
    if (profileKeyOf(entry) !== sourceId) return;
    total += 1;
    if (selectedFlags.value[idx]) {
      selected += 1;
      if (!BindlePreview.isExisting(entry)) hasSelectedNew = true;
    }
  });
  return {
    total,
    selectedCount: selected,
    allSelected: selected > 0 && selected === total,
    someSelected: selected > 0 && selected < total,
    hasSelectedNew,
    countLabel:
      selected > 0 && selected < total ? `${selected} / ${total}` : `${total} 条`,
  };
}

const profileSummaryText = computed(() => {
  if (selectedCount.value === entries.length) {
    return `全部 ${packageProfiles.length} 位`;
  }
  const selectedProfiles = packageProfiles.filter(
    (p) => profileStats(p.sourceId).selectedCount > 0,
  ).length;
  return `已选 ${selectedProfiles} / ${packageProfiles.length} 位`;
});

function toggleAllEntries(event: Event): void {
  const checked = (event.target as HTMLInputElement).checked;
  selectedFlags.value = entries.map(() => checked);
}

function toggleProfile(sourceId: string, event: Event): void {
  const checked = (event.target as HTMLInputElement).checked;
  const next = [...selectedFlags.value];
  entries.forEach((entry, idx) => {
    if (profileKeyOf(entry) === sourceId) next[idx] = checked;
  });
  selectedFlags.value = next;
}

function toggleVisibleEntries(event: Event): void {
  const checked = (event.target as HTMLInputElement).checked;
  const visible = new Set(visibleIndexes.value);
  selectedFlags.value = selectedFlags.value.map((prev, idx) =>
    visible.has(idx) ? checked : prev,
  );
}

function selectOnlyVisible(): void {
  const visible = new Set(visibleIndexes.value);
  selectedFlags.value = entries.map((_, idx) => visible.has(idx));
}

function clearEntrySelection(): void {
  selectedFlags.value = entries.map(() => false);
}

function hasMergeItems(entry: BindleEntry): boolean {
  return Boolean(
    BindlePreview.isExisting(entry) && entry.merge_preview?.items?.length,
  );
}

function compareLabel(entry: BindleEntry, idx: number): string {
  if (expandedMergeSet.value.has(idx)) return '收起对比';
  const conflictCount = Number(entry.merge_preview?.conflict_count || 0);
  return conflictCount ? `对比（${conflictCount}）` : '对比';
}

function toggleCompare(idx: number): void {
  const next = new Set(expandedMergeSet.value);
  const opening = !next.has(idx);
  const wasFocusedInside =
    !opening && Boolean(mergePanelRefs.get(idx)?.containsActiveElement());
  if (opening) next.add(idx);
  else next.delete(idx);
  expandedMergeSet.value = next;
  if (!opening && wasFocusedInside) {
    nextTick(() => compareBtnRefs.get(idx)?.focus());
  }
}

function viewExistingEntry(entry: BindleEntry): void {
  if (!entry.existing_entry_id) return;
  openEntryDetail(entry.existing_entry_id).catch((error: Error) =>
    toast(error.message, 'err'),
  );
}

function toggleAdjust(idx: number): void {
  const opening = expandedOverrideIndex.value !== idx;
  const prevIdx = expandedOverrideIndex.value;
  // 收起面板时如果焦点还在里面，收起后把焦点放回该行的「设置」，不要落回页面。
  const focusedPrev =
    prevIdx !== null &&
    Boolean(overridePanelRefs.get(prevIdx)?.contains(document.activeElement));
  expandedOverrideIndex.value = opening ? idx : null;
  if (focusedPrev && prevIdx !== null && expandedOverrideIndex.value !== prevIdx) {
    nextTick(() => adjustBtnRefs.get(prevIdx)?.focus());
  }
  if (opening) {
    nextTick(() => {
      const sel = overrideSelectRefs.get(idx);
      if (sel) enhanceNativeSelects(sel);
    });
  }
}

function onEntryBatchChange(idx: number): void {
  if (entryOverrides[idx].value === 'new') {
    nextTick(() => overrideNewBatchRefs.get(idx)?.focus());
  }
}

function resetEntryOverride(idx: number): void {
  entryOverrides[idx].value = 'default';
  entryOverrides[idx].newBatchName = '';
}

function updateDecision(entryIndex: number, key: string, value: string): void {
  if (!mergeDecisionsByEntry[entryIndex]) {
    mergeDecisionsByEntry[entryIndex] = {};
  }
  mergeDecisionsByEntry[entryIndex][key] = value;
}

function applyBulkConflictPreset(mode: 'incoming' | 'local'): void {
  let changedCount = 0;
  let skippedArchived = 0;
  entries.forEach((entry, idx) => {
    const plan = entry.merge_preview;
    if (!plan?.items?.length) return;
    const map =
      mergeDecisionsByEntry[idx] || BindlePreview.defaultDecisions(entry);
    for (const item of plan.items) {
      if (item.status !== 'conflict') continue;
      if (mode === 'incoming' && plan.archived) {
        skippedArchived += 1;
        continue;
      }
      const nextVal =
        mode === 'incoming' ? BindlePreview.incomingChoiceFor(item) : 'keep_local';
      map[item.key] = nextVal;
      changedCount += 1;
    }
    mergeDecisionsByEntry[idx] = map;
  });
  if (mode === 'incoming' && !changedCount && skippedArchived) {
    toast(
      '全部待确认项均位于已归档批次，已默认保留本机；如需修改请展开「对比」逐项确认',
      'ok',
    );
  } else if (mode === 'incoming' && skippedArchived) {
    toast(
      `已将 ${changedCount} 项非归档待确认项设为优先采用包内；${skippedArchived} 项位于已归档批次仍保留本机`,
      'ok',
    );
  } else {
    toast(
      mode === 'incoming'
        ? '待确认项已全部设为优先采用包内'
        : '待确认项已全部设为保留本机',
      'ok',
    );
  }
}

function explicitRoles(entryIndex: number): string[] {
  return (
    entries[entryIndex].role_mapping_preview?.requires_explicit_mapping || []
  );
}

function availableMaterialRoles(entryIndex: number): MaterialRole[] {
  const roles = props.entryMaterialRoles[entryIndex] || [];
  return roles.filter((r) => r.id !== 'invoice');
}

function entryNotes(entry: BindleEntry): string {
  const notes: string[] = [];
  if (entry.adapter_compatibility?.missing_capabilities?.length) {
    notes.push('来源方案有未支持的规则，请保留原资料并核对本机要求。');
  }
  if (entry.extension_merge_preview?.skipped) {
    notes.push('部分附加信息无法对应，保留本机值及外部历史信息。');
  }
  return notes.join(' ');
}

const reviewSummary = computed(() => {
  const counts: Record<string, number> = {
    new: 0,
    merge: 0,
    conflict: 0,
    unchanged: 0,
  };
  const destinations = new Map<string, number>();
  let keep = 0;
  let intoArchived = 0;
  let addTotal = 0;
  let replaceTotal = 0;
  let updateTotal = 0;
  let remainingConflicts = 0;
  let archivedModified = 0;

  entries.forEach((entry, idx) => {
    if (!selectedFlags.value[idx]) return;
    const actionKey = entry.import_action || 'new';
    counts[actionKey] = (counts[actionKey] || 0) + 1;
    if (mergeDecisionsByEntry[idx]) {
      const stats = BindlePreview.summarizeDecisions(
        entry,
        mergeDecisionsByEntry[idx],
      );
      addTotal += stats.addCount;
      replaceTotal += stats.replaceCount;
      updateTotal += stats.updateCount;
      remainingConflicts += stats.remainingConflicts;
      if (
        entry.merge_preview?.archived &&
        (stats.addCount || stats.replaceCount || stats.updateCount)
      ) {
        archivedModified += 1;
      }
    }
    const target = targetFor(idx);
    if (target.mode === 'keep' || target.unchanged) {
      keep += 1;
    } else {
      const label = target.label || '';
      destinations.set(label, (destinations.get(label) || 0) + 1);
    }
    if (target.archived) intoArchived += 1;
  });

  const actions = (
    [
      ['new', '新增'],
      ['merge', '已有可更新'],
      ['conflict', '已有待确认'],
      ['unchanged', '已有无变化'],
    ] as const
  )
    .filter(([key]) => counts[key])
    .map(([key, label]) => `${label} ${counts[key]} 条`)
    .join('，');

  const detailBits = [
    addTotal ? `补充 ${addTotal} 处` : '',
    replaceTotal ? `替换材料 ${replaceTotal} 处` : '',
    updateTotal ? `更新字段 ${updateTotal} 处` : '',
    remainingConflicts ? `保留本机冲突项 ${remainingConflicts} 处` : '',
  ]
    .filter(Boolean)
    .join('、');

  const locations = [
    keep ? `保留原批次 ${keep} 条` : '',
    ...[...destinations].map(
      ([label, count]) =>
        `${label === '未进批次' ? '未进批次' : `进入「${label}」`} ${count} 条`,
    ),
  ]
    .filter(Boolean)
    .join('；');

  return {
    actions,
    detailBits,
    locations,
    archivedModified,
    intoArchived,
  };
});

// 校验输入并整理导入参数；有问题时提示并返回 null。
function collectImport(): CollectedBindleImport | null {
  const selectedIndexes: number[] = [];
  const selectedProfileIds = new Set<string>();
  entries.forEach((entry, idx) => {
    if (!selectedFlags.value[idx]) return;
    selectedIndexes.push(idx);
    selectedProfileIds.add(profileKeyOf(entry));
  });
  if (!selectedIndexes.length) {
    toast('请选择要导入的条目', 'err');
    return null;
  }
  const tamperedEl = tamperedCheckRef.value;
  if (tamperedEl && !tamperedEl.checked) {
    toast('请确认完整性异常后再导入', 'err');
    return null;
  }
  const collectedOverrides: Record<string, { name: string; reviewer: string }> = {};
  let invalidProfile = false;
  for (const profile of packageProfiles) {
    if (!selectedProfileIds.has(profile.sourceId)) continue;
    const ov = profileOverrides[profile.sourceId];
    const name = ov.name.trim();
    const reviewer = ov.reviewer.trim();
    if (
      !name &&
      selectedIndexes.some(
        (idx) =>
          profileKeyOf(entries[idx]) === profile.sourceId &&
          !BindlePreview.isExisting(entries[idx]),
      )
    ) {
      invalidProfile = true;
    }
    collectedOverrides[profile.sourceId] = { name, reviewer };
  }
  if (invalidProfile) {
    profilesOpen.value = true;
    toast('请填写报账人姓名', 'err');
    return null;
  }
  const missingMapping = packageProfiles.find((profile) => {
    if (!ambiguousIdentity(profile.sourceId)) return false;
    if (profileMappings[profile.sourceId]) return false;
    return selectedIndexes.some(
      (idx) =>
        profileKeyOf(entries[idx]) === profile.sourceId &&
        !BindlePreview.isExisting(entries[idx]),
    );
  });
  if (missingMapping) {
    profilesOpen.value = true;
    toast('请选择对应的本机报账人', 'err');
    return null;
  }

  const trimmedTag = tag.value.trim();
  const selectedBatchMode = batchMode.value;
  const chosenBatchId = selectedBatchMode === 'existing' ? batchId.value : '';
  const chosenBatchName =
    selectedBatchMode === 'new' ? newBatchName.value.trim() : '';
  const usesGlobalBatch = selectedIndexes.some(
    (idx) =>
      entryOverrides[idx].value === 'default' &&
      (!BindlePreview.isExisting(entries[idx]) || moveExisting.value),
  );
  if (usesGlobalBatch && selectedBatchMode === 'existing' && !chosenBatchId) {
    toast('请选择报账批次', 'err');
    return null;
  }
  if (usesGlobalBatch && selectedBatchMode === 'new' && !chosenBatchName) {
    toast('请填写新批次名称', 'err');
    return null;
  }

  const entryBatchOverrides: Record<string, EntryBatchOverride> = {};
  let invalidEntryBatch = false;
  for (const idx of selectedIndexes) {
    const ov = entryOverrides[idx];
    const mode = ov.value;
    if (mode === 'none' || mode === 'keep') {
      entryBatchOverrides[String(idx)] = { mode };
    } else if (mode.startsWith('batch:')) {
      entryBatchOverrides[String(idx)] = {
        mode: 'existing',
        batch_id: mode.slice('batch:'.length),
      };
    } else if (mode === 'new') {
      const individualBatchName = ov.newBatchName.trim();
      if (!individualBatchName) invalidEntryBatch = true;
      entryBatchOverrides[String(idx)] = {
        mode: 'new',
        batch_name: individualBatchName,
      };
    }
  }
  if (invalidEntryBatch) {
    toast('请填写单条设置的新批次名称', 'err');
    return null;
  }

  const entryMergeDecisions: Record<string, Record<string, string>> = {};
  for (const idx of selectedIndexes) {
    if (mergeDecisionsByEntry[idx]) {
      entryMergeDecisions[String(idx)] = { ...mergeDecisionsByEntry[idx] };
    }
  }

  const collectedProfileMappings: Record<string, string> = {};
  for (const [k, v] of Object.entries(profileMappings)) {
    if (v) collectedProfileMappings[k] = v;
  }

  const collectedRoleMappings: Record<string, Record<string, string>> = {};
  for (const idx of selectedIndexes) {
    const map = roleMappings[idx] || {};
    const filtered: Record<string, string> = {};
    for (const [role, targetRole] of Object.entries(map)) {
      if (targetRole) filtered[role] = targetRole;
    }
    collectedRoleMappings[String(idx)] = filtered;
  }

  const importOptions: BindleImportOptions = {
    profile_overrides: collectedOverrides,
    tags: trimmedTag ? [trimmedTag] : [],
    batch_id: usesGlobalBatch ? chosenBatchId : '',
    batch_name: usesGlobalBatch ? chosenBatchName : '',
    move_existing_entries:
      usesGlobalBatch && Boolean(moveExisting.value) && selectedBatchMode !== 'none',
    selected_profile_ids: [...selectedProfileIds],
    selected_entry_indexes: selectedIndexes,
    entry_batch_overrides: entryBatchOverrides,
    entry_merge_decisions: entryMergeDecisions,
    scheme_id:
      props.sourceScheme || schemeSelectEl?.value || State.scheme?.id || undefined,
    profile_mappings: collectedProfileMappings,
    role_mappings: collectedRoleMappings,
  };

  return { tampered: tamperedEl, options: importOptions };
}

function startReview(): void {
  reviewing.value = true;
  nextTick(() => {
    reviewBoxRef.value?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
}

props.onRegisterActions({
  collectImport,
  startReview,
});

watch(batchMode, async (mode) => {
  if (mode === 'none') moveExisting.value = false;
  await nextTick();
  if (mode === 'existing' && batchSelectRef.value) {
    enhanceNativeSelects(batchSelectRef.value);
  }
  if (mode === 'new') {
    newBatchInputRef.value?.focus();
  }
});

watch(
  [selectedCount, reviewing],
  ([count, rev]) => {
    props.onFooterUpdate({ selectedCount: count, reviewing: rev });
  },
  { immediate: true, flush: 'sync' },
);

onMounted(() => {
  if (!schemeWrapRef.value) return;
  schemeSelectEl = schemeWrapRef.value.querySelector<HTMLSelectElement>(
    '[data-import-scheme]',
  );
  if (schemeSelectEl) {
    const sel = schemeSelectEl;
    sel.onchange = () => {
      void props.onChangeScheme(sel.value, () => {
        sel.value = props.sourceScheme || State.scheme?.id || '';
      });
    };
  }
});
</script>

<template>
  <div class="bindle-import" :class="{ reviewing }">
    <div class="bindle-import-bar">
      <strong :data-tooltip-overflow="sourceLabel">{{ sourceLabel }}</strong>
      <div class="bindle-import-meta">
        <span><b>{{ entries.length }}</b> 条目</span>
        <span><b>{{ packageProfiles.length }}</b> 报账人</span>
        <span><b>{{ attachmentCount }}</b> 份材料</span>
      </div>
    </div>

    <div
      v-if="sourceBanner"
      style="display: contents"
      v-html="sourceBanner"
    ></div>

    <p v-if="recognitionSummary" class="bindle-inline-note" style="margin:0">
      {{ recognitionSummary }}；导入保留原结果。<template v-if="hasNewerRecognition">
        {{ ' ' }}<button
          type="button"
          class="link-btn"
          id="bindleRecognitionUpdate"
          @click="openUpdateDialog()"
        >
          检查更新
        </button>
      </template>
    </p>

    <div v-if="insp.verified === false" class="bindle-integrity-warning">
      <b>完整性校验未通过</b>
      <span>{{ (insp.tampered || []).join('、') }}</span>
      <label>
        <input
          ref="tamperedCheckRef"
          type="checkbox"
          id="bindleAllowTampered"
          v-model="allowTampered"
        />
        我确认继续，导入后标记为严重问题
      </label>
    </div>

    <div
      ref="reviewBoxRef"
      class="bindle-review"
      :class="{ hidden: !reviewing }"
      id="bindleReview"
      role="status"
      aria-live="polite"
    >
      <template v-if="reviewing">
        <div class="bindle-review-head">
          <b>导入前请核对</b>
          <span>
            {{ reviewSummary.actions }}{{ reviewSummary.detailBits ? `（含${reviewSummary.detailBits}）` : '' }}。
          </span>
        </div>
        <p class="bindle-review-note">{{ reviewSummary.locations }}。</p>
        <p v-if="reviewSummary.archivedModified" class="bindle-review-warn">
          有 {{ reviewSummary.archivedModified }} 条已归档条目将被修改，请确认无误后再导入。
        </p>
        <p v-if="reviewSummary.intoArchived" class="bindle-review-warn">
          {{ reviewSummary.intoArchived }} 条在已归档批次中，导入后到「已归档」查看。
        </p>
      </template>
    </div>

    <details
      class="bindle-import-section bindle-profiles"
      data-bindle-review-target
      :hidden="!packageProfiles.length"
      :open="profilesOpen"
      @toggle="profilesOpen = ($event.target as HTMLDetailsElement).open"
    >
      <summary>报账人 <span id="bindleProfileSummary">{{ profileSummaryText }}</span></summary>
      <p v-if="hasMixedExistingAndNew" class="bindle-profile-note">
        仅新增条目可修改姓名
      </p>
      <div class="bindle-profile-list">
        <div class="bindle-profile-labels">
          <input
            type="checkbox"
            id="bindleSelectAll"
            aria-label="全选报账人"
            title="全选报账人"
            :checked="allEntriesSelected"
            :indeterminate.prop="someEntriesSelected"
            :disabled="!entries.length"
            @change="toggleAllEntries"
          />
          <span>报账人</span>
          <span>审核人</span>
          <span>条目</span>
        </div>
        <div
          v-for="profile in packageProfiles"
          :key="profile.sourceId"
          class="bindle-profile-row"
          :class="{ off: profileStats(profile.sourceId).selectedCount === 0 }"
          :data-bind-profile="profile.sourceId"
        >
          <input
            type="checkbox"
            data-bind-profile-enabled
            :aria-label="`导入 ${profile.name || '该报账人'}`"
            :checked="profileStats(profile.sourceId).allSelected"
            :indeterminate.prop="profileStats(profile.sourceId).someSelected"
            @change="toggleProfile(profile.sourceId, $event)"
          />
          <input
            data-bind-profile-name
            aria-label="报账人"
            v-model="profileOverrides[profile.sourceId].name"
            placeholder="填写报账人"
            :disabled="!profileStats(profile.sourceId).hasSelectedNew"
          />
          <input
            data-bind-profile-reviewer
            aria-label="审核人"
            v-model="profileOverrides[profile.sourceId].reviewer"
            placeholder="填写审核人"
            :disabled="!profileStats(profile.sourceId).hasSelectedNew"
          />
          <span data-bind-profile-count>{{ profileStats(profile.sourceId).countLabel }}</span>
          <select
            v-if="ambiguousIdentity(profile.sourceId)"
            :data-bind-profile-mapping="profile.sourceId"
            aria-label="选择同名报账人"
            v-model="profileMappings[profile.sourceId]"
          >
            <option value="">请选择本机同名报账人</option>
            <option
              v-for="p in ambiguousIdentity(profile.sourceId)!.candidates"
              :key="p.id"
              :value="p.id"
            >
              {{ p.name }} · {{ p.reviewer || '无审核人' }}
            </option>
          </select>
        </div>
      </div>
    </details>

    <section class="bindle-import-section" data-bindle-review-target>
      <div
        class="bindle-import-options"
        :class="{ 'has-scheme': Boolean(schemeChooserHtml) }"
      >
        <div
          v-if="schemeChooserHtml"
          ref="schemeWrapRef"
          class="bindle-scheme-option"
          v-html="schemeChooserHtml"
        ></div>

        <div class="form-row bindle-batch-option">
          <label>报账批次</label>
          <div class="bindle-batch-fields">
            <div class="bindle-segments" role="radiogroup" aria-label="报账批次">
              <label>
                <input
                  type="radio"
                  name="bindleBatchMode"
                  value="none"
                  v-model="batchMode"
                />
                <span>不加入</span>
              </label>
              <label :class="{ disabled: !targetBatches.length }">
                <input
                  type="radio"
                  name="bindleBatchMode"
                  value="existing"
                  v-model="batchMode"
                  :disabled="!targetBatches.length"
                />
                <span>已有批次</span>
              </label>
              <label>
                <input
                  type="radio"
                  name="bindleBatchMode"
                  value="new"
                  v-model="batchMode"
                />
                <span>新建批次</span>
              </label>
            </div>
            <select
              id="bindleBatchSelect"
              ref="batchSelectRef"
              :class="{ hidden: batchMode !== 'existing' }"
              aria-label="选择已有批次"
              v-model="batchId"
            >
              <option
                v-for="batch in targetBatches"
                :key="batch.id"
                :value="batch.id"
              >
                {{ bindleBatchOptionLabel(batch) }}
              </option>
            </select>
            <input
              id="bindleNewBatch"
              ref="newBatchInputRef"
              :class="{ hidden: batchMode !== 'new' }"
              aria-label="新批次名称"
              placeholder="输入新批次名称"
              v-model="newBatchName"
            />
            <span
              class="bindle-batch-none-hint"
              :class="{ hidden: batchMode !== 'none' }"
              id="bindleSingleBatchNoneHint"
            >
              {{ hasAnyExisting ? '新增条目暂不进批次，已有条目保留原批次' : '新增条目暂不进批次' }}
            </span>
          </div>
          <label
            v-if="hasAnyExisting"
            class="bindle-move-option"
            :hidden="batchMode === 'none'"
            title="只处理本次勾选的条目，包含无变化的条目；单条设置优先"
          >
            <input
              type="checkbox"
              id="bindleMoveExisting"
              v-model="moveExisting"
            />
            已有条目也移入此批次
          </label>
        </div>

        <div class="form-row bindle-tag-option">
          <label for="bindleTagInput">统一标签</label>
          <input
            id="bindleTagInput"
            list="bindleTagOptions"
            v-model="tag"
            placeholder="选择或输入标签（可选）"
          />
          <datalist id="bindleTagOptions">
            <option v-for="t in tags" :key="t" :value="t"></option>
          </datalist>
        </div>
      </div>
    </section>

    <section class="bindle-import-section bindle-entry-section">
      <div v-if="conflictEntryCount > 0" class="bindle-conflict-banner">
        <span><b>{{ conflictEntryCount }}</b> 条材料或信息与本机不同</span>
        <div class="bindle-conflict-actions">
          <button
            type="button"
            class="btn small ghost"
            id="bindleConflictsUseIncoming"
            @click="applyBulkConflictPreset('incoming')"
          >
            待确认项全用包内
          </button>
          <button
            type="button"
            class="btn small ghost"
            id="bindleConflictsKeepLocal"
            @click="applyBulkConflictPreset('local')"
          >
            待确认项全留本机
          </button>
        </div>
      </div>

      <div class="bindle-section-head">
        <div class="bindle-filters" role="group" aria-label="按本机情况筛选">
          <button
            v-for="f in filterButtons"
            :key="f.key"
            type="button"
            :data-bind-filter="f.key"
            :aria-pressed="activeFilter === f.key ? 'true' : 'false'"
            @click="activeFilter = f.key"
          >
            {{ f.label }} <b>{{ f.count }}</b>
          </button>
        </div>
        <input
          type="search"
          id="bindleSearch"
          v-model="searchQuery"
          aria-label="搜索包内条目"
          placeholder="搜索发票、销售方、报账人或批次"
        />
      </div>

      <div class="bindle-selection-bar">
        <label>
          <input
            type="checkbox"
            id="bindleEntrySelectAll"
            :disabled="!visibleIndexes.length"
            :checked="allVisibleSelected"
            :indeterminate.prop="someVisibleSelected"
            @change="toggleVisibleEntries"
          />
          全选当前结果
        </label>
        <span class="bindle-selection-count" id="bindleSelectionCount" role="status">
          {{ selectionCountText }}
        </span>
        <div class="bindle-entry-tools">
          <button
            type="button"
            class="link-btn"
            id="bindleSelectVisible"
            :disabled="!visibleIndexes.length"
            @click="selectOnlyVisible"
          >
            仅选当前结果
          </button>
          <button
            type="button"
            class="link-btn"
            id="bindleClearSelection"
            :disabled="!selectedCount"
            @click="clearEntrySelection"
          >
            清空选择
          </button>
        </div>
      </div>

      <div class="bindle-entry-list">
        <div class="bindle-entry-head">
          <span></span>
          <span>销售方 / 发票号</span>
          <span class="bindle-entry-amount">金额</span>
          <span>报账人 · 审核人</span>
          <span>本机情况 / 批次去向</span>
        </div>

        <div
          v-for="(entry, entryIndex) in entries"
          :key="entryIndex"
          class="bindle-entry-row"
          :class="{
            'has-bindle-conflict': entry.import_action === 'conflict',
            off: !selectedFlags[entryIndex],
            'editing-bindle-merge': expandedMergeSet.has(entryIndex),
            'editing-bindle-override': expandedOverrideIndex === entryIndex,
            'has-bindle-override': entryOverrides[entryIndex].value !== 'default',
          }"
          :data-bind-entry-profile="profileKeyOf(entry)"
          :data-bind-entry-index="entryIndex"
          :data-bind-action="entry.import_action || 'new'"
          :hidden="!isEntryVisible(entryIndex)"
        >
          <input
            type="checkbox"
            data-bind-entry-enabled
            :aria-label="`导入发票 ${entry.invoice_no || entryIndex + 1}`"
            v-model="selectedFlags[entryIndex]"
          />

          <div class="bindle-entry-invoice">
            <span
              class="bindle-entry-seller"
              :data-tooltip-overflow="entry.seller || ''"
            >
              {{ entry.seller || '未识别销售方' }}
            </span>
            <small class="mono" :data-tooltip-overflow="entry.invoice_no || ''">
              {{ entry.invoice_no || '无发票号' }}
            </small>
          </div>

          <span class="bindle-entry-amount">{{ fmtMoney(entry.total) }}</span>

          <span
            class="bindle-entry-owner"
            :title="
              BindlePreview.isExisting(entry)
                ? '保留本机报账人和审核人'
                : '新条目的报账人和审核人'
            "
            :data-tooltip-overflow="ownerText(entryIndex)"
          >
            {{ ownerText(entryIndex) }}
          </span>

          <div class="bindle-entry-result">
            <div class="bindle-entry-line">
              <span
                class="bindle-entry-action"
                :class="entry.import_action || 'new'"
              >
                {{ BindlePreview.actionLabel(entry) }}
              </span>
              <small
                data-bind-action-detail
                :data-tooltip-overflow="actionDetailText(entry)"
              >
                {{ actionDetailText(entry) }}
              </small>
            </div>
            <div class="bindle-entry-line">
              <small
                class="bindle-entry-location"
                :data-tooltip-overflow="locationSummaryText(entryIndex)"
              >
                {{ locationSummaryText(entryIndex) }}
              </small>
              <span class="bindle-row-tools">
                <button
                  v-if="hasMergeItems(entry)"
                  :ref="(el) => setCompareBtnRef(entryIndex, el)"
                  type="button"
                  class="link-btn"
                  :class="{
                    'is-conflict-btn': Number(entry.merge_preview?.conflict_count || 0) > 0,
                  }"
                  data-bind-entry-compare
                  :aria-expanded="expandedMergeSet.has(entryIndex) ? 'true' : 'false'"
                  :aria-controls="`bindleEntryMerge${entryIndex}`"
                  @click="toggleCompare(entryIndex)"
                >
                  {{ compareLabel(entry, entryIndex) }}
                </button>
                <button
                  v-if="BindlePreview.isExisting(entry)"
                  type="button"
                  class="link-btn"
                  data-bind-entry-view
                  title="查看本机已有条目"
                  @click="viewExistingEntry(entry)"
                >
                  查看
                </button>
                <button
                  :ref="(el) => setAdjustBtnRef(entryIndex, el)"
                  type="button"
                  class="link-btn"
                  data-bind-entry-adjust
                  aria-label="单独设置该条目的批次"
                  :aria-expanded="expandedOverrideIndex === entryIndex ? 'true' : 'false'"
                  :aria-controls="`bindleEntryOverride${entryIndex}`"
                  @click="toggleAdjust(entryIndex)"
                >
                  {{ expandedOverrideIndex === entryIndex ? '收起' : '设置' }}
                </button>
              </span>
            </div>
          </div>

          <BindleMergePanel
            v-if="hasMergeItems(entry)"
            :ref="(inst) => setMergePanelRef(entryIndex, inst)"
            :entry-index="entryIndex"
            :plan="entry.merge_preview!"
            :decisions="mergeDecisionsByEntry[entryIndex] || {}"
            :incoming-label="comparisonLabel"
            :expanded="expandedMergeSet.has(entryIndex)"
            @update-decision="updateDecision"
          />

          <div
            :ref="(el) => setOverridePanelRef(entryIndex, el)"
            class="bindle-entry-override"
            :class="{ hidden: expandedOverrideIndex !== entryIndex }"
            :id="`bindleEntryOverride${entryIndex}`"
            data-bind-entry-override
          >
            <span>本条导入到</span>
            <select
              :ref="(el) => setOverrideSelectRef(entryIndex, el)"
              data-bind-entry-batch
              aria-label="设置该条目的目标批次"
              v-model="entryOverrides[entryIndex].value"
              @change="onEntryBatchChange(entryIndex)"
            >
              <option value="default">按上方统一设置</option>
              <option v-if="BindlePreview.isExisting(entry)" value="keep">
                保留原批次
              </option>
              <option value="none">不加入批次</option>
              <option
                v-for="batch in targetBatches"
                :key="batch.id"
                :value="`batch:${batch.id}`"
              >
                {{ bindleBatchOptionLabel(batch) }}
              </option>
              <option value="new">新建批次…</option>
            </select>
            <input
              :ref="(el) => setOverrideNewBatchRef(entryIndex, el)"
              :class="{ hidden: entryOverrides[entryIndex].value !== 'new' }"
              data-bind-entry-new-batch
              aria-label="该条目的新批次名称"
              placeholder="输入新批次名称"
              v-model="entryOverrides[entryIndex].newBatchName"
            />
            <button
              type="button"
              class="link-btn"
              data-bind-entry-reset
              @click="resetEntryOverride(entryIndex)"
            >
              恢复统一设置
            </button>
          </div>

          <details
            v-if="explicitRoles(entryIndex).length"
            class="bindle-entry-material-map"
          >
            <summary>材料角色对应</summary>
            <p class="bindle-inline-note">
              不对应则保留为外部材料，不计入必需材料。
            </p>
            <label
              v-for="role in explicitRoles(entryIndex)"
              :key="role"
              class="form-row"
            >
              <span>{{ attachTypeLabel(role) }}</span>
              <select
                :data-bind-role-source="role"
                v-model="roleMappings[entryIndex][role]"
              >
                <option value="">保留为外部材料</option>
                <option
                  v-for="r in availableMaterialRoles(entryIndex)"
                  :key="r.id"
                  :value="r.id"
                >
                  {{ r.label }}
                </option>
              </select>
            </label>
          </details>

          <p v-if="entryNotes(entry)" class="bindle-entry-note">
            {{ entryNotes(entry) }}
          </p>
        </div>

        <div
          class="bindle-empty"
          :class="{ hidden: visibleIndexes.length > 0 }"
          id="bindleEmpty"
        >
          {{ entries.length ? '没有符合条件的条目' : '包内没有条目' }}
        </div>
      </div>
    </section>
  </div>
</template>
