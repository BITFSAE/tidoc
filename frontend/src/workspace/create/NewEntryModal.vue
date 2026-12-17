<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { Api } from '../../api';
import type { SchemeDefinition, SchemeRecord } from '../../adapter/types';
import {
  CHECK_LABEL,
  baseName,
  fmtMoney,
  iconImage,
  iconInspect,
  iconPdf,
  iconXml,
  taskProgress,
  toast,
  wrapSvg,
} from '../common';
import { checkMessageLines } from '../entries';
import { State } from '../state';
import {
  ENTRY_ROLE_HINTS,
  ENTRY_ROLE_KEYS,
  entryMaterialRoles,
} from '../create';
import type {
  EntryMaterialPickKey,
  EntryRoleDescriptor,
  NewEntryFormValues,
  NewEntryPickKey,
  NewEntryPicks,
  NewEntryTitleChoice,
  ParseFilesPreviewResult,
} from './types';

const props = defineProps<{
  schemes: SchemeRecord[];
  fallbackDefinition: SchemeDefinition | null;
  initialSchemeId: string;
  initialTitle: string;
  titleChoices: NewEntryTitleChoice[];
  profileOptionsMarkup: string;
  initialProfileId: string;
}>();

const schemeId = ref(props.initialSchemeId);
const title = ref(props.initialTitle);
const claimantId = ref(props.initialProfileId);

const schemeSelectRef = ref<HTMLSelectElement | null>(null);
const titleSelectRef = ref<HTMLSelectElement | null>(null);
const claimantSelectRef = ref<HTMLSelectElement | null>(null);

const picked = reactive<NewEntryPicks>({
  xml: null,
  pdf: null,
  payments: [],
  physical: [],
  inspection: null,
});

const previewResult = ref<ParseFilesPreviewResult | null>(null);
let previewSeq = 0;

const currentSchemeDefinition = computed<SchemeDefinition | null>(() => (
  props.schemes.find((scheme) => scheme.id === schemeId.value)?.definition
  || props.fallbackDefinition
  || null
));

const materialRoles = computed<EntryRoleDescriptor[]>(() => (
  entryMaterialRoles(currentSchemeDefinition.value)
));

const previewCheckLines = computed<string[]>(() => {
  const msg = previewResult.value?.check?.message;
  return msg ? checkMessageLines(msg) : [];
});

const pdfIcon = wrapSvg(iconPdf(), 16);
const xmlIcon = wrapSvg(iconXml(), 16);
const imageIcon = wrapSvg(iconImage(), 16);
const inspectIcon = wrapSvg(iconInspect(), 16);

interface MaterialTileView {
  key: EntryMaterialPickKey;
  label: string;
  hint: string;
  action: string;
  icon: string;
  hasFile: boolean;
  fileName: string;
}

function roleLabel(role: EntryRoleDescriptor, key: EntryMaterialPickKey): string {
  return role.label || { payment: '付款截图', physical: '实物图', inspection: '查验单' }[key];
}

function isPicked(key: NewEntryPickKey): boolean {
  if (key === 'payment') return picked.payments.length > 0;
  if (key === 'physical') return picked.physical.length > 0;
  if (key === 'inspection') return Boolean(picked.inspection);
  return Boolean(picked[key]);
}

function pickDisplayName(key: NewEntryPickKey, label: string): string {
  if (key === 'payment') return picked.payments.length ? `${picked.payments.length} 张${label}` : '';
  if (key === 'physical') return picked.physical.length ? `${picked.physical.length} 张${label}` : '';
  const path = key === 'inspection' ? picked.inspection : picked[key];
  return path ? String(baseName(path) || '') : '';
}

const materialTiles = computed<MaterialTileView[]>(() => (
  materialRoles.value.map((role) => {
    const key = ENTRY_ROLE_KEYS[role.id];
    const single = key === 'inspection';
    const label = roleLabel(role, key);
    const hasFile = isPicked(key);
    return {
      key,
      label,
      hint: ENTRY_ROLE_HINTS[role.id](role),
      action: hasFile ? '已选' : (single ? '选择文件' : '选择图片'),
      icon: single ? inspectIcon : imageIcon,
      hasFile,
      fileName: pickDisplayName(key, label),
    };
  })
));

async function preview(): Promise<void> {
  if (!picked.xml && !picked.pdf) return;
  const seq = ++previewSeq;
  const progress = taskProgress('正在识别发票信息…');
  try {
    const activeSchemeId = props.schemes.length > 1
      ? (schemeSelectRef.value?.value || schemeId.value || null)
      : null;
    const result = await Api.parseFiles(picked.xml, picked.pdf, activeSchemeId) as ParseFilesPreviewResult;
    if (seq !== previewSeq) return;
    previewResult.value = result;
    const buyerName = result.parsed.buyer_name;
    if (!title.value && buyerName && props.titleChoices.some((opt) => opt.value === buyerName)) {
      title.value = buyerName;
    }
  } catch (err) {
    if (seq === previewSeq) {
      toast('识别失败：' + (err instanceof Error ? err.message : String(err)), 'err');
    }
  } finally {
    progress.close();
  }
}

async function pickFor(key: NewEntryPickKey): Promise<void> {
  try {
    const multiple = key === 'payment' || key === 'physical';
    const res = await Api.pickFiles(multiple);
    const paths = res.paths || [];
    if (!paths.length) return;
    if (key === 'payment') picked.payments = paths;
    else if (key === 'physical') picked.physical = paths;
    else if (key === 'inspection') picked.inspection = paths[0];
    else picked[key] = paths[0];
    if (key === 'xml' || key === 'pdf') await preview();
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err), 'err');
  }
}

