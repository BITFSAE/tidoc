<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue';
import { Api } from '../api';
import { confirmDialog, refreshTitleOptions, renderEntries, toast } from '../app';
import { syncNativeSelects } from '../mount';
import { errorMessage, sameValue, titleList, usesPayee } from './logic';
import {
  buildContentSections,
  buildFixedMaterials,
  buildGroupedSettingSections,
  buildRequirementRows,
  buildSchemeChips,
  buildSchemeUpdatePayload,
  buildSettingItems,
  getNormalizedSettingValue,
  toRawSettingValue,
  type RequirementRowState,
} from './schemeModel';
import SchemeRequirementsSection from './SchemeRequirementsSection.vue';
import SchemeSettingRow, { type SettingRowModel } from './SchemeSettingRow.vue';
import SchemeTitlesSection from './SchemeTitlesSection.vue';
import type { SchemeRecord } from './types';

const props = defineProps<{
  initialScheme: SchemeRecord;
  initialSchemes: SchemeRecord[];
  initialHasSchemeFields: boolean;
  initialStopped: SchemeRecord[];
  hostEl: HTMLElement;
  onRefreshState: () => Promise<SchemeRecord[]>;
  onSyncFooter: (dirtyCount: number) => void;
  onScrollTop: () => void;
  onImportPackage: () => Promise<{ id?: string; scheme_id?: string } | null>;
  onOpenPayees: (schemeId: string) => void;
  onOpenCopy: (scheme: SchemeRecord, onCopied: (copied?: SchemeRecord | null) => Promise<void>) => void;
  onOpenExport: (scheme: SchemeRecord) => void;
  onOpenHistory: (
    scheme: SchemeRecord,
    beforeChange: () => Promise<boolean>,
    onChanged: () => Promise<void>,
  ) => void;
  onOpenEditFields: (scope: string, ownerId: string, schemeId: string) => void;
}>();

const scheme = ref<SchemeRecord>(props.initialScheme);
const schemes = ref<SchemeRecord[]>(props.initialSchemes);
const hasSchemeFields = ref(props.initialHasSchemeFields);
const stopped = ref<SchemeRecord[]>(props.initialStopped);
const errorMsg = ref('');
const errorRef = ref<HTMLElement | null>(null);
const pickerValue = ref(props.initialScheme.id);

const titlesDraft = ref<Array<{ name: string; tax_id: string }>>([]);
const titlesBaseline = ref<Array<{ name: string; tax_id: string }>>([]);
const titlesInitial = ref<Array<{ name: string; tax_id: string }>>([]);
const requirementRowsState = ref<RequirementRowState[]>([]);
const settingItems = reactive<Record<string, SettingRowModel>>({});
const visibleSettingKeys = ref<string[]>([]);
const advancedOpen = ref(false);

function setError(error: unknown): void {
  errorMsg.value = errorMessage(error);
  nextTick(() => errorRef.value?.focus());
}

function initEditableState(nextScheme: SchemeRecord): void {
  scheme.value = nextScheme;
  pickerValue.value = nextScheme.id;
  titlesBaseline.value = titleList(nextScheme.titles_baseline);
  titlesInitial.value = titleList(nextScheme.definition.scheme.titles);
  titlesDraft.value = titleList(nextScheme.definition.scheme.titles);
  requirementRowsState.value = buildRequirementRows(nextScheme);

  for (const key of Object.keys(settingItems)) delete settingItems[key];
  const built = buildSettingItems(nextScheme);
  Object.assign(settingItems, built.items);
  visibleSettingKeys.value = built.visibleKeys;
  advancedOpen.value = built.advancedOpen;
}

initEditableState(props.initialScheme);

