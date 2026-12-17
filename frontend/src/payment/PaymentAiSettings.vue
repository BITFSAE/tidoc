<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { Api } from '../api';
import SelectField from '../select/SelectField.vue';
import type { SelectOptionItem } from '../select/types';
import { toast } from '../workspace/common';
import { preferenceState } from '../workspace/state';
import {
  PAYMENT_AI_PRESETS,
  buildCostText,
  buildPricingNotes,
  providerDisplayName,
  type PaymentAiBalanceResponse,
  type PaymentAiConfig,
  type PaymentAiSettingsValues,
} from './types';

const props = defineProps<{
  initial: PaymentAiConfig;
}>();

const cfg = ref<PaymentAiConfig>({ ...props.initial });
const balanceFor = ref<string | null>(null); // 余额属于哪把 Key；换了 Key 或服务商就不再显示旧余额
const balanceText = ref('查询余额');
const balanceTitle = ref('');
const balanceBusy = ref(false);
const errorMessage = ref('');
const isSaving = ref(false);
const advancedOpen = ref(false);
const apiKeyInput = ref('');
const baseInputRef = ref<HTMLInputElement | null>(null);

const form = reactive({
  provider: cfg.value.provider || 'deepseek',
  base_url: cfg.value.base_url || '',
  model: cfg.value.model || '',
  concurrency: String(cfg.value.concurrency ?? ''),
  input_price: String(cfg.value.input_price ?? ''),
  output_price: String(cfg.value.output_price ?? ''),
  requirements: cfg.value.requirements || '',
  prompt: cfg.value.prompt || cfg.value.default_prompt || '',
});

function syncFormFromCfg(): void {
  const next = cfg.value;
  form.provider = next.provider || 'deepseek';
  form.base_url = next.base_url || '';
  form.model = next.model || '';
  form.concurrency = String(next.concurrency ?? '');
  form.input_price = String(next.input_price ?? '');
  form.output_price = String(next.output_price ?? '');
  form.requirements = next.requirements || '';
  form.prompt = next.prompt || next.default_prompt || '';
}

watch(
  () => cfg.value.key_masked,
  (masked) => {
    if (balanceFor.value !== masked) {
      balanceText.value = '查询余额';
      balanceTitle.value = '';
      balanceFor.value = null;
    }
  },
);

const providerOptions: readonly SelectOptionItem[] = Object.entries(PAYMENT_AI_PRESETS).map(
  ([value, preset]) => ({
    value,
    label: preset.label || '其他兼容服务',
  }),
);
const isCustom = computed(() => cfg.value.provider === 'custom');
const keyLinkHidden = computed(() => !PAYMENT_AI_PRESETS[cfg.value.provider]?.keyUrl);
const keyStatusText = computed(() => (
  cfg.value.key_configured
    ? `已保存 ${cfg.value.key_masked || ''}`
    : isCustom.value && !cfg.value.base_url
      ? '先在高级选项填写接口地址'
      : '未保存'
));
const keyPlaceholder = computed(() => (
  cfg.value.key_configured
    ? '留空保留当前 Key'
    : `${providerDisplayName(cfg.value.provider)} API Key`
));
const balanceHidden = computed(() => !(cfg.value.balance_supported && cfg.value.key_configured));
const enabledChecked = computed(() => Boolean(cfg.value.enabled && cfg.value.key_configured));
const enabledLabel = computed(() => (
  enabledChecked.value ? '已开启' : cfg.value.key_configured ? '已关闭' : '先保存 Key'
));
const costText = computed(() => buildCostText(cfg.value));
const pricingNotes = computed(() => buildPricingNotes(cfg.value));
const promptStateText = computed(() => (cfg.value.prompt ? '已修改' : '默认'));

function openLink(url: string): void {
  Api.openExternalUrl(url).catch((error: Error) => toast(error.message, 'err'));
}

function values(): PaymentAiSettingsValues {
  return {
    provider: form.provider,
    base_url: form.base_url.trim(),
    model: form.model.trim(),
    concurrency: Number(form.concurrency),
    requirements: form.requirements.trim(),
    prompt: form.prompt.trim(),
    input_price: Number(form.input_price),
    output_price: Number(form.output_price),
  };
}

// changes 覆盖当前表单值；只有开关传 enabled，其余保存不改自动识别。
// 连续修改时只让最后一次保存的结果生效，避免较早的响应覆盖较新的编辑。
let saveSeq = 0;
async function save(
  changes: Partial<PaymentAiSettingsValues> = {},
  { key = null as string | null, clear = false, done = '' } = {},
): Promise<void> {
  const seq = ++saveSeq;
  errorMessage.value = '';
  isSaving.value = true;
  let saved = false;
  try {
    const wasEnabled = cfg.value.enabled;
    const next = await Api.savePaymentAiSettings({ ...values(), ...changes }, key, clear) as PaymentAiConfig;
    if (seq !== saveSeq) return;
    cfg.value = next;
    saved = true;
    apiKeyInput.value = '';
    preferenceState.paymentAiEnabled = Boolean(next.enabled && next.available);
    preferenceState.paymentAiAvailable = Boolean(next.available);
    const note = wasEnabled && !next.enabled && !('enabled' in changes) ? '，自动识别已关闭' : '';
    if (done) toast(done + note, 'ok');
  } catch (error) {
    if (seq === saveSeq) errorMessage.value = (error as Error).message;
  } finally {
    if (seq === saveSeq) {
      isSaving.value = false;
      // 保存失败时保留用户输入，只有成功保存后才按服务端数据重绘。
      if (saved) syncFormFromCfg();
    }
  }
}

