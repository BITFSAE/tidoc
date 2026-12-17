import { reactive } from 'vue';
import { Api, type Batch, type Entry, type EntryFilters, type Profile } from '../../api';
import { batchState, entryState, filterState, preferenceState, profileState } from '../state';
import { esc, TITLE_SHORT, configuredTitleNames } from '../common';
import { inUnbatchedView, inArchivedView, actualBatchId } from '../filters';

export interface ScopeFilterOptions {
  business_types?: string[];
  has_missing_passenger?: boolean;
  tags?: string[];
  titles?: string[];
  profile_ids?: string[];
}

export interface TitleOptionItem {
  value: string;
  label: string;
}

export interface ProfileOptionItem {
  id: string;
  name: string;
}

export interface FilterOptionsState {
  toolbarMounted: boolean;
  titles: TitleOptionItem[];
  hasCustomTitle: boolean;
  profiles: ProfileOptionItem[];
  profileChipHidden: boolean;
  tags: string[];
  tagChipHidden: boolean;
  checkAllowed: string[] | null;
  notesAllowed: string[] | null;
  paymentCountAllowed: string[] | null;
}

type ViewFilterEntry = Partial<Entry>;

export const filterOptionsState = reactive<FilterOptionsState>({
  toolbarMounted: false,
  titles: [],
  hasCustomTitle: false,
  profiles: [],
  profileChipHidden: true,
  tags: [],
  tagChipHidden: true,
  checkAllowed: null,
  notesAllowed: null,
  paymentCountAllowed: null,
});

export function currentScopeFilters(): EntryFilters {
  const scope: EntryFilters = {};
  if (inUnbatchedView()) scope.unbatched = true;
  else if (inArchivedView()) scope.archived_only = true;
  else if (batchState.batchFilter) scope.batch_id = batchState.batchFilter;
  else scope.active_only = true;
  return scope;
}

export function applyTagOptions(
  scopeOpts: ScopeFilterOptions | null = filterState.scopeOptions,
  viewEntries: ViewFilterEntry[] | null = null,
): void {
  const cur = filterState.tagFilter || '';
  const scopeTags = Array.isArray(scopeOpts?.tags) ? scopeOpts.tags : batchState.allTags;
  let tags = scopeTags;
  if (Array.isArray(viewEntries) && viewEntries.length > 0 && !cur) {
    const viewTags = new Set(viewEntries.flatMap((e) => e.tags || []).filter(Boolean));
    tags = scopeTags.filter((t) => viewTags.has(t));
  }
  // 选项在取列表之前刷新：当前标签不在范围里就清掉，避免留下看不见的筛选条件。
  if (cur && !scopeTags.includes(cur)) filterState.tagFilter = '';
  const activeTag = filterState.tagFilter || '';
  filterOptionsState.tags = [...tags];
  // 没有标签或只有一个标签时筛选没有意义，和报账人下拉一样收起。
  filterOptionsState.tagChipHidden = !activeTag && tags.length <= 1 && filterState.groupBy !== 'tag';
}

export async function refreshTagOptions(): Promise<void> {
  try { batchState.allTags = await Api.listTags(); } catch (e) { batchState.allTags = []; }
  applyTagOptions(filterState.scopeOptions, filterState.viewTypesKnown ? entryState.entries : null);
}

export function applyTitleOptions(
  batch: Partial<Batch> | null = null,
  scopeOpts: ScopeFilterOptions | null = filterState.scopeOptions,
  viewEntries: ViewFilterEntry[] | null = null,
): void {
  const configured = configuredTitleNames();
  const current = filterState.activeTitle;
  let titles: string[];
  if (Array.isArray(scopeOpts?.titles)) {
    const scopeSet = new Set(scopeOpts.titles);
    titles = [
      ...configured.filter((title) => scopeSet.has(title)),
      ...scopeOpts.titles.filter((title) => !configured.includes(title)),
    ];
  } else if (actualBatchId()) {
    titles = filterState.titleOptions.filter((title) => (batch?.stats?.by_title?.[title] || 0) > 0);
  } else {
    titles = filterState.titleOptions;
  }
  if (Array.isArray(viewEntries) && viewEntries.length > 0 && !current) {
    const viewTitles = new Set(viewEntries.map((e) => (e.title || '').trim()).filter(Boolean));
    titles = titles.filter((title) => viewTitles.has(title));
  }
  filterState.activeTitle = (current && (titles.includes(current) || (scopeOpts?.titles || []).includes(current))) ? current : '';
  const shortMap = TITLE_SHORT as Record<string, string>;
  filterOptionsState.titles = titles.map((value) => ({
    value,
    label: shortMap[value] || value,
  }));
  filterOptionsState.hasCustomTitle = titles.some((title) => !configured.includes(title));
}