const normalizedTitlesDraft = computed(() =>
  titlesDraft.value
    .map((t) => ({ name: t.name.trim(), tax_id: t.tax_id.trim() }))
    .filter((t) => t.name || t.tax_id),
);
const isTitlesDirty = computed(() => !sameValue(normalizedTitlesDraft.value, titlesInitial.value));
const isTitlesCustom = computed(() => !sameValue(normalizedTitlesDraft.value, titlesBaseline.value));

function isSettingDirty(key: string): boolean {
  const item = settingItems[key];
  return Boolean(item && !sameValue(getNormalizedSettingValue(item), item.initial));
}

function isSettingCustom(key: string): boolean {
  const item = settingItems[key];
  return Boolean(item && !item.locked && !sameValue(getNormalizedSettingValue(item), item.baseline));
}

function resetSetting(key: string): void {
  const item = settingItems[key];
  if (item) item.rawValue = toRawSettingValue(item.kind, item.baseline);
}

function toggleMultiselect(item: SettingRowModel, value: string, checked: boolean): void {
  const current = Array.isArray(item.rawValue) ? [...(item.rawValue as string[])] : [];
  item.rawValue = checked
    ? current.includes(value)
      ? current
      : [...current, value]
    : current.filter((v) => v !== value);
}

const dirtyCount = computed(() => {
  let count = isTitlesDirty.value ? 1 : 0;
  for (const row of requirementRowsState.value) {
    if (!sameValue(row.value, row.initial)) count++;
  }
  for (const key of visibleSettingKeys.value) {
    if (isSettingDirty(key)) count++;
  }
  return count;
});

watch(dirtyCount, (count) => props.onSyncFooter(count), { immediate: true });

const manifest = computed(() => scheme.value.definition.manifest);
const chips = computed(() => buildSchemeChips(scheme.value));
const fixedMaterials = computed(() => buildFixedMaterials(scheme.value));
const groupedSettingSections = computed(() =>
  buildGroupedSettingSections(scheme.value, visibleSettingKeys.value),
);
const advancedKeys = computed(() => {
  const policies = scheme.value.definition.scheme.settings || {};
  return visibleSettingKeys.value.filter((key) => policies[key]?.presentation === 'advanced');
});
const contentSections = computed(() => buildContentSections(scheme.value));

async function loadScheme(schemeId?: string): Promise<void> {
  const targetId = schemeId || scheme.value.id;
  const [nextScheme, fieldsDesc, allSchemes] = await Promise.all([
    Api.schemeDetails(targetId),
    Api.getFormDescription('scheme', targetId, targetId).catch((): null => null),
    Api.listSchemes(true),
  ]);
  hasSchemeFields.value = Boolean(fieldsDesc?.fields?.length);
  stopped.value = allSchemes.filter((s) => s.disabled);
  initEditableState(nextScheme);
  syncNativeSelects(props.hostEl);
}

async function confirmLeave(): Promise<boolean> {
  const count = dirtyCount.value;
  if (!count) return true;
  return confirmDialog({
    title: '放弃未保存的更改？',
    message: `有 ${count} 项设置还没有保存，离开后这些修改会丢失。`,
    confirmText: '放弃更改',
    cancelText: '继续编辑',
    danger: true,
  });
}

async function onPickerChange(event: Event): Promise<void> {
  const select = event.target as HTMLSelectElement;
  const nextId = select.value;
  if (!(await confirmLeave())) {
    pickerValue.value = scheme.value.id;
    select.value = scheme.value.id;
    return;
  }
  try {
    await loadScheme(nextId);
    props.onScrollTop();
  } catch (e) {
    setError(e);
  }
}

async function guarded(action: () => Promise<void>): Promise<void> {
  if (!(await confirmLeave())) return;
  try {
    await action();
  } catch (e) {
    setError(e);
  }
}

async function handleImport(): Promise<void> {
  if (!(await confirmLeave())) return;
  const installed = await props.onImportPackage();
  schemes.value = await props.onRefreshState();
  await loadScheme(installed?.id || scheme.value.id);
}

