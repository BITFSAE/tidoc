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

export interface PaymentAiResultItem {
  name: string;
  amount?: string;
  status: string;
  message?: string;
}

export interface PaymentAiResultView {
  items: PaymentAiResultItem[];
  compare_to: 'paid' | 'invoice' | string;
  recognized_total: string;
  paid: string;
  paid_source?: string;
  invoice_total: string;
  mismatch: boolean;
  settled: boolean;
  needs_review?: boolean;
  enabled: boolean;
  available: boolean;
}
