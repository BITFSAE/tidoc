import { paymentAiMoney } from './payment/types';
import { Api } from './api';
import { preferenceState } from './workspace/state';
import { taskProgress, toast } from './workspace/common';
import type {
  PaymentAiConfig,
  PaymentAiJobState,
  PaymentAiMaterialInfo,
  PaymentAiPreset,
  PaymentAiProgressHandle,
  PaymentAiRunOptions,
} from './payment/types';

export type {
  PaymentAiConfig,
  PaymentAiJobState,
  PaymentAiMaterialInfo,
  PaymentAiPreset,
  PaymentAiProgressHandle,
  PaymentAiRunOptions,
};

export const PaymentAiUI = (() => {
  const money = (value?: number | null) => paymentAiMoney(value);

  async function run(
    options: PaymentAiRunOptions,
    progress: PaymentAiProgressHandle | null = null,
  ): Promise<PaymentAiJobState> {
    const owned = !progress;
    const handle: PaymentAiProgressHandle = progress || taskProgress('付款截图 AI 识别：准备中…');
    try {
      const job = await Api.startPaymentAi(options.paths || null, options.entryIds || null) as PaymentAiJobState;
      // Cancelling stops queued uploads; requests already sent finish and may still be billed.
      handle.cancelable?.(() => Api.cancelPaymentAi(job.id).catch(() => {}));
      let state: PaymentAiJobState;
      do {
        state = await Api.paymentAiProgress(job.id) as PaymentAiJobState;
        const parts = [`付款截图 AI 识别 ${state.completed}/${state.total} 张`, `进行中 ${state.active}`, `排队 ${state.queued}`];
        if (state.failed) parts.push(`失败 ${state.failed}`);
        if (state.cancelled_count) parts.push(`已取消 ${state.cancelled_count}`);
        if (state.cached) parts.push(`缓存 ${state.cached}`);
        if (state.retrying) parts.push(`重试 ${state.retrying}`);
        parts.push(`${Math.round(state.elapsed)} 秒`, `估算 ${money(state.cost)}${state.unknown_cost ? ' 起' : ''}`);
        handle.update(parts.join(' · '));
        handle.fraction?.(state.completed, state.total);
        if (!state.done) await new Promise((resolve) => setTimeout(resolve, 300));
      } while (!state.done);
      handle.cancelable?.();
      if (state.error) throw new Error(state.error);
      const failures = state.results.filter((row) => row.error && !row.cancelled);
      if (failures.length) toast(`${failures.length} 张识别失败：${failures[0].error}`, 'err');
      else if (state.cancelled_count) toast(`已取消 ${state.cancelled_count} 张，可稍后在「云识别」中继续`, 'ok');
      return state;
    } finally {
      handle.cancelable?.();
      if (owned) handle.close();
    }
  }

  // Run recognition before saving so the backend only adopts results and never waits on the network.
  async function prepare(paths: string[], progress: PaymentAiProgressHandle | null = null): Promise<string | null> {
    if (!preferenceState.paymentAiEnabled || !paths?.length) return null;
    return (await run({ paths }, progress)).id;
  }

  async function enrich<T extends PaymentAiMaterialInfo>(
    infos: T[],
    progress: PaymentAiProgressHandle | null = null,
  ): Promise<T[]> {
    if (!preferenceState.paymentAiEnabled) return infos;
    const paths = infos.filter((row) => row.type === 'payment_screenshot').map((row) => row.path);
    if (!paths.length) return infos;
    const job = await run({ paths }, progress);
    const byPath = new Map(job.results.filter((row) => !row.cancelled).map((row) => [row.path, row]));
    return infos.map((info) => {
      const row = byPath.get(info.path);
      return row
        ? {
            ...info,
            payment_ai_job_id: job.id,
            paid_amount: row.result?.amount || '',
            payment_ai: row.result,
            warning: [info.warning, row.error || row.message].filter(Boolean).join('；'),
          }
        : info;
    });
  }

  return { run, prepare, enrich, money };
})();
