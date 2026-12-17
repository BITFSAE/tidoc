<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue';
import { Api } from '../api';
import { confirmDialog, refreshTitleOptions, renderEntries, toast } from '../app';
import {
  choiceLabels,
  errorMessage,
  labels,
  needsPayee,
  outputTypeLabels,
  REQUIREMENT_PREFIX,
  REQUIREMENT_ROWS,
  sameValue,
  SETTING_GROUPS,
  settingApplies,
  settingHelp,
  supportsPayee,
  titleList,
  usesPayee,
} from './logic';
import { syncNativeSelects } from '../mount';
import SchemeSettingRow, { type SettingRowModel } from './SchemeSettingRow.vue';
import type { SchemeRecord, SettingCatalogSpec } from './types';

type SettingItemState = SettingRowModel;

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
const titleListRef = ref<HTMLElement | null>(null);

// Editable state
const titlesDraft = ref<Array<{ name: string; tax_id: string }>>([]);
const titlesBaseline = ref<Array<{ name: string; tax_id: string }>>([]);
const titlesInitial = ref<Array<{ name: string; tax_id: string }>>([]);

interface RequirementRowState {
  key: string;
  fullKey: string;
  label: string;
  help: string;
  baseline: boolean;
  initial: boolean;
  value: boolean;
}
const requirementRowsState = ref<RequirementRowState[]>([]);
const settingItems = reactive<Record<string, SettingItemState>>({});
const visibleSettingKeys = ref<string[]>([]);
const advancedOpen = ref(false);

function setError(error: unknown): void {
  errorMsg.value = errorMessage(error);
  nextTick(() => errorRef.value?.focus());
}

function toRawSettingValue(kind: SettingItemState['kind'], val: unknown): unknown {
  if (kind === 'select') return val ?? '';
  if (kind === 'boolean') return val === true;
  if (kind === 'multiselect') return Array.isArray(val) ? [...val] : [];
  if (kind === 'tags') return Array.isArray(val) ? val.join('、') : '';
  return val ?? '';
}

