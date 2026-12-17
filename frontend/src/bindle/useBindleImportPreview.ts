import { computed, nextTick, reactive, ref, watch, type Ref } from 'vue';
import { baseName, openEntryDetail, toast } from '../app';
import { profileState } from '../workspace/state';
import {
  BindlePreview,
  buildPreviewReviewSummary,
  formatEntryLocationSummary,
  resolveEntryTarget,
  sortBindleBatches,
} from './helpers';
import type {
  BindleBatchDestMode,
  BindleBatchRecord,
  BindleEntry,
  BindleImportOptions,
  BindleImportPreviewOptions,
  BindleInspection,
  BindlePreviewActions,
  BindlePreviewFilterKey,
  BindlePreviewFooterState,
  BindlePreviewProfileStats,
  BindleProfile,
  BindleProfileMappingPreview,
  BindleTargetResult,
  CollectedBindleImport,
  EntryBatchOverride,
  MaterialRole,
  SchemeRecord,
} from './types';

export interface UseBindleImportPreviewProps {
  path: string;
  insp: BindleInspection;
  options: BindleImportPreviewOptions;
  batches: BindleBatchRecord[];
  tags: string[];
  entryMaterialRoles: Record<number, MaterialRole[]>;
  schemes: SchemeRecord[];
  sourceScheme: string | null;
  onFooterUpdate: (state: BindlePreviewFooterState) => void;
  onChangeScheme: (schemeId: string, resetSelect: () => void) => Promise<void>;
  onRegisterActions: (actions: BindlePreviewActions) => void;
}

export interface BindlePreviewTemplateRefs {
  reviewBoxRef: Ref<HTMLElement | null>;
}