function onProviderChange(selected: string): void {
  form.provider = selected;
  const preset = selected === 'custom'
    ? { base_url: cfg.value.custom_base_url || '', model: cfg.value.custom_model || '' }
    : PAYMENT_AI_PRESETS[selected];
  if (selected === 'custom') {
    advancedOpen.value = true;
    if (!preset.base_url) setTimeout(() => baseInputRef.value?.focus());
  }
  save(
    { base_url: preset.base_url, model: preset.model },
    { done: `已切换到「${providerDisplayName(selected)}」` },
  );
}

function resetPrompt(): void {
  save({ prompt: '' }, { done: '已恢复默认提示词' });
}

function onFieldChange(): void {
  save({}, { done: '已保存' });
}

// 只在点击时向 DeepSeek 查询，打开设置不联网。
async function queryBalance(): Promise<void> {
  balanceBusy.value = true;
  balanceText.value = '查询中…';
  try {
    const data = await Api.paymentAiBalance() as PaymentAiBalanceResponse;
    const rows = data.balances.map((row) => `${row.currency === 'CNY' ? '¥' : row.currency + ' '}${row.total}`);
    balanceText.value = `余额 ${rows.join(' / ') || '¥0.00'}${data.available ? '' : '（不足）'} · 刷新`;
    balanceTitle.value = data.balances.map((row) => `充值 ${row.topped_up}，赠送 ${row.granted}`).join('；');
    balanceFor.value = cfg.value.key_masked || null;
    errorMessage.value = '';
  } catch (error) {
    balanceText.value = '查询余额';
    errorMessage.value = (error as Error).message;
  } finally {
    balanceBusy.value = false;
  }
}

function openKeyLink(): void {
  const url = PAYMENT_AI_PRESETS[cfg.value.provider]?.keyUrl;
  if (url) openLink(url);
}

function openPriceLink(): void {
  const url = cfg.value.pricing?.url;
  if (url) openLink(url);
}

function saveKey(): void {
  const key = apiKeyInput.value.trim();
  if (!key) {
    errorMessage.value = '请填写 Key';
    return;
  }
  save({}, { key, done: 'Key 已保存' });
}

function clearKey(): void {
  save({}, { clear: true, done: 'Key 已清除' });
}

function onEnabledChange(event: Event): void {
  const on = (event.target as HTMLInputElement).checked;
  save({ enabled: on }, { done: on ? '已开启自动识别' : '已关闭自动识别' });
}

function onAdvancedToggle(event: Event): void {
  advancedOpen.value = (event.target as HTMLDetailsElement).open;
}
</script>

