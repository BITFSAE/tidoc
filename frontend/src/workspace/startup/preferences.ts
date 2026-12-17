import { Api } from '../../api';
import { AdapterUI } from '../../adapter-ui';
import { RailwayUI } from '../../railway-ui';
import { loadQrTipPreference } from '../../qr-ticket';
import { batchState, filterState, preferenceState, profileState } from '../state';
import {
  $,
  MULTI_CLAIMANT_KEY,
  DEFAULT_ENTRY_TITLE_KEY,
  THEME_KEY,
  VERIFICATION_WATCH_DIR_KEY,
  SHOW_CREATED_AT_KEY,
  VIEW_BATCH_FILTER_KEY,
  VIEW_GROUP_BY_KEY,
  VIEW_GROUP_BY_EXPLICIT_KEY,
  VIEW_SORT_KEY,
  VIEW_SORT_DIR_KEY,
  VIEW_GROUP_BY_MODES,
  VIEW_SORT_FIELDS,
  normalizeThemeMode,
  applyTheme,
} from '../common';
import { SORT_DEFAULT_DIR, syncSortDirButton } from '../filters';
import { syncGroupingControls } from '../entries';
import { applyOcrUiVisibility } from '../startup';
import { filterOptionsState } from './filterOptions';

export async function loadWorkflowPreferences(): Promise<void> {
  const local = localStorage.getItem(MULTI_CLAIMANT_KEY);
  const localTheme = normalizeThemeMode(localStorage.getItem(THEME_KEY));
  const legacyVerificationWatch = localStorage.getItem(VERIFICATION_WATCH_DIR_KEY) || '';
  profileState.multiClaimantMode = local === '1';
  try {
    const [multiMode, themeMode, verification, showCreatedAt] = await Promise.all([
      Api.appPreference(MULTI_CLAIMANT_KEY, local || ''),
      Api.appPreference(THEME_KEY, localTheme),
      Api.invoiceVerificationPreferences(),
      Api.appPreference(SHOW_CREATED_AT_KEY, '0'),
    ]);
    profileState.multiClaimantMode = multiMode === '1';
    preferenceState.showCreatedAt = showCreatedAt === '1';
    applyTheme(themeMode, { persist: true });
    await AdapterUI.refresh();
    preferenceState.verificationWatchDirectory = verification.watch_directory || '';
    preferenceState.verificationTrashSource = !!verification.trash_source_after_archive;
    preferenceState.verificationAutoCaptcha = verification.auto_captcha !== false;
    preferenceState.verificationAutoSupported = !!verification.auto_captcha_supported;
    applyOcrUiVisibility();
    if (!preferenceState.verificationWatchDirectory && legacyVerificationWatch) {
      const migrated = await Api.setInvoiceVerificationPreferences({
        watch_directory: legacyVerificationWatch,
      });
      preferenceState.verificationWatchDirectory = migrated.watch_directory || '';
    }
    if (legacyVerificationWatch) localStorage.removeItem(VERIFICATION_WATCH_DIR_KEY);
    if (multiMode) localStorage.setItem(MULTI_CLAIMANT_KEY, multiMode);
    if (preferenceState.defaultEntryTitle) localStorage.setItem(DEFAULT_ENTRY_TITLE_KEY, preferenceState.defaultEntryTitle);
  } catch (e) {}
  await loadQrTipPreference();
}

// 视图状态写入后不阻塞界面；测试可等待 flushViewPreferences() 确认落盘。
export const pendingViewWrites: Promise<void>[] = [];
export function persistViewPreference(key: string, value: string | number | boolean | null | undefined): Promise<void> {
  const text = String(value == null ? '' : value);
  try { localStorage.setItem(key, text); } catch (e) {}
  const write = (async () => {
    try { await Api.setAppPreference(key, text); } catch (e) {}
  })();
  pendingViewWrites.push(write);
  if (pendingViewWrites.length > 24) pendingViewWrites.splice(0, pendingViewWrites.length - 24);
  return write;
}

export function flushViewPreferences(): Promise<void[]> {
  return Promise.all(pendingViewWrites.slice());
}

// 以 SQLite 偏好为准，读不到时退回 localStorage；两者都没有时返回默认值。
export async function readViewPreference(key: string, fallback = ''): Promise<string> {
  let local = '';
  try { local = localStorage.getItem(key) || ''; } catch (e) {}
  try {
    const stored = await Api.appPreference(key, local || fallback);
    return stored || local || fallback;
  } catch (e) {
    return local || fallback;
  }
}

export function applySortPreference(field: string): boolean {
  if (!VIEW_SORT_FIELDS.includes(field)) return false;
  filterState.sortField = field;
  if (!filterOptionsState.toolbarMounted) {
    const select = $<HTMLSelectElement>('#sortSelect');
    if (select) select.value = field;
  }
  return true;
}

// 恢复上次查看的批次、分组与排序；先于批次和条目请求执行，避免先显示全量再跳转。
export async function loadViewPreferences(): Promise<void> {
  const [batchFilter, groupBy, groupByExplicit, sort, sortDir] = await Promise.all([
    readViewPreference(VIEW_BATCH_FILTER_KEY),
    readViewPreference(VIEW_GROUP_BY_KEY),
    readViewPreference(VIEW_GROUP_BY_EXPLICIT_KEY),
    readViewPreference(VIEW_SORT_KEY),
    readViewPreference(VIEW_SORT_DIR_KEY),
  ]);
  batchState.batchFilter = String(batchFilter || '');
  filterState.groupByExplicit = groupByExplicit === '1';
  filterState.groupBy = filterState.groupByExplicit && VIEW_GROUP_BY_MODES.includes(groupBy) ? groupBy : 'none';
  // 没有铁路模块时「乘车人」「往返」分组不可用，直接退回不分组。
  if ((filterState.groupBy === 'passenger' || filterState.groupBy === 'corridor') && typeof RailwayUI === 'undefined') {
    filterState.groupBy = 'none';
  }
  const restoredSort = applySortPreference(sort) ? sort : '';
  const savedDir = sortDir === 'asc' || sortDir === 'desc' ? sortDir : '';
  // 排序字段没有恢复时按默认字段的方向，避免带着别的字段的方向。
  filterState.sortDir = restoredSort ? (savedDir || SORT_DEFAULT_DIR[restoredSort] || 'desc') : 'desc';
  syncSortDirButton();
  syncGroupingControls();
  // 铁路分组与「乘车时间」是否可用要等列表范围确定后再由 RailwayUI 校准，启动时不提前重置。
}

// 启动时套用用户在设置里选的默认抬头 / 密度
export function applyPreferences(): void {
  applyTheme(localStorage.getItem(THEME_KEY));
  const dt = localStorage.getItem('tidoc.defaultTitle') || '';
  if (dt) filterState.activeTitle = dt;
  const dd = localStorage.getItem('tidoc.defaultDensity');
  if (dd) preferenceState.density = dd;
}
