<script setup lang="ts">
import BetaChannelSwitch from './BetaChannelSwitch.vue';
import { computed } from 'vue';
import { I, wrapSvg, isPrerelease, fmtBytes, fmtCheckTime } from '../workspace/common';
import { updateState } from '../workspace/state';
import {
  coreUpdateProgressView,
  coreUpdateStage,
  handleTopbarUpdateAction,
  type UpdateRuntime,
} from '../workspace/startup';
import type { AppInfo, UpdateComponentConfig, UpdateItem, UpdateStatus } from './types';

export interface UpdateDialogState {
  mode: 'loading' | 'status' | 'error';
  status: UpdateStatus | null;
  shownStatus: UpdateStatus | null;
  errorMessage: string;
  operationMessage: string;
  operationError: string;
  busyLabel: string;
  busy: boolean;
  renderSeq: number;
}

const props = defineProps<{
  state: UpdateDialogState;
  appInfo: AppInfo;
  components: Record<string, UpdateComponentConfig>;
  onRefresh: () => void;
  onRetry: () => void;
  onChannelSaved: () => void;
  onOpenReleases: () => void;
  onDownloadCore: () => void;
  onOpenCore: () => void;
  onInstallComponent: (component: string) => void;
}>();

const githubIconHtml = computed(() => wrapSvg(I.github, 18));

const updates = computed(() => props.state.status?.updates || []);
const availableItems = computed(() => updates.value.filter((item) => item.available));
const coreUpdate = computed(() => availableItems.value.find((item) => item.component === 'core'));
const checkedAt = computed(() => fmtCheckTime(props.state.status?.checked_at ?? ''));
const runtime = computed(() => (updateState.coreUpdateRuntime || {}) as UpdateRuntime);
const coreAutoState = computed(() => runtime.value.state || '');
const coreAutoBusy = computed(() => coreAutoState.value === 'downloading' || coreAutoState.value === 'installing');
const coreStage = computed(() => coreUpdateStage(runtime.value));
const coreProgress = computed(() => coreUpdateProgressView(runtime.value));

const summaryTitle = computed(() => {
  if (!availableItems.value.length) return '已经是最新版本';
  if (coreUpdate.value) return `tidoc v${coreUpdate.value.latest_version} 可用`;
  return '有可用组件更新';
});

const summarySubtitle = computed(() => {
  if (availableItems.value.length) return `${availableItems.value.length} 项可更新`;
  return `v${props.state.status?.current_core_version || props.appInfo.version || ''}`;
});

function installableOf(u: UpdateItem): UpdateComponentConfig | null {
  return u.manifest_missing ? null : (props.components[u.component] || null);
}

function isCoreAutoActive(u: UpdateItem): boolean {
  if (u.component !== 'core' || !u.available) return false;
  if (['downloading', 'ready', 'failed', 'installing'].includes(coreAutoState.value)) return true;
  return !!(u.asset?.auto_update && runtime.value.install_supported);
}

function coreAutoBadgeClass(): string {
  return coreAutoState.value === 'ready' ? 'pending' : 'available';
}

function coreAutoBadgeText(): string {
  if (coreAutoState.value === 'ready') return '已下载';
  if (coreAutoState.value === 'failed') return '下载失败';
  if (coreAutoBusy.value) return coreStage.value.short;
  return '可更新';
}

function coreAutoButtonText(): string {
  if (coreAutoState.value === 'ready') return '重启更新';
  if (coreAutoState.value === 'failed') return '重试下载';
  if (coreAutoBusy.value) return coreStage.value.label.replace(/^正在/, '');
  return '下载更新';
}

function badgeClass(u: UpdateItem): string {
  const installable = installableOf(u);
  if (u.manifest_missing) return 'current';
  if (installable) {
    if (u.needs_repair || u.available) return 'available';
    return 'current';
  }
  if (!u.available) return 'current';
  if (u.downloaded) return 'pending';
  return 'available';
}

function badgeText(u: UpdateItem): string {
  const installable = installableOf(u);
  if (u.manifest_missing) return '等待发布';
  if (installable) {
    if (u.needs_repair) return '需要修复';
    if (u.available) return u.current_version ? '可更新' : '可安装';
    return '已安装';
  }
  if (!u.available) return '已是最新';
  if (u.downloaded) return '已下载';
  return '可更新';
}

function installButtonClass(u: UpdateItem): string {
  if (u.needs_repair || u.available) return 'btn small';
  return 'btn small ghost';
}

function installButtonText(u: UpdateItem): string {
  if (u.needs_repair) return '修复组件';
  if (u.available) return u.current_version ? '更新组件' : '安装组件';
  return '重新安装';
}

function metaText(u: UpdateItem): string {
  const assetSize = fmtBytes(u.asset?.size ?? 0);
  return [
    `当前 ${u.current_version ? `v${u.current_version}` : '未安装'}`,
    `最新 v${u.latest_version || '未知'}`,
    assetSize,
  ]
    .filter(Boolean)
    .join(' · ');
}

function notesOf(u: UpdateItem): string[] {
  const notes = u.asset?.notes;
  if (Array.isArray(notes)) return notes;
  return notes ? [notes] : [];
}
</script>

