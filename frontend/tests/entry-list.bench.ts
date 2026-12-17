import { nextTick } from 'vue';
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import App from '@/App.vue';
import type { Entry, EntryDetail, Profile } from '@/api';
import { entryCardOrder } from '@/workspace/common';
import { refreshEntryCard, renderEntries } from '@/workspace/entries';
import { clearEntrySelection, selectEntryFromCard } from '@/workspace/selection';
import { batchState, entryState, filterState, profileState, selectionState } from '@/workspace/state';
import {
  makeBatch,
  makeEntry,
  makeEntryDetail,
  makeProfile,
  mountComponent,
  resetBridge,
  resetDom,
  resetWorkspaceState,
} from './support/testUtils';

const SCALES = [100, 500, 2000] as const;

interface BenchMetrics {
  count: number;
  initialRenderMs: number;
  noOpRefreshMs: number;
  singleCardUpdateMs: number;
  groupRenderMs: number;
  selectionMs: number;
}

const PROFILES_SPEC = [
  { id: 'p1', name: '林远', reviewer: '陈工', is_default: true },
  { id: 'p2', name: '苏晴', reviewer: '陈工', is_default: false },
  { id: 'p3', name: '周明', reviewer: '王工', is_default: false },
  { id: 'p4', name: '陈曦', reviewer: '王工', is_default: false },
] as const;

const TITLES = ['北理工', '北理工电动', '北理工无人', ''] as const;
const SELLERS = ['华南创客材料店', '北理工机械加工厂', '精密五金行', '京城电子元器件'] as const;
const ITEMS = ['3D 打印耗材', '碳纤维板材', '无刷电机驱动', '实验耗材套装'] as const;
const TAG_SETS = [['耗材'], ['加工', '加急'], ['实验'], []] as const;

function buildSyntheticEntries(count: number, prefix: string): Entry[] {
  const entries: Entry[] = [];
  for (let i = 0; i < count; i++) {
    const profile = PROFILES_SPEC[i % PROFILES_SPEC.length];
    const title = TITLES[i % TITLES.length];
    const totalNum = 80 + (i % 19) * 25;
    const total = totalNum.toFixed(2);
    const hasPayment = i % 2 === 0;
    const hasPaidDiff = i % 5 === 0;
    const paidAmount = hasPaidDiff ? (totalNum - 10).toFixed(2) : '';
    const isWarning = i % 7 === 0;
    const hasNotes = i % 4 === 0;
    const day = String((i % 28) + 1).padStart(2, '0');
    const inBatch = i % 3 !== 0;

    entries.push(
      makeEntry({
        id: `${prefix}-${i}`,
        profile_id: profile.id,
        profile_name: profile.name,
        title,
        seller: SELLERS[i % SELLERS.length],
        invoice_no: `2511${String(10000 + i)}`,
        invoice_date: `2026-03-${day}`,
        total,
        status: hasPayment ? 'complete' : 'partial',
        check_status: isWarning ? 'warning' : 'pass',
        check_open: isWarning ? ['amount'] : [],
        check_lines: isWarning
          ? [{ category: 'amount', text: '金额存在尾差提醒', reviewed: false }]
          : [],
        fields: {
          paid_amount: { origin: '', current: paidAmount, modified: hasPaidDiff, value_source: 'manual' },
          actual_item_name: {
            origin: ITEMS[i % ITEMS.length],
            current: ITEMS[i % ITEMS.length],
            modified: false,
            value_source: 'invoice',
          },
          notes: {
            origin: '',
            current: hasNotes ? `基准测试备注 #${i}` : '',
            modified: hasNotes,
            value_source: 'manual',
          },
        },
        batches: inBatch
          ? [{ id: 'b1', name: '3 月第一批', archived: false, reimbursement_stage: 'organizing', reimbursement_date: '' }]
          : [],
        tags: [...TAG_SETS[i % TAG_SETS.length]],
        has_invoice: true,
        has_payment: hasPayment,
        attachment_types: { invoice_pdf: 1, payment_screenshot: hasPayment ? 1 : 0 },
        completeness: {
          ready: hasPayment,
          status: hasPayment ? 'complete' : 'partial',
          missing: hasPayment ? [] : ['payment_screenshot'],
        },
      }),
    );
  }
  return entries;
}

function setupWorkspace(entries: Entry[]): void {
  resetDom();
  resetWorkspaceState();
  resetBridge({
    list_entries: () => entries,
    scope_filter_options: () => ({}),
    railway_filter_options: () => ({}),
    list_batches: () => [],
  });

  mountComponent(App, {}, document.getElementById('app') as HTMLElement);

  const profiles: Profile[] = PROFILES_SPEC.map((spec) => makeProfile({ ...spec }));
  profileState.profiles = profiles;
  profileState.profileById = Object.fromEntries(profiles.map((p) => [p.id, p]));
  batchState.batches = [
    makeBatch({
      id: 'b1',
      name: '3 月第一批',
      reimbursement_stage: 'organizing',
    }),
  ];
  batchState.batchFilter = 'b1';
  filterState.groupBy = 'none';
}