function onSchemeChange(): void {
  const visible = new Set(materialRoles.value.map((role) => ENTRY_ROLE_KEYS[role.id]));
  if (!visible.has('payment')) picked.payments = [];
  if (!visible.has('physical')) picked.physical = [];
  if (!visible.has('inspection')) picked.inspection = null;
  void preview();
}

function onClaimantChange(event: Event): void {
  const target = event.target;
  if (target instanceof HTMLSelectElement) {
    claimantId.value = target.value;
  }
}

function getValues(): NewEntryFormValues {
  const resolvedProfileId = claimantSelectRef.value?.value
    || claimantId.value
    || State.currentProfileId
    || State.profiles[0]?.id
    || '';
  const resolvedTitle = titleSelectRef.value?.value ?? title.value;
  const resolvedSchemeId = props.schemes.length > 1
    ? (schemeSelectRef.value?.value || schemeId.value || null)
    : null;
  return {
    profileId: resolvedProfileId,
    title: resolvedTitle,
    schemeId: resolvedSchemeId,
    picks: {
      xml: picked.xml,
      pdf: picked.pdf,
      payments: [...picked.payments],
      physical: [...picked.physical],
      inspection: picked.inspection,
    },
  };
}

defineExpose({ getValues });
</script>

<template>
  <label v-if="schemes.length > 1" class="form-row">
    报账方案
    <select ref="schemeSelectRef" v-model="schemeId" data-import-scheme @change="onSchemeChange">
      <option v-for="scheme in schemes" :key="scheme.id" :value="scheme.id">{{ scheme.name }}</option>
    </select>
  </label>

  <div class="form-row">
    <label>抬头</label>
    <select id="neTitle" ref="titleSelectRef" v-model="title">
      <option value="">自动识别</option>
      <option v-for="opt in titleChoices" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
    </select>
  </div>

  <div class="form-row claimant-row">
    <label>报账人</label>
    <div class="profile-picker-row">
      <select
        ref="claimantSelectRef"
        data-claimant-select
        @change="onClaimantChange"
        v-html="profileOptionsMarkup"
      />
      <button
        type="button"
        class="btn small ghost profile-create-btn"
        data-create-profile
        data-profile-target="[data-claimant-select]"
      >
        新建报账人
      </button>
    </div>
  </div>

  <div class="upload-grid">
    <button
      type="button"
      class="upload-tile"
      :class="{ 'has-file': isPicked('pdf') }"
      data-tile="pdf"
      data-pick="pdf"
      @click="pickFor('pdf')"
    >
      <div class="ut-head">
        <span class="ut-title"><span style="display:contents" v-html="pdfIcon" /> 发票 PDF</span>
        <span class="ut-action">{{ isPicked('pdf') ? '已选' : '选择文件' }}</span>
      </div>
      <div class="ut-hint">推荐上传</div>
      <div id="ne-pdf-name" class="ut-name" :hidden="!isPicked('pdf')">{{ pickDisplayName('pdf', '发票 PDF') }}</div>
    </button>

    <button
      type="button"
      class="upload-tile"
      :class="{ 'has-file': isPicked('xml') }"
      data-tile="xml"
      data-pick="xml"
      @click="pickFor('xml')"
    >
      <div class="ut-head">
        <span class="ut-title"><span style="display:contents" v-html="xmlIcon" /> 发票 XML</span>
        <span class="ut-action">{{ isPicked('xml') ? '已选' : '选择文件' }}</span>
      </div>
      <div class="ut-hint">识别更准</div>
      <div id="ne-xml-name" class="ut-name" :hidden="!isPicked('xml')">{{ pickDisplayName('xml', '发票 XML') }}</div>
    </button>

    <button
      v-for="tile in materialTiles"
      :key="tile.key"
      type="button"
      class="upload-tile"
      :class="{ 'has-file': tile.hasFile }"
      :data-tile="tile.key"
      :data-pick="tile.key"
      data-material-tile
      @click="pickFor(tile.key)"
    >
      <div class="ut-head">
        <span class="ut-title"><span style="display:contents" v-html="tile.icon" /> {{ tile.label }}</span>
        <span class="ut-action">{{ tile.action }}</span>
      </div>
      <div class="ut-hint">{{ tile.hint }}</div>
      <div :id="`ne-${tile.key}-name`" class="ut-name" :hidden="!tile.hasFile">{{ tile.fileName }}</div>
    </button>
  </div>

  <div id="nePreview">
    <div v-if="previewResult" class="detail-section" style="margin-top:18px">
      <h3>
        识别结果
        <span class="badge" :class="previewResult.check.status">
          {{ CHECK_LABEL[previewResult.check.status] || '' }}
        </span>
      </h3>
      <div class="kv">
        <span class="k">发票号码</span>
        <span class="v-mono">{{ previewResult.parsed.invoice_no || '—' }}</span>
        <span class="k">发票日期</span>
        <span>{{ previewResult.parsed.invoice_date || '—' }}</span>
        <span class="k">销售方</span>
        <span>{{ previewResult.parsed.seller || '—' }}</span>
        <span class="k">购买方抬头</span>
        <span>{{ previewResult.parsed.buyer_name || '—' }}</span>
        <span class="k">价税合计</span>
        <span><b class="ne-preview-total">{{ fmtMoney(previewResult.parsed.total) }}</b></span>
        <span class="k">明细条数</span>
        <span>{{ previewResult.parsed.items.length }}</span>
      </div>
      <ul v-if="previewCheckLines.length" class="hint warn compact-hint check-lines">
        <li v-for="(line, index) in previewCheckLines" :key="index">{{ line }}</li>
      </ul>
    </div>
  </div>
</template>
