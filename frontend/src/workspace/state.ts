import type { InvoiceRecognitionNotice } from './filters';
import type { ArchivedSearchMatches } from '../entries/types';
import type { ScopeFilterOptions, UpdateRuntime } from './startup';
import type { Entry, Batch, Profile } from '../api';
import type { SchemeRecord, TitleProfile } from '../adapter/types';
import type { RailwayFilterOptions } from '../railway/types';
import type { OcrComponentStatus, UpdateStatus } from '../settings/types';
import type { ModalApi } from './modal';
import { proxyRefs, shallowReactive, toRefs } from 'vue';

export const profileState = shallowReactive({
  scheme: null as SchemeRecord | null,
  schemes: [] as SchemeRecord[],
  profiles: [] as Profile[],
  profilesLoaded: false,
  profileById: {} as Record<string, Profile>,
  currentProfileId: null as string | null,
  titleProfiles: [] as TitleProfile[],
  multiClaimantMode: false,
});

export const filterState = shallowReactive({
  activeTitle: '',
  profileFilter: '',
  reviewFilter: '',
  trainFilter: '',
  keyword: '',
  amountMin: '',
  amountMax: '',
  dateFrom: '',
  dateTo: '',
  checkFilter: '',
  sortField: 'updated',
  titleOptions: [] as string[],
  quickView: 'all',
  checkCategory: '',         // 「识别提醒」视图里选中的提醒类别，'' 为全部，'reviewed' 为已核对
  checkCategoryCounts: null as Record<string, number> | null, // 「识别提醒」视图各类别的条目数，其他视图为 null
  hasRailway: false,
  hasGeneral: true,
  viewTypesKnown: false,
  viewHasRailway: false,
  viewHasGeneral: false,
  scopeOptions: null as ScopeFilterOptions | null,
  railwayOptions: null as RailwayFilterOptions | null,
  groupBy: 'none',       // 'none' | 'profile' | 'title' | 'tag' | 'passenger' | 'corridor' —— 列表分组浏览
  groupByExplicit: false, // 用户是否自己选过分组；未选过时多个报账人默认按报账人分组
  sortDir: 'desc' as 'asc' | 'desc',       // 'asc' | 'desc' —— 换排序字段时回到该字段的常用方向
  tagFilter: '',         // 工具栏筛选：按标签
  notesFilter: '' as '' | 'yes' | 'no',       // 高级筛选：'' | 'yes' | 'no'（有 / 无记账备注）
  paymentCountFilter: '', // 高级筛选：'' | 'none' | 'multiple'（没有 / 多张付款截图）
});

export const entryState = shallowReactive({
  entries: [] as Entry[],
  activeDetailEntryId: null as string | null,
  activeDetailModal: null as ModalApi | null,
  archivedSearchMatches: null as ArchivedSearchMatches | null, // 搜索非归档范围时，已归档中的匹配统计
  invoiceRecognitionNotice: null as InvoiceRecognitionNotice | null,
});

export const selectionState = shallowReactive({
  selected: shallowReactive(new Set<string>()),
  lastSelectedId: null as string | null,
  focusedEntryId: null as string | null,
});

export const batchState = shallowReactive({
  batchFilter: '',       // 当前聚焦的批次 id；'unbatched' 未进批次；'archived' 已归档
  batches: [] as Batch[],           // 批次列表缓存
  unbatchedCount: 0,     // 未进任何批次的条目数
  currentBatch: null as Batch | null,    // 当前批次详情（含批次级催办备注）
  hubScopeBatchId: '',   // 当前已计算共享审核计数的批次 id
  hubScopeEntries: null as Entry[] | null, // 当前批次回落到共享审核筛选前的范围条目（用于跟随筛选范围统计数量）
  allTags: [] as string[],           // 全库用过的标签
});

export const preferenceState = shallowReactive({
  density: 'comfortable',
  themeMode: document.documentElement.dataset.themeMode || 'system',
  paymentAiEnabled: false,   // 添加付款截图时自动识别
  paymentAiAvailable: false, // Key 已保存，可在「云识别」里手动识别
  defaultPaidToInvoice: true,
  defaultEntryTitle: '',
  materialRequirements: {} as Record<string, boolean>,
  verificationWatchDirectory: '',
  verificationTrashSource: false,
  verificationAutoCaptcha: true,     // 设置里的「用 AI 自动填写验证码」总开关
  verificationAutoSupported: false,  // 当前系统支持自动保存查验单
  showCreatedAt: false,
  qrTipDismissed: false, // 「可以拖入取票二维码」的说明是否已被关掉
});

export const updateState = shallowReactive({
  updateStatus: null as UpdateStatus | null,
  coreUpdateRuntime: null as UpdateRuntime | null,
  ocrStatus: null as OcrComponentStatus | null,      // 阿里云 OCR：组件安装 + 密钥配置状态（本地检查，不联网）
});

// 供跨模块调用和文档截图使用。通过引用读写各模块的同一份状态。
export const State = proxyRefs({
  ...toRefs(profileState),
  ...toRefs(filterState),
  ...toRefs(entryState),
  ...toRefs(selectionState),
  ...toRefs(batchState),
  ...toRefs(preferenceState),
  ...toRefs(updateState),
});