function buildUpdatedDetail(entry: Entry): EntryDetail {
  return makeEntryDetail({
    ...entry,
    total: '999.00',
    fields: {
      ...(entry.fields || {}),
      paid_amount: { origin: '', current: '950.00', modified: true, value_source: 'manual' },
      notes: { origin: '', current: '单卡基准更新', modified: true, value_source: 'manual' },
    },
    attachments: ['invoice_pdf', 'payment_screenshot'].map(type => ({
      id: `${type}-${entry.id}`, entry_id: entry.id, type,
      original_name: type, stored_path: type, sha256: '', note: '', role_id: type,
      recognition_version: '', recognition_status: '', recognized_value: '',
      recognition_message: '', added_at: '2026-03-10 09:00:00',
    })),
    completeness: { ready: true, status: 'complete', missing: [] },
  });
}

async function measure(fn: () => void | Promise<void>): Promise<number> {
  const start = performance.now();
  await fn();
  return performance.now() - start;
}

async function runScenario(count: number, prefix: string): Promise<BenchMetrics> {
  const entries = buildSyntheticEntries(count, prefix);
  setupWorkspace(entries);

  // 1. 首次列表
  entryState.entries = entries;
  const initialRenderMs = await measure(async () => {
    renderEntries();
    await nextTick();
  });
  assert.equal(document.querySelectorAll('#entryList .entry-card').length, count);

  // 2. 无变化刷新
  const noOpRefreshMs = await measure(async () => {
    renderEntries();
    await nextTick();
  });
  assert.equal(document.querySelectorAll('#entryList .entry-card').length, count);

  // 3. 单卡更新
  const target = entries[Math.floor(count / 2)];
  const updatedDetail = buildUpdatedDetail(target);
  const singleCardUpdateMs = await measure(async () => {
    await refreshEntryCard(target.id, updatedDetail);
    await nextTick();
  });
  const updatedCard = document.querySelector(`#entryList .entry-card[data-entry-id="${target.id}"]`);
  assert.ok(updatedCard?.textContent?.includes('¥950.00'));

  // 4. 分组
  filterState.groupBy = 'profile';
  const groupRenderMs = await measure(async () => {
    renderEntries();
    await nextTick();
  });
  assert.equal(document.querySelectorAll('#entryList .entry-group').length, PROFILES_SPEC.length);
  assert.equal(document.querySelectorAll('#entryList .entry-card').length, count);

  // 5. 选择（跨组范围全选 + 清空）
  const firstVisibleId = entryCardOrder[0]?.dataset.entryId || entries[0].id;
  const lastVisibleId = entryCardOrder[entryCardOrder.length - 1]?.dataset.entryId || entries[count - 1].id;
  const selectionMs = await measure(async () => {
    selectEntryFromCard(firstVisibleId, false);
    selectEntryFromCard(lastVisibleId, true);
    await nextTick();
    assert.equal(selectionState.selected.size, count);
    clearEntrySelection();
    await nextTick();
  });
  assert.equal(selectionState.selected.size, 0);

  return {
    count,
    initialRenderMs,
    noOpRefreshMs,
    singleCardUpdateMs,
    groupRenderMs,
    selectionMs,
  };
}

function formatMs(value: number): string {
  return `${value.toFixed(1)} ms`;
}

describe('前端列表性能基准（Vite + jsdom，按需运行）', () => {
  const results: BenchMetrics[] = [];

  it('预热渲染与交互路径', async () => {
    await runScenario(12, 'warmup');
  });

  for (const count of SCALES) {
    it(`测量 ${count} 条记录（首次列表 / 无变化刷新 / 单卡更新 / 分组 / 选择）`, async () => {
      const metrics = await runScenario(count, `bench-${count}`);
      results.push(metrics);
    });
  }

  after(() => {
    resetDom();
    resetWorkspaceState();
    if (results.length > 0) {
      console.log('\n=== Tidoc Frontend Benchmark Summary (jsdom) ===');
      console.table(
        results.map((row) => ({
          条数: row.count,
          首次列表: formatMs(row.initialRenderMs),
          无变化刷新: formatMs(row.noOpRefreshMs),
          单卡更新: formatMs(row.singleCardUpdateMs),
          分组渲染: formatMs(row.groupRenderMs),
          范围选择清空: formatMs(row.selectionMs),
        })),
      );
    }
  });
});