async function handleSetDefault(): Promise<void> {
  await guarded(async () => {
    await Api.setDefaultScheme(scheme.value.id);
    schemes.value = await props.onRefreshState();
    await loadScheme(scheme.value.id);
    await refreshTitleOptions();
    toast('已设为默认，后续新建条目使用此方案', 'ok');
  });
}

async function handleDisable(): Promise<void> {
  await guarded(async () => {
    const ok = await confirmDialog({
      title: `停用「${scheme.value.name}」？`,
      message: '停用后，该方案不再出现在方案列表和新建条目的选择中；已使用它的条目继续沿用原有规则。',
      confirmText: '停用方案',
      danger: true,
    });
    if (!ok) return;
    await Api.disableScheme(scheme.value.id);
    schemes.value = await props.onRefreshState();
    const fallback = schemes.value.find((s) => s.is_default) || schemes.value[0];
    if (fallback) await loadScheme(fallback.id);
    toast('方案已停用', 'ok');
  });
}

async function handleEnable(item: SchemeRecord): Promise<void> {
  await guarded(async () => {
    await Api.enableScheme(item.id);
    schemes.value = await props.onRefreshState();
    await loadScheme(item.id);
    toast('方案已重新启用', 'ok');
  });
}

function resetAll(): void {
  titlesDraft.value = titleList(titlesBaseline.value);
  for (const row of requirementRowsState.value) {
    row.value = row.baseline;
  }
  for (const key of visibleSettingKeys.value) {
    const item = settingItems[key];
    if (item && !item.locked) resetSetting(key);
  }
}

async function save(): Promise<void> {
  if (!dirtyCount.value) return;
  try {
    const payload = buildSchemeUpdatePayload({
      isTitlesDirty: isTitlesDirty.value,
      normalizedTitles: normalizedTitlesDraft.value,
      requirementRows: requirementRowsState.value,
      visibleKeys: visibleSettingKeys.value,
      settingItems,
    });
    const prevRevision = scheme.value.revision_id;
    const updated = await Api.updateScheme(scheme.value.id, scheme.value.revision_id, payload);
    schemes.value = await props.onRefreshState();
    await loadScheme(scheme.value.id);
    if (payload.titles) {
      await refreshTitleOptions();
      renderEntries();
    }
    toast(
      updated.current_revision_id === prevRevision
        ? '设置没有变化'
        : '已保存。新建条目使用新设置，已有条目沿用原规则。',
      'ok',
    );
  } catch (e) {
    setError(e);
  } finally {
    props.onSyncFooter(dirtyCount.value);
  }
}

defineExpose({
  dirtyCount: () => dirtyCount.value,
  confirmLeave,
  resetAll,
  save,
});
</script>