export function useBindleImportPreview(
  props: UseBindleImportPreviewProps,
  templateRefs: BindlePreviewTemplateRefs,
) {
  const { reviewBoxRef } = templateRefs;
  const fallbackProfile = (
    profileState.currentProfileId ? profileState.profileById[profileState.currentProfileId] : undefined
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
  const defaultBatchMode: BindleBatchDestMode =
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
  const initialMoveExisting = Boolean(
    preset?.moveExisting && defaultBatchMode !== 'none',
  );
  const initialTag = String(preset?.tag || '').trim();

  const sourceLabel = props.options.sourceLabel || baseName(props.path);
  const withdrawnLabels = props.options.withdrawnLabels || [];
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

  const selectedScheme = ref<string>(
    props.sourceScheme ||
      profileState.scheme?.id ||
      (props.schemes.length > 1 ? props.schemes[0]?.id : '') ||
      '',
  );
  const batchMode = ref<BindleBatchDestMode>(defaultBatchMode);
  const batchId = ref<string>(initialBatchTarget);
  const newBatchName = ref<string>(suggestedBatchName);
  const moveExisting = ref<boolean>(initialMoveExisting);
  const tag = ref<string>(initialTag);
  const activeFilter = ref<BindlePreviewFilterKey>('all');
  const searchQuery = ref<string>('');
  const expandedMergeSet = ref<Set<number>>(new Set());
  const expandedOverrideIndex = ref<number | null>(null);
  const entryOverrides = reactive(
    entries.map(() => ({ value: 'default', newBatchName: '' })),
  );
  const reviewing = ref<boolean>(false);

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

  function ownerText(entryIndex: number): string {
    const entry = entries[entryIndex];
    const key = BindlePreview.profileKeyOf(entry);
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
    return resolveEntryTarget(
      entry,
      ov.value,
      ov.newBatchName,
      batchMode.value,
      batchId.value,
      newBatchName.value,
      moveExisting.value,
      targetBatches,
    );
  }

  function locationSummaryText(entryIndex: number): string {
    return formatEntryLocationSummary(entries[entryIndex], targetFor(entryIndex));
  }

  function isEntryVisible(entryIndex: number): boolean {
    const entry = entries[entryIndex];
    const actionKey = entry.import_action || 'new';
    if (activeFilter.value !== 'all' && actionKey !== activeFilter.value) {
      return false;
    }
    const query = searchQuery.value.trim().toLocaleLowerCase();
    if (!query) return true;
    const key = BindlePreview.profileKeyOf(entry);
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

  function profileStats(sourceId: string): BindlePreviewProfileStats {
    let total = 0;
    let selected = 0;
    let hasSelectedNew = false;
    entries.forEach((entry, idx) => {
      if (BindlePreview.profileKeyOf(entry) !== sourceId) return;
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

  function setEntrySelected(idx: number, checked: boolean): void {
    selectedFlags.value[idx] = checked;
  }

  function toggleAllEntries(checked: boolean): void {
    selectedFlags.value = entries.map(() => checked);
  }

  function toggleProfile(sourceId: string, checked: boolean): void {
    const next = [...selectedFlags.value];
    entries.forEach((entry, idx) => {
      if (BindlePreview.profileKeyOf(entry) === sourceId) next[idx] = checked;
    });
    selectedFlags.value = next;
  }

  function toggleVisibleEntries(checked: boolean): void {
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

  function toggleCompare(idx: number): void {
    const next = new Set(expandedMergeSet.value);
    if (next.has(idx)) next.delete(idx);
    else next.add(idx);
    expandedMergeSet.value = next;
  }

  function viewExistingEntry(entry: BindleEntry): void {
    if (!entry.existing_entry_id) return;
    openEntryDetail(entry.existing_entry_id).catch((error: Error) =>
      toast(error.message, 'err'),
    );
  }

  function toggleAdjust(idx: number): void {
    expandedOverrideIndex.value = expandedOverrideIndex.value === idx ? null : idx;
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

  function updateRoleMapping(entryIndex: number, role: string, targetRole: string): void {
    if (!roleMappings[entryIndex]) {
      roleMappings[entryIndex] = {};
    }
    roleMappings[entryIndex][role] = targetRole;
  }

  function applyBulkConflictPreset(mode: 'incoming' | 'local'): void {
    let changedCount = 0;
    let skippedArchived = 0;
    entries.forEach((entry, idx) => {
      const plan = entry.merge_preview;
      if (!plan?.items?.length) return;
      const map = mergeDecisionsByEntry[idx] || BindlePreview.defaultDecisions(entry);
      for (const item of plan.items) {
        if (item.status !== 'conflict') continue;
        if (mode === 'incoming' && plan.archived) {
          skippedArchived += 1;
          continue;
        }
        map[item.key] =
          mode === 'incoming' ? BindlePreview.incomingChoiceFor(item) : 'keep_local';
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
    return entries[entryIndex].role_mapping_preview?.requires_explicit_mapping || [];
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

  const reviewSummary = computed(() =>
    buildPreviewReviewSummary(entries, selectedFlags.value, mergeDecisionsByEntry, targetFor),
  );

  // 校验输入并整理导入参数；有问题时提示并返回 null。
  function collectImport(): CollectedBindleImport | null {
    const selectedIndexes: number[] = [];
    const selectedProfileIds = new Set<string>();
    entries.forEach((entry, idx) => {
      if (!selectedFlags.value[idx]) return;
      selectedIndexes.push(idx);
      selectedProfileIds.add(BindlePreview.profileKeyOf(entry));
    });
    if (!selectedIndexes.length) {
      toast('请选择要导入的条目', 'err');
      return null;
    }
    const tamperedConfirmed = props.insp.verified === false;
    if (tamperedConfirmed && !allowTampered.value) {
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
            BindlePreview.profileKeyOf(entries[idx]) === profile.sourceId &&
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
          BindlePreview.profileKeyOf(entries[idx]) === profile.sourceId &&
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
      scheme_id: selectedScheme.value || profileState.scheme?.id || undefined,
      profile_mappings: collectedProfileMappings,
      role_mappings: collectedRoleMappings,
    };

    return { tampered: tamperedConfirmed && allowTampered.value, options: importOptions };
  }

  function startReview(): void {
    reviewing.value = true;
    void nextTick(() => {
      reviewBoxRef.value?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    });
  }

  function onSchemeChange(nextScheme: string, resetSelect: () => void): void {
    const previous = selectedScheme.value;
    selectedScheme.value = nextScheme;
    void props.onChangeScheme(nextScheme, () => {
      selectedScheme.value = previous;
      resetSelect();
    });
  }

  props.onRegisterActions({
    collectImport,
    startReview,
  });

  watch(
    [selectedCount, reviewing],
    ([count, rev]) => {
      props.onFooterUpdate({ selectedCount: count, reviewing: rev });
    },
    { immediate: true, flush: 'sync' },
  );

  return {
    entries,
    packageProfiles,
    targetBatches,
    sourceLabel,
    withdrawnLabels,
    comparisonLabel,
    recognitionSummary,
    hasNewerRecognition,
    hasAnyExisting,
    hasMixedExistingAndNew,
    attachmentCount,
    conflictEntryCount,
    profilesOpen,
    allowTampered,
    selectedFlags,
    profileOverrides,
    profileMappings,
    mergeDecisionsByEntry,
    roleMappings,
    selectedScheme,
    batchMode,
    batchId,
    newBatchName,
    moveExisting,
    tag,
    activeFilter,
    searchQuery,
    expandedMergeSet,
    expandedOverrideIndex,
    entryOverrides,
    reviewing,
    filterButtons,
    visibleIndexes,
    selectedCount,
    allEntriesSelected,
    someEntriesSelected,
    allVisibleSelected,
    someVisibleSelected,
    selectionCountText,
    profileSummaryText,
    reviewSummary,
    ambiguousIdentity,
    profileStats,
    ownerText,
    actionDetailText,
    locationSummaryText,
    isEntryVisible,
    explicitRoles,
    availableMaterialRoles,
    entryNotes,
    setEntrySelected,
    toggleAllEntries,
    toggleProfile,
    toggleVisibleEntries,
    selectOnlyVisible,
    clearEntrySelection,
    toggleCompare,
    viewExistingEntry,
    toggleAdjust,
    resetEntryOverride,
    updateDecision,
    updateRoleMapping,
    applyBulkConflictPreset,
    onSchemeChange,
  };
}