export async function refreshTitleOptions(
  batchRequest: Promise<Batch> | null = null,
  isCurrent: () => boolean = () => true,
): Promise<void> {
  try {
    if (typeof Api.scopeFilterOptions === 'function') {
      const [scopeOpts, batch, usedTitles] = await Promise.all([
        Api.scopeFilterOptions(currentScopeFilters()) as Promise<ScopeFilterOptions>,
        batchRequest,
        Api.listTitles(),
      ]);
      if (!isCurrent()) return;
      filterState.scopeOptions = scopeOpts;
      const configured = configuredTitleNames();
      // 筛选候选按范围收窄，录入和导入使用的抬头目录仍保留全库值。
      filterState.titleOptions = [...configured, ...usedTitles.filter((title) => !configured.includes(title))];
      applyTitleOptions(batch, scopeOpts);
      applyProfileOptions(scopeOpts);
      applyTagOptions(scopeOpts);
      return;
    }
    const [usedTitles, batch] = await Promise.all([Api.listTitles(), batchRequest]);
    if (!isCurrent()) return;
    const configured = configuredTitleNames();
    const customTitles = usedTitles.filter((title) => !configured.includes(title));
    // 全库抬头仍供新建条目等入口使用，只有筛选下拉按当前批次与条目收窄。
    filterState.titleOptions = [...configured, ...customTitles];
    applyTitleOptions(batch);
  } catch (e) {
    // 抬头选项刷新失败不阻断条目列表，保留当前静态选项。
  }
}

export function knownTitleValues(): string[] {
  return [...new Set([
    ...configuredTitleNames(),
    ...filterState.titleOptions,
    ...entryState.entries.map((entry) => entry.title).filter(Boolean),
    preferenceState.defaultEntryTitle,
  ].filter(Boolean))];
}

export function titleChoiceOptions(selected = '', autoLabel = '自动识别'): string {
  const titles = [...new Set([...knownTitleValues(), selected].filter(Boolean))];
  return `<option value="">${esc(autoLabel)}</option>` + titles.map((title) =>
    `<option value="${esc(title)}"${title === selected ? ' selected' : ''}>${esc((TITLE_SHORT as Record<string, string>)[title] || title)}</option>`
  ).join('');
}

export function setProfileChipHidden(profiles: Array<Pick<Profile, 'id'>>): void {
  filterOptionsState.profileChipHidden = profiles.length <= 1 && !filterState.profileFilter && filterState.groupBy !== 'profile';
}

export function applyProfileOptions(
  scopeOpts: ScopeFilterOptions | null = filterState.scopeOptions,
  viewEntries: ViewFilterEntry[] | null = null,
): void {
  const current = filterState.profileFilter;
  const scopeSet = Array.isArray(scopeOpts?.profile_ids) ? new Set(scopeOpts.profile_ids) : null;
  let profiles = scopeSet ? profileState.profiles.filter((p) => scopeSet.has(p.id)) : profileState.profiles;
  if (Array.isArray(viewEntries) && viewEntries.length > 0 && !current) {
    const viewSet = new Set(viewEntries.map((e) => e.profile_id).filter(Boolean));
    profiles = profiles.filter((p) => viewSet.has(p.id));
  }
  const allowedIds = new Set(profiles.map((p) => p.id));
  const nextVal = allowedIds.has(current) ? current : '';
  filterState.profileFilter = nextVal;
  filterOptionsState.profiles = profiles.map((p) => ({ id: p.id, name: p.name }));
  setProfileChipHidden(profiles);
}

export function renderProfileSelects(): void {
  applyProfileOptions(filterState.scopeOptions, filterState.viewTypesKnown ? entryState.entries : null);
}

export function syncStaticAdvancedOptions(entries: ViewFilterEntry[] | null): void {
  const list = Array.isArray(entries) ? entries : [];
  if (!list.length) {
    filterOptionsState.checkAllowed = null;
    filterOptionsState.notesAllowed = null;
    filterOptionsState.paymentCountAllowed = null;
    return;
  }
  filterOptionsState.checkAllowed = [...new Set(list.map((e) => e.check_status || 'pass'))];
  const notesAllowed: string[] = [];
  if (list.some((e) => !!(e.fields?.notes?.current || '').trim())) notesAllowed.push('yes');
  if (list.some((e) => !(e.fields?.notes?.current || '').trim())) notesAllowed.push('no');
  filterOptionsState.notesAllowed = notesAllowed;
  const paymentCountAllowed: string[] = [];
  if (list.some((e) => !Number(e.attachment_types?.payment_screenshot || 0))) paymentCountAllowed.push('none');
  if (list.some((e) => Number(e.attachment_types?.payment_screenshot || 0) > 1)) paymentCountAllowed.push('multiple');
  filterOptionsState.paymentCountAllowed = paymentCountAllowed;
}

export function syncViewFilterControls(entries: ViewFilterEntry[] | null): void {
  applyTitleOptions(batchState.currentBatch, filterState.scopeOptions, entries);
  applyProfileOptions(filterState.scopeOptions, entries);
  applyTagOptions(filterState.scopeOptions, entries);
  syncStaticAdvancedOptions(entries);
}