<template>
  <div v-if="errorMsg" ref="errorRef" class="schema-errors" tabindex="-1" role="alert">
    {{ errorMsg }}
  </div>
  <div class="settings-shell scheme-page">
    <section class="settings-block scheme-summary">
      <div class="scheme-summary-top">
        <div class="scheme-picker">
          <label for="adapterScheme">当前方案</label>
          <span style="display: contents">
            <select id="adapterScheme" :value="pickerValue" @change="onPickerChange">
              <option v-for="s in schemes" :key="s.id" :value="s.id">
                {{ s.name }}{{ s.is_default ? ' · 默认' : '' }}
              </option>
            </select>
          </span>
        </div>
        <button type="button" class="btn small ghost" @click="handleImport">导入方案…</button>
      </div>
      <p class="scheme-desc">{{ manifest.description || '该方案没有填写说明。' }}</p>
      <div class="scheme-meta">
        <span v-for="(chip, idx) in chips" :key="idx" class="scheme-chip">{{ chip }}</span>
      </div>
      <div class="scheme-actions">
        <button
          v-if="!scheme.is_default"
          type="button"
          class="btn small primary"
          @click="handleSetDefault"
        >
          设为默认
        </button>
        <button
          v-if="usesPayee(scheme.definition)"
          type="button"
          class="btn small ghost"
          @click="onOpenPayees(scheme.id)"
        >
          收款信息
        </button>
        <button
          type="button"
          class="btn small ghost"
          @click="
            onOpenCopy(scheme, async (copied) => {
              schemes = await onRefreshState();
              await loadScheme(copied?.id || scheme.id);
            })
          "
        >
          复制方案
        </button>
        <button type="button" class="btn small ghost" @click="onOpenExport(scheme)">
          导出方案
        </button>
        <button
          type="button"
          class="btn small ghost"
          @click="
            onOpenHistory(scheme, confirmLeave, async () => {
              schemes = await onRefreshState();
              await loadScheme(scheme.id);
            })
          "
        >
          历史版本
        </button>
        <button
          v-if="hasSchemeFields"
          type="button"
          class="btn small ghost"
          @click="onOpenEditFields('scheme', scheme.id, scheme.id)"
        >
          方案附加信息
        </button>
        <button
          v-if="!scheme.is_default"
          type="button"
          class="btn small ghost danger push-right"
          @click="handleDisable"
        >
          停用
        </button>
      </div>
    </section>

    <SchemeTitlesSection
      :titles="titlesDraft"
      :dirty="isTitlesDirty"
      :custom="isTitlesCustom"
      @add="titlesDraft.push({ name: '', tax_id: '' })"
      @remove="titlesDraft.splice($event, 1)"
      @reset="titlesDraft = titleList(titlesBaseline)"
    />

    <SchemeRequirementsSection
      :fixed-materials="fixedMaterials"
      :requirement-rows="requirementRowsState"
    />

    <section v-for="group in groupedSettingSections" :key="group.title" class="settings-block">
      <div class="settings-block-title">{{ group.title }}</div>
      <SchemeSettingRow
        v-for="key in group.keys"
        :key="key"
        :item="settingItems[key]"
        :dirty="isSettingDirty(key)"
        :custom="isSettingCustom(key)"
        @reset="resetSetting(key)"
        @update:raw-value="settingItems[key].rawValue = $event"
        @toggle-multiselect="
          (val, checked) => toggleMultiselect(settingItems[key], val, checked)
        "
      />
    </section>

    <details v-if="advancedKeys.length" :open="advancedOpen" class="settings-block">
      <summary class="settings-block-title">高级设置</summary>
      <SchemeSettingRow
        v-for="key in advancedKeys"
        :key="key"
        :item="settingItems[key]"
        :dirty="isSettingDirty(key)"
        :custom="isSettingCustom(key)"
        @reset="resetSetting(key)"
        @update:raw-value="settingItems[key].rawValue = $event"
        @toggle-multiselect="
          (val, checked) => toggleMultiselect(settingItems[key], val, checked)
        "
      />
    </details>

    <details v-if="contentSections.length" class="settings-block scheme-contents">
      <summary class="settings-block-title">其他方案内容（只读）</summary>
      <div v-for="sec in contentSections" :key="sec.title" class="scheme-contents-section">
        <h4>{{ sec.title }}</h4>
        <ul>
          <li v-for="(item, idx) in sec.items" :key="idx">
            {{ item.primary }}
            <span v-if="item.secondary"> {{ item.secondary }}</span>
          </li>
        </ul>
      </div>
    </details>

    <details v-if="stopped.length" class="settings-block">
      <summary class="settings-block-title">已停用的方案（{{ stopped.length }}）</summary>
      <div v-for="item in stopped" :key="item.id" class="settings-row">
        <div class="settings-row-copy">
          <b>{{ item.name }}</b>
          <span>
            版本 {{ item.package_version }} · 不出现在新建条目的选择中，已使用它的条目不受影响。
          </span>
        </div>
        <button type="button" class="btn small ghost" @click="handleEnable(item)">
          重新启用
        </button>
      </div>
    </details>
  </div>
</template>
