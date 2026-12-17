export interface PaymentAiPreset {
  base_url: string;
  model: string;
  label: string;
  keyUrl: string;
}

export interface PaymentAiPricing {
  known?: boolean;
  input?: number | string;
  output?: number | string;
  updated?: string;
  period?: string;
  calendar_known?: boolean;
  url?: string;
}

export interface PaymentAiConfig {
  provider: string;
  base_url: string;
  model: string;
  concurrency: number;
  input_price: number;
  output_price: number;
  requirements: string;
  prompt: string;
  default_prompt: string;
  custom_base_url?: string;
  custom_model?: string;
  key_configured: boolean;
  key_masked?: string;
  balance_supported?: boolean;
  enabled: boolean;
  available?: boolean;
  pricing?: PaymentAiPricing;
  estimated_per_100?: number | null;
  total_calls?: number;
  total_estimated_cost?: number | null;
  estimate_basis?: string;
  estimate_count?: number;
  budget_tokens?: [number, number] | number[];
}

export interface PaymentAiSettingsValues {
  provider: string;
  base_url: string;
  model: string;
  concurrency: number;
  requirements: string;
  prompt: string;
  input_price: number;
  output_price: number;
  enabled?: boolean;
}

export interface PaymentAiBalanceRow {
  currency: string;
  total: string | number;
  topped_up: string | number;
  granted: string | number;
}

export interface PaymentAiBalanceResponse {
  available: boolean;
  balances: PaymentAiBalanceRow[];
}

export interface PaymentAiProgressHandle {
  update: (message: string) => void;
  fraction?: (done: number, total: number) => void;
  cancelable?: (onCancel: (() => void) | null) => void;
  close: () => void;
}

export interface PaymentAiRunOptions {
  paths?: string[] | null;
  entryIds?: string[] | null;
}

export interface PaymentAiJobResultRow {
  path?: string;
  error?: string;
  cancelled?: boolean;
  message?: string;
  result?: {
    amount?: string;
    [key: string]: unknown;
  };
}

export interface PaymentAiSummaryEntry {
  entry_id: string;
  label: string;
  count: number;
  recognized_total?: number | string | null;
  applied?: number | string | null;
  notes?: string[];
}

export interface PaymentAiJobState {
  id: string;
  done: boolean;
  completed: number;
  total: number;
  active: number;
  queued: number;
  failed: number;
  cancelled_count: number;
  cached: number;
  retrying: number;
  elapsed: number;
  cost: number | null;
  unknown_cost?: boolean;
  error?: string;
  results: PaymentAiJobResultRow[];
  entries?: PaymentAiSummaryEntry[];
}

export interface PaymentAiMaterialInfo {
  path: string;
  type: string;
  warning?: string;
  payment_ai_job_id?: string;
  paid_amount?: string;
  payment_ai?: unknown;
  [key: string]: unknown;
}

export const PAYMENT_AI_PRESETS: Record<string, PaymentAiPreset> = {
  deepseek: {
    base_url: 'https://api.deepseek.com',
    model: 'deepseek-flash',
    label: 'DeepSeek Flash（推荐）',
    keyUrl: 'https://platform.deepseek.com/api_keys',
  },
  qwen: {
    base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen3.8-flash',
    label: 'Qwen Flash',
    keyUrl: 'https://bailian.console.aliyun.com/',
  },
  custom: { base_url: '', model: '', label: '', keyUrl: '' },
};

// Estimates are small; show cents, and say "under ¥0.01" instead of a row of zeros.
export function paymentAiMoney(value: number | null | undefined): string {
  return value == null
    ? '未设置单价'
    : !value
      ? '¥0'
      : value < 0.01
        ? '不到 ¥0.01'
        : `¥${Number(value).toFixed(2)}`;
}

export function providerDisplayName(provider: string): string {
  return (PAYMENT_AI_PRESETS[provider]?.label || '').replace(/（.*）$/, '') || '其他兼容服务';
}

export function buildCostText(cfg: Partial<PaymentAiConfig>): string {
  const p = cfg.pricing || {};
  const parts = cfg.estimated_per_100 == null
    ? ['在高级选项填写单价后显示']
    : [
        `${p.period || ''}${['高峰', '低谷'].includes(p.period || '') ? '（北京时间）' : ''}`,
        `100 张约 ${paymentAiMoney(cfg.estimated_per_100)}`,
      ];
  if (cfg.total_calls) {
    parts.push(`累计调用 ${cfg.total_calls} 次，约 ${paymentAiMoney(cfg.total_estimated_cost)}`);
  }
  return parts.join(' · ');
}

export function buildPricingNotes(cfg: Partial<PaymentAiConfig>): string[] {
  const p = cfg.pricing || {};
  const custom = cfg.provider === 'custom';
  const notes: string[] = [];
  if (p.known && !custom) {
    notes.push(`当前单价：输入 ¥${p.input} / 输出 ¥${p.output}，每百万 Token，${p.updated || ''} 核对。`);
  }
  if (p.period === '高峰' || p.period === '低谷') {
    notes.push(
      'DeepSeek 高峰为北京时间周一至周五 9–12 时、14–18 时，节假日除外；低谷半价。'
      + (p.calendar_known ? '' : '本年度节假日未更新，按工作日估算。'),
    );
  }
  if (cfg.estimated_per_100 != null) {
    const budget = cfg.budget_tokens || [0, 0];
    const basis = cfg.estimate_basis === 'recent'
      ? `估算按本机已识别 ${cfg.estimate_count} 张的平均用量`
      : `还没有识别记录，估算按每张约 ${budget[0]} 输入、${budget[1]} 输出 Token`;
    notes.push(`${basis}，命中服务商缓存的部分按缓存价计；以服务商账单为准。`);
  }
  notes.push('Key 只保存在本机，不随绑定包、报账方案导出。');
  return notes;
}