<template>
  <div class="update-shell">
    <div v-if="state.mode === 'loading'" class="update-loading">
      <div class="update-progress"><span></span></div>
      <span>正在检查可用版本…</span>
    </div>

    <template v-else-if="state.mode === 'error'">
      <div class="update-summary is-error">
        <span class="update-summary-icon">!</span>
        <div>
          <b>暂时无法检查更新</b>
          <span>{{ state.errorMessage }}</span>
        </div>
      </div>
      <div class="update-inline-actions">
        <button class="btn small" data-refresh-update :disabled="state.busy || updateState.channelBusy" @click="onRetry">重新检查</button>
      </div>
    </template>

    <template v-else>
      <div class="update-summary" :class="availableItems.length ? 'has-update' : 'is-current'">
        <span class="update-summary-icon">{{ availableItems.length ? '↓' : '✓' }}</span>
        <div>
          <b>{{ summaryTitle }}</b>
          <span>{{ summarySubtitle }}</span>
        </div>
        <button class="btn small ghost" data-refresh-update :disabled="state.busy || updateState.channelBusy" @click="onRefresh">
          重新检查
        </button>
      </div>

      <div class="update-section-head">
        <b>程序与组件</b>
        <span v-if="checkedAt">检查于 {{ checkedAt }}</span>
      </div>

      <div class="update-components" :key="state.renderSeq">
        <div
          v-for="u in updates"
          :key="u.component"
          class="update-component"
          :data-core-update="u.component === 'core' ? '' : undefined"
        >
          <div class="update-component-main">
            <div class="update-component-copy">
              <div class="update-component-title">
                <b>{{ u.name || u.component }}</b>
                <span v-if="u.component === 'core'" data-core-update-state>
                  <span class="update-badge" :class="isCoreAutoActive(u) ? coreAutoBadgeClass() : badgeClass(u)">
                    {{ isCoreAutoActive(u) ? coreAutoBadgeText() : badgeText(u) }}
                  </span>
                </span>
                <span v-else class="update-badge" :class="badgeClass(u)">{{ badgeText(u) }}</span>
                <span v-if="u.available && isPrerelease(u.latest_version ?? '')" class="update-badge beta">测试版</span>
              </div>
              <span>{{ metaText(u) }}</span>
              <span v-if="installableOf(u)" class="update-component-description">
                {{ installableOf(u)?.description }}
              </span>
            </div>

            <div class="update-component-action">
              <button
                v-if="installableOf(u)"
                :class="installButtonClass(u)"
                :data-install-component="u.component"
                :disabled="state.busy || updateState.channelBusy"
                @click="onInstallComponent(u.component)"
              >{{ installButtonText(u) }}</button>
              <button
                v-else-if="isCoreAutoActive(u)"
                class="btn small"
                :data-restart-core="coreAutoState === 'ready' ? '' : undefined"
                :data-download-core="coreAutoState !== 'ready' && !coreAutoBusy ? '' : undefined"
                :disabled="state.busy || updateState.channelBusy || coreAutoBusy"
                @click="handleTopbarUpdateAction()"
              >{{ coreAutoButtonText() }}</button>
              <button
                v-else-if="u.available && u.downloaded"
                class="btn small"
                data-open-core
                :disabled="state.busy || updateState.channelBusy"
                @click="onOpenCore"
              >打开更新包</button>
              <button
                v-else-if="u.available"
                class="btn small"
                data-download-core
                :disabled="state.busy || updateState.channelBusy"
                @click="onDownloadCore"
              >下载并打开</button>
            </div>
          </div>

          <div v-if="u.component === 'core'" data-core-update-progress>
            <div v-if="isCoreAutoActive(u) && coreAutoBusy" class="update-operation-status" aria-busy="true">
              <div
                v-if="coreProgress.determinate"
                class="update-progress determinate"
                role="progressbar"
                aria-label="下载更新"
                aria-valuemin="0"
                aria-valuemax="100"
                :aria-valuenow="coreProgress.percent"
              ><span :style="{ width: `${coreProgress.percent}%` }"></span></div>
              <div
                v-else
                class="update-progress"
                role="progressbar"
                :aria-label="coreProgress.stageLabel"
              ><span></span></div>
              <div class="hint">{{ coreProgress.hintText }}</div>
            </div>
            <div v-else-if="isCoreAutoActive(u) && coreAutoState === 'failed'" class="hint warn">
              {{ runtime.error || '更新下载失败' }}
            </div>
          </div>
          <ul v-if="u.available && notesOf(u).length" class="update-notes">
            <li v-for="(note, idx) in notesOf(u).slice(0, 3)" :key="idx">{{ note }}</li>
          </ul>
        </div>

        <div v-if="!updates.length" class="hint warn">暂时没有适用于本机的更新包。</div>
      </div>

      <div id="updateOperation">
        <template v-if="state.busyLabel">
          <div class="update-progress"><span></span></div>
          <div class="hint">{{ state.busyLabel }}</div>
        </template>
        <div v-else-if="state.operationError" class="hint warn">{{ state.operationError }}</div>
        <div v-else-if="state.operationMessage" class="hint ok">{{ state.operationMessage }}</div>
      </div>
    </template>
    <div v-if="state.mode !== 'loading'" class="update-fallback">
      <button class="github-release-btn" data-open-release :disabled="state.busy || updateState.channelBusy" @click="onOpenReleases">
        <span style="display: contents" v-html="githubIconHtml" />
        <span>GitHub Releases</span>
      </button>
      <BetaChannelSwitch
        v-if="updateState.betaChannel !== null"
        compact
        :disabled="state.busy || coreAutoBusy"
        @saved="onChannelSaved"
      />
      <span v-else>未能读取更新设置，请重新检查。</span>
    </div>
  </div>
</template>