<template>
  <section class="dev-subsection payment-ai-settings" :class="{ 'is-saving': isSaving }" aria-label="付款截图 AI 识别">
  <div class="dev-subsection-title">付款截图 AI 识别 <small>实验性</small></div>
  <div class="settings-note">查验验证码的 AI 识别共用此处的服务商和 Key。</div>
  <div class="settings-row">
    <label class="settings-row-copy" for="paymentAiProvider">
      <b>服务商</b>
      <span>每个服务商的 Key 分开保存，切换后自动换用</span>
    </label>
    <div class="settings-row-control">
      <SelectField
        id="paymentAiProvider"
        v-model="form.provider"
        class="settings-select"
        data-ai-provider
        :options="providerOptions"
        aria-label="服务商"
        block
        @change="onProviderChange"
      />
    </div>
  </div>
  <div class="settings-row">
    <label class="settings-row-copy" for="paymentAiKey">
      <b>API Key</b>
      <span>
        <span data-ai-key-status :class="{ 'is-missing': !cfg.key_configured }">{{ keyStatusText }}</span>
        <button
          class="link-btn"
          type="button"
          data-ai-key-link
          :hidden="keyLinkHidden"
          @click.prevent="openKeyLink"
        >获取 Key</button>
        <button
          class="link-btn"
          type="button"
          data-ai-balance
          :hidden="balanceHidden"
          :disabled="balanceBusy"
          :title="balanceTitle"
          @click="queryBalance"
        >{{ balanceText }}</button>
      </span>
    </label>
    <div class="settings-row-control payment-ai-key">
      <input
        id="paymentAiKey"
        v-model="apiKeyInput"
        type="password"
        autocomplete="new-password"
        spellcheck="false"
        :placeholder="keyPlaceholder"
        @keydown.enter="saveKey"
      />
      <button class="btn small" type="button" data-ai-save @click="saveKey">保存</button>
      <button
        class="btn small ghost"
        type="button"
        data-ai-clear
        :hidden="!cfg.key_configured"
        @click="clearKey"
      >清除</button>
    </div>
  </div>
  <div class="settings-row">
    <div class="settings-row-copy">
      <b>添加截图时自动识别</b>
      <span>关闭后不会自动上传，仍可选中条目在「云识别」里手动识别</span>
    </div>
    <label class="switch-line">
      <input
        type="checkbox"
        role="switch"
        aria-label="添加付款截图时自动识别"
        data-ai-enabled
        :checked="enabledChecked"
        :disabled="!cfg.key_configured"
        @change="onEnabledChange"
      />
      <span>{{ enabledLabel }}</span>
    </label>
  </div>
  <div class="settings-row">
    <div class="settings-row-copy">
      <b>费用估算</b>
      <span class="payment-ai-cost" data-ai-cost>{{ costText }}</span>
    </div>
    <button
      class="link-btn"
      type="button"
      data-ai-price-link
      :hidden="!cfg.pricing?.url"
      @click="openPriceLink"
    >官方价格</button>
  </div>
  <details
    class="settings-advanced payment-ai-advanced"
    :open="advancedOpen"
    @toggle="onAdvancedToggle"
  >
    <summary>高级选项</summary>
    <div class="settings-row">
      <label class="settings-row-copy" for="paymentAiBase">
        <b>接口地址</b>
        <span>兼容 OpenAI 格式的 HTTPS 地址</span>
      </label>
      <div class="settings-row-control">
        <input
          id="paymentAiBase"
          ref="baseInputRef"
          v-model="form.base_url"
          class="settings-input"
          data-ai-base
          type="url"
          spellcheck="false"
          placeholder="https://"
          @change="onFieldChange"
        />
      </div>
    </div>
    <div class="settings-row">
      <label class="settings-row-copy" for="paymentAiModel">
        <b>模型</b>
        <span>需支持图片输入</span>
      </label>
      <div class="settings-row-control">
        <input
          id="paymentAiModel"
          v-model="form.model"
          class="settings-input"
          data-ai-model
          spellcheck="false"
          @change="onFieldChange"
        />
      </div>
    </div>
    <div class="settings-row">
      <label class="settings-row-copy" for="paymentAiConcurrency">
        <b>并发数量</b>
        <span>推荐 32；遇到限流时调低</span>
      </label>
      <div class="settings-row-control">
        <input
          id="paymentAiConcurrency"
          v-model="form.concurrency"
          class="settings-input narrow"
          data-ai-concurrency
          type="number"
          min="1"
          max="64"
          step="1"
          @change="onFieldChange"
        />
      </div>
    </div>
    <div class="settings-row" data-ai-custom-prices :hidden="!isCustom">
      <div class="settings-row-copy">
        <b>单价</b>
        <span>元 / 百万 Token，用于估算费用</span>
      </div>
      <div class="settings-row-control payment-ai-prices">
        <label>输入<input
          v-model="form.input_price"
          class="settings-input narrow"
          data-ai-input-price
          type="number"
          min="0"
          step="0.01"
          @change="onFieldChange"
        /></label>
        <label>输出<input
          v-model="form.output_price"
          class="settings-input narrow"
          data-ai-output-price
          type="number"
          min="0"
          step="0.01"
          @change="onFieldChange"
        /></label>
      </div>
    </div>
    <div class="settings-row is-stacked">
      <div class="payment-ai-prompt-head">
        <label class="settings-row-copy" for="paymentAiPrompt">
          <b>识别提示词 <small data-ai-prompt-state>{{ promptStateText }}</small></b>
          <span>规定返回的字段和判断规则。修改时保留开头的 JSON 字段，否则识别会失败；改动后已识别的截图需要重新识别</span>
        </label>
        <button
          class="btn small ghost"
          type="button"
          data-ai-prompt-reset
          :hidden="!cfg.prompt"
          @click="resetPrompt"
        >恢复默认</button>
      </div>
      <textarea
        id="paymentAiPrompt"
        v-model="form.prompt"
        class="payment-ai-prompt"
        data-ai-prompt
        rows="9"
        maxlength="8000"
        spellcheck="false"
        @change="onFieldChange"
      ></textarea>
      <label class="payment-ai-requirements" for="paymentAiRequirements">
        <span>附加要求 · 接在提示词末尾，恢复默认时保留</span>
        <textarea
          id="paymentAiRequirements"
          v-model="form.requirements"
          data-ai-requirements
          rows="2"
          maxlength="2000"
          placeholder="可选，如：需有付款时间"
          @change="onFieldChange"
        ></textarea>
      </label>
    </div>
    <p class="payment-ai-note" data-ai-pricing>
      <template v-for="(note, idx) in pricingNotes" :key="idx">
        <br v-if="idx > 0" />{{ note }}
      </template>
    </p>
  </details>
  <div class="hint warn" data-ai-error role="alert" :hidden="!errorMessage">{{ errorMessage }}</div>
  </section>
</template>