function getNormalizedSettingValue(item: SettingItemState): unknown {
  if (item.kind === 'select') {
    const s = String(item.rawValue ?? '');
    return s === '' ? null : s;
  }
  if (item.kind === 'boolean') return item.rawValue === true;
  if (item.kind === 'multiselect') {
    return Array.isArray(item.rawValue) ? [...item.rawValue] : [];
  }
  if (item.kind === 'tags') {
    return [
      ...new Set(
        String(item.rawValue ?? '')
          .split(/[、,，;；\n]+/)
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ];
  }
  return String(item.rawValue ?? '').trim() || null;
}

function initEditableState(nextScheme: SchemeRecord): void {
  scheme.value = nextScheme;
  pickerValue.value = nextScheme.id;

  titlesBaseline.value = titleList(nextScheme.titles_baseline);
  titlesInitial.value = titleList(nextScheme.definition.scheme.titles);
  titlesDraft.value = titleList(nextScheme.definition.scheme.titles);

  const reqCurrent = nextScheme.requirements || {};
  const reqBaseline = nextScheme.requirements_baseline || {};
  const declared = Array.isArray(nextScheme.definition.declared_materials)
    ? new Set(nextScheme.definition.declared_materials)
    : null;
  const hiddenMaterials = new Set(
    (nextScheme.definition.materials || [])
      .filter(
        (role) =>
          role.presentation === 'hidden' ||
          (declared && !declared.has(role.id) && !((role.min_count || 0) > 0)),
      )
      .map((role) => role.id),
  );
  requirementRowsState.value = REQUIREMENT_ROWS.filter(
    ([key]) => key in reqCurrent && !hiddenMaterials.has(key),
  ).map(([key, label, help]) => ({
    key,
    fullKey: REQUIREMENT_PREFIX + key,
    label,
    help,
    baseline: reqBaseline[key] === true,
    initial: reqCurrent[key] === true,
    value: reqCurrent[key] === true,
  }));

  for (const key of Object.keys(settingItems)) delete settingItems[key];
  const descriptions: Record<string, SettingCatalogSpec> =
    nextScheme.settings_descriptions || nextScheme.settings_catalog || {};
  const policies = nextScheme.definition.scheme.settings || {};
  const vKeys = Object.keys(descriptions).filter(
    (key) => policies[key]?.presentation !== 'hidden' && settingApplies(key, nextScheme.definition),
  );
  visibleSettingKeys.value = vKeys;

  for (const key of vKeys) {
    let spec = descriptions[key];
    const policy = policies[key] || {};
    const locked = 'fixed' in policy || policy.editable === false;
    let declaredPayeeMode: string | null = null;
    if (
      key === 'print.payee_mode' &&
      supportsPayee(nextScheme.definition) &&
      !nextScheme.definition.scheme.settings?.[key]
    ) {
      const payeeOutput = nextScheme.definition.outputs.find(needsPayee);
      declaredPayeeMode = payeeOutput?.payee_mode || null;
      const unset = !spec.value || spec.value === 'none';
      spec = {
        ...spec,
        value: unset ? declaredPayeeMode : spec.value,
        default: declaredPayeeMode,
        enum: (spec.enum || []).filter((item) => item !== 'none'),
      };
    }
    const rawBaseline = locked
      ? spec.value
      : (nextScheme.settings_baseline?.[key] ?? spec.default ?? null);
    const baseline =
      declaredPayeeMode && (rawBaseline === 'none' || rawBaseline == null)
        ? declaredPayeeMode
        : rawBaseline;
    const initial = spec.value;

    let kind: SettingItemState['kind'] = 'text';
    let options: Array<{ value: string; label: string }> | undefined;
    let stacked = false;
    let placeholder = '';

    if (key === 'entry.default_title_id' || spec.type === 'select') {
      kind = 'select';
      options =
        key === 'entry.default_title_id'
          ? [
              { value: '', label: '跟随发票识别' },
              ...nextScheme.definition.scheme.titles.map((t) => ({
                value: t.id || '',
                label: t.short_name || t.name,
              })),
            ]
          : (spec.enum || []).map((item) => ({ value: item, label: choiceLabels[item] || item }));
    } else if (spec.type === 'boolean') {
      kind = 'boolean';
    } else if (
      key === 'print.default_outputs' ||
      (spec.type === 'multiselect' && key !== 'entry.suggested_tags')
    ) {
      kind = 'multiselect';
      stacked = true;
      options =
        key === 'print.default_outputs'
          ? nextScheme.definition.outputs.map((o) => ({ value: o.id, label: o.label }))
          : (spec.enum || []).map((item) => ({ value: item, label: choiceLabels[item] || item }));
    } else if (key === 'entry.suggested_tags') {
      kind = 'tags';
      stacked = true;
      placeholder = '例如：差旅、办公、已报销';
    } else {
      kind = 'text';
      if (spec.default) placeholder = String(spec.default);
    }

    settingItems[key] = {
      key,
      label: labels[key] || spec.label || key,
      help: settingHelp[key] || '',
      locked,
      baseline,
      initial,
      kind,
      options,
      placeholder,
      stacked,
      rawValue: toRawSettingValue(kind, initial),
    };
  }

  const advKeys = vKeys.filter((key) => policies[key]?.presentation === 'advanced');
  advancedOpen.value = advKeys.some((key) => isSettingDirty(key));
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
  if (!item) return false;
  return !sameValue(getNormalizedSettingValue(item), item.initial);
}

function isSettingCustom(key: string): boolean {
  const item = settingItems[key];
  if (!item || item.locked) return false;
  return !sameValue(getNormalizedSettingValue(item), item.baseline);
}

function resetSetting(key: string): void {
  const item = settingItems[key];
  if (!item) return;
  item.rawValue = toRawSettingValue(item.kind, item.baseline);
}

function toggleMultiselect(item: SettingItemState, value: string, checked: boolean): void {
  const current = Array.isArray(item.rawValue) ? [...(item.rawValue as string[])] : [];
  const next = checked
    ? current.includes(value)
      ? current
      : [...current, value]
    : current.filter((v) => v !== value);
  item.rawValue = next;
}

const dirtyCount = computed(() => {
  let count = 0;
  if (isTitlesDirty.value) count++;
  for (const row of requirementRowsState.value) {
    if (!sameValue(row.value, row.initial)) count++;
  }
  for (const key of visibleSettingKeys.value) {
    if (isSettingDirty(key)) count++;
  }
  return count;
});

watch(
  dirtyCount,
  (count) => {
    props.onSyncFooter(count);
  },
  { immediate: true },
);

const manifest = computed(() => scheme.value.definition.manifest);
const chips = computed(() => [
  `版本 ${scheme.value.package_version}`,
  `${scheme.value.definition.scheme.titles.length} 个抬头`,
  `${scheme.value.definition.materials.length} 类材料`,
  `${scheme.value.definition.outputs.length} 项输出`,
  ...(manifest.value.author ? [`作者 ${manifest.value.author}`] : []),
]);

const fixedMaterials = computed(() => {
  const builtin = ['invoice', 'payment_screenshot', 'physical_image', 'inspection_pdf'];
  const rows: Array<{ id: string; label: string; help: string; state: string }> = [
    { id: 'invoice', label: '发票', help: '发票 PDF 或 XML；始终必需。', state: '必需' },
  ];
  for (const role of scheme.value.definition.materials || []) {
    if (role.presentation === 'hidden') continue;
    if (builtin.includes(role.id) || (role.id === 'other' && !((role.min_count || 0) > 0))) continue;
    const need = (role.min_count || 0) > 0 ? `必需，至少 ${role.min_count} 份` : '可选';
    rows.push({
      id: role.id,
      label: role.label || role.id,
      help: '由方案规定，不能在这里修改。',
      state: need + (role.max_count != null ? `，最多 ${role.max_count} 份` : ''),
    });
  }
  return rows;
});

const groupedSettingSections = computed(() => {
  const policies = scheme.value.definition.scheme.settings || {};
  const grouped = new Set(SETTING_GROUPS.flatMap((g) => g.keys));
  const advSet = new Set(
    visibleSettingKeys.value.filter((key) => policies[key]?.presentation === 'advanced'),
  );
  const mainKeys = (keys: string[]) =>
    keys.filter((key) => visibleSettingKeys.value.includes(key) && !advSet.has(key));
  return [
    ...SETTING_GROUPS.map((g) => ({
      title: g.title === '报账人与收款' && !supportsPayee(scheme.value.definition) ? '报账人' : g.title,
      keys: mainKeys(g.keys),
    })),
    {
      title: '其他设置',
      keys: mainKeys(visibleSettingKeys.value.filter((key) => !grouped.has(key))),
    },
  ].filter((g) => g.keys.length > 0);
});

const advancedKeys = computed(() => {
  const policies = scheme.value.definition.scheme.settings || {};
  return visibleSettingKeys.value.filter((key) => policies[key]?.presentation === 'advanced');
});

const contentSections = computed(() => {
  const def = scheme.value.definition;
  return [
    {
      title: '输出',
      items: def.outputs.map((o) => ({
        primary: o.label,
        secondary: outputTypeLabels[o.type] || o.type,
      })),
    },
    {
      title: '条件规则',
      items: def.rules.map((r) => ({ primary: r.message, secondary: '' })),
    },
  ].filter((s) => s.items.length > 0);
});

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

function addTitle(): void {
  titlesDraft.value.push({ name: '', tax_id: '' });
  nextTick(() => {
    const inputs = titleListRef.value?.querySelectorAll<HTMLInputElement>('[data-tp-name]');
    inputs?.[inputs.length - 1]?.focus();
  });
}

function removeTitle(index: number): void {
  titlesDraft.value.splice(index, 1);
}

function resetTitles(): void {
  titlesDraft.value = titleList(titlesBaseline.value);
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
    const values: Record<string, unknown> = {};
    const clear: string[] = [];
    const changes: Record<string, unknown> = {};
    const requirements: Record<string, boolean> = {};

    if (isTitlesDirty.value) {
      changes.titles = normalizedTitlesDraft.value;
    }
    for (const row of requirementRowsState.value) {
      if (!sameValue(row.value, row.initial)) {
        requirements[row.key] = row.value;
      }
    }
    for (const key of visibleSettingKeys.value) {
      if (!isSettingDirty(key)) continue;
      const item = settingItems[key];
      const value = getNormalizedSettingValue(item);
      if (sameValue(value, item.baseline)) clear.push(key);
      else values[key] = value;
    }
    if (Object.keys(requirements).length) changes.material_requirements = requirements;

    const prevRevision = scheme.value.revision_id;
    const updated = await Api.updateScheme(scheme.value.id, scheme.value.revision_id, {
      ...changes,
      settings: values,
      clear,
    });
    schemes.value = await props.onRefreshState();
    await loadScheme(scheme.value.id);
    if (changes.titles) {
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

    <section class="settings-block">
      <div class="settings-block-title">抬头与税号</div>
      <div :class="['settings-row', 'is-stacked', { 'is-dirty': isTitlesDirty }]">
        <div class="settings-row-copy">
          <b>
            报账抬头
            <small class="setting-flag is-changed" :hidden="!isTitlesCustom">已自定义</small>
            <button type="button" class="link-btn" :hidden="!isTitlesCustom" @click="resetTitles">
              恢复默认
            </button>
          </b>
          <span>
            发票识别与校验按这些抬头、税号进行，可添加其他学校或单位。新添加的抬头保存后，才能在「条目录入」里选为默认抬头。
          </span>
        </div>
        <div class="settings-row-control">
          <div class="settings-titleprofiles">
            <div class="settings-titleprofile-empty" :hidden="titlesDraft.length > 0">
              未配置抬头：只提示明细与金额问题，不按抬头校验。
            </div>
            <div ref="titleListRef" class="settings-titleprofile-list">
              <div
                v-for="(title, idx) in titlesDraft"
                :key="idx"
                class="settings-titleprofile-row"
              >
                <input v-model="title.name" data-tp-name placeholder="抬头名称" aria-label="抬头名称" />
                <input v-model="title.tax_id" data-tp-tax placeholder="税号（可选）" aria-label="税号" />
                <button
                  type="button"
                  class="btn small ghost"
                  data-tp-remove
                  @click="removeTitle(idx)"
                >
                  移除
                </button>
              </div>
            </div>
            <button type="button" class="btn small ghost" @click="addTitle">添加抬头</button>
          </div>
        </div>
      </div>
    </section>

    <section class="settings-block">
      <div class="settings-block-title">材料要求</div>
      <div class="settings-row is-locked">
        <div class="settings-row-copy">
          <b>{{ fixedMaterials[0].label }}</b>
          <span>{{ fixedMaterials[0].help }}</span>
        </div>
        <span class="settings-fixed-required">{{ fixedMaterials[0].state }}</span>
      </div>

      <div
        v-for="req in requirementRowsState"
        :key="req.key"
        :class="['settings-row', { 'is-dirty': !sameValue(req.value, req.initial) }]"
      >
        <div class="settings-row-copy">
          <b>
            {{ req.label }}
            <small class="setting-flag is-changed" :hidden="sameValue(req.value, req.baseline)">
              已自定义
            </small>
            <button
              type="button"
              class="link-btn"
              :hidden="sameValue(req.value, req.baseline)"
              @click="req.value = req.baseline"
            >
              恢复默认
            </button>
          </b>
          <span>{{ req.help }}</span>
        </div>
        <div class="settings-row-control">
          <label class="switch-line">
            <input v-model="req.value" type="checkbox" />
            <span>{{ req.value ? '必需' : '可选' }}</span>
          </label>
        </div>
      </div>

      <div v-for="fixed in fixedMaterials.slice(1)" :key="fixed.id" class="settings-row is-locked">
        <div class="settings-row-copy">
          <b>{{ fixed.label }}</b>
          <span>{{ fixed.help }}</span>
        </div>
        <span class="settings-fixed-required">{{ fixed.state }}</span>
      </div>
    </section>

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
      <div
        v-for="sec in contentSections"
        :key="sec.title"
        class="scheme-contents-section"
      >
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
