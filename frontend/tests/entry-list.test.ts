import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { reactive } from 'vue';
import App from '@/App.vue';
import EntryGroupSection from '@/entries/EntryGroupSection.vue';
import EntryListView from '@/entries/EntryListView.vue';
import type {
  EntryCardAction,
  EntryCardHandlers,
  EntryCardItem,
  EntryCardViewModel,
  EntryGroupHandlers,
  EntryGroupViewModel,
  EntrySelectionGroup,
} from '@/entries/types';
import { renderEntries } from '@/workspace/entries';
import { batchState, entryState, filterState, profileState } from '@/workspace/state';
import {
  flush,
  makeBatch,
  makeEntry,
  makeProfile,
  mountComponent,
  resetBridge,
  resetDom,
  resetWorkspaceState,
} from './support/testUtils';

function makeCardModel(overrides: Partial<EntryCardViewModel> = {}): EntryCardViewModel {
  return {
    id: 'entry-1',
    railway: false,
    railwayEntry: {} as EntryCardViewModel['railwayEntry'],
    titleClass: 'title-ok',
    selected: false,
    ariaLabel: '测试条目',
    titleTooltip: '',
    showTitleDot: false,
    hasTitle: true,
    itemTitle: '3D 打印耗材',
    owner: null,
    hasBatches: false,
    batchBadges: [],
    hubBadge: null,
    checkBadge: null,
    hasManualChanges: false,
    modifiedTooltip: '',
    ocrPending: false,
    sellerText: '华南创客材料店',
    sellerTooltip: '华南创客材料店',
    invoiceNoText: '251100001',
    invoiceDateText: '2026-03-10',
    createdAtText: '',
    notesCur: '',
    tags: [],
    batchNote: '',
    totalText: '¥150.00',
    paidDiff: false,
    paidCur: '',
    paidText: '',
    reimbLocked: false,
    hasInvoice: true,
    invoiceTooltip: '发票已上传',
    showPaidAction: true,
    paidTooltip: '填写实付',
    showPayAction: true,
    hasPayment: false,
    paymentCount: 0,
    payTooltip: '上传付款截图',
    showInspectAction: true,
    hasInspection: false,
    inspectTooltip: '查验发票',
    inspectionBadgeHtml: '',
    onlineVerify: false,
    customActions: [],
    showPhysicalAction: true,
    hasPhysical: false,
    physicalTooltip: '上传实物照片',
    showHubApprove: false,
    showHubReturn: false,
    pencilIconHtml: '',
    noteIconHtml: '',
    ...overrides,
  };
}

function makeCardHandlers(overrides: Partial<EntryCardHandlers> = {}): EntryCardHandlers {
  return {
    onCardClick: () => {},
    onCardFocus: () => {},
    onCardKeydown: () => {},
    onCardContextMenu: () => {},
    onCardDrop: () => {},
    onOwnerClick: () => {},
    onOcrClick: () => {},
    onCheckClick: () => {},
    onBatchClick: () => {},
    onCardAction: () => {},
    onAttachmentContextMenu: () => {},
    onCustomMaterial: async () => {},
    onLockedAction: () => {},
    onMount: () => {},
    onUpdate: () => {},
    onUnmount: () => {},
    ...overrides,
  };
}

describe('EntryListView / EntryGroupSection / EntryCard 列表渲染与交互', () => {
  beforeEach(() => {
    resetDom();
    resetWorkspaceState();
    resetBridge();
  });

  afterEach(() => {
    resetDom();
    resetWorkspaceState();
  });

  it('渲染非分组列表并响应选中状态变化与卡片操作', async () => {
    const clicks: Array<{ id: string; shiftKey: boolean }> = [];
    const actions: Array<{ id: string; action: EntryCardAction }> = [];

    const item1 = reactive<EntryCardItem>({
      id: 'e1',
      entry: makeEntry({ id: 'e1' }),
      model: makeCardModel({
        id: 'e1',
        itemTitle: '铝型材加工',
        hubBadge: { kind: 'needs-fix', label: '待修改', tip: '退回修改', note: '<b>请核对</b>' },
        totalText: '¥150.00',
        paidDiff: true,
        paidCur: '140.00',
        paidText: '¥140.00',
        hasPayment: true,
        paymentCount: 2,
      }),
      handlers: makeCardHandlers({
        onCardClick: (_card, shiftKey) => { clicks.push({ id: 'e1', shiftKey }); },
        onCardAction: (action) => { actions.push({ id: 'e1', action }); },
      }),
    });

    const item2 = reactive<EntryCardItem>({
      id: 'e2',
      entry: makeEntry({ id: 'e2', seller: '北理工印刷中心' }),
      model: makeCardModel({
        id: 'e2',
        itemTitle: '实验报告装订',
        sellerText: '北理工印刷中心',
        totalText: '¥88.00',
      }),
      handlers: makeCardHandlers({
        onCardClick: (_card, shiftKey) => { clicks.push({ id: 'e2', shiftKey }); },
        onCardAction: (action) => { actions.push({ id: 'e2', action }); },
      }),
    });

    const state = reactive({
      empty: false,
      grouped: false,
      items: [item1, item2],
      groups: [] as EntryGroupViewModel[],
    });

    const groupHandlers: EntryGroupHandlers = {
      onSelectGroup: () => {},
      onToggleGroup: () => {},
      onRegisterGroup: () => {},
      onUnregisterGroup: () => {},
    };

    const { host } = mountComponent(EntryListView, {
      get empty() {
        return state.empty;
      },
      get grouped() {
        return state.grouped;
      },
      get items() {
        return state.items;
      },
      get groups() {
        return state.groups;
      },
      groupHandlers,
      archivedMatch: null,
      onJumpArchived: () => {},
    });
    assert.equal(host.querySelector('.hub-needs-fix')?.textContent, '待修改');
    assert.equal(host.querySelector('.hub-review-note')?.textContent, '审核意见：<b>请核对</b>');

    const cards = host.querySelectorAll('.entry-card');
    assert.equal(cards.length, 2);
    assert.equal(cards[0].querySelector('.entry-item-title')?.textContent, '铝型材加工');
    assert.equal(cards[0].querySelector('.entry-paid.diff b')?.textContent, '¥140.00');
    assert.equal(cards[0].querySelector('.payment-count')?.textContent, '×2');

    // 点击卡片触发选中回调，点击行内操作不冒泡到卡片点击
    cards[0].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    assert.deepEqual(clicks, [{ id: 'e1', shiftKey: true }]);

    (cards[0].querySelector('[data-card-action="paid"]') as HTMLButtonElement).click();
    assert.deepEqual(clicks.length, 1);
    assert.deepEqual(actions, [{ id: 'e1', action: 'paid' }]);

    // 响应式更新选中状态与新增条目
    item1.model.selected = true;
    state.items.push(
      reactive<EntryCardItem>({
        id: 'e3',
        entry: makeEntry({ id: 'e3' }),
        model: makeCardModel({ id: 'e3', itemTitle: '碳纤维板材', totalText: '¥320.00' }),
        handlers: makeCardHandlers(),
      }),
    );
    await flush();

    const updatedCards = host.querySelectorAll('.entry-card');
    assert.equal(updatedCards.length, 3);
    assert.equal(updatedCards[0].classList.contains('selected'), true);
    assert.equal(updatedCards[0].getAttribute('aria-selected'), 'true');
    assert.equal(updatedCards[2].querySelector('.entry-item-title')?.textContent, '碳纤维板材');
  });

  it('已报销锁定卡片拦截修改类按钮并保留详情按钮可用', t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const actions: EntryCardAction[] = [];
    let lockedCount = 0;

    const { host } = mountComponent(EntryListView, {
      empty: false,
      grouped: false,
      items: [
        {
          id: 'e-locked',
          entry: makeEntry({ id: 'e-locked' }),
          model: makeCardModel({ id: 'e-locked', reimbLocked: true }),
          handlers: makeCardHandlers({
            onCardAction: (action) => { actions.push(action); },
            onLockedAction: () => {
              lockedCount++;
            },
          }),
        },
      ],
      groups: [],
      groupHandlers: {
        onSelectGroup: () => {},
        onToggleGroup: () => {},
        onRegisterGroup: () => {},
        onUnregisterGroup: () => {},
      },
      archivedMatch: null,
      onJumpArchived: () => {},
    });

    // Vue 在捕获后会跳过与监听器挂载同毫秒的冒泡事件。
    t.mock.timers.tick(1);
    (host.querySelector('[data-card-action="paid"]') as HTMLButtonElement).click();
    assert.equal(lockedCount, 1);
    assert.deepEqual(actions, []);

    (host.querySelector('[data-card-action="detail"]') as HTMLButtonElement).click();
    assert.equal(lockedCount, 1);
    assert.deepEqual(actions, ['detail']);
  });

  it('分组视图支持折叠、勾选三态与响应式计数更新', async () => {
    const registered: EntrySelectionGroup[] = [];
    const unregistered: EntrySelectionGroup[] = [];
    const toggled: EntrySelectionGroup[] = [];
    const selectedGroups: EntrySelectionGroup[] = [];

    const group = reactive<EntryGroupViewModel>({
      key: 'p1',
      name: '林远',
      titleClass: 'title-ok',
      collapseKey: 'profile:p1',
      collapsed: false,
      contentId: 'group-p1',
      items: [
        {
          id: 'e1',
          entry: makeEntry({ id: 'e1' }),
          model: makeCardModel({ id: 'e1', itemTitle: '电机驱动' }),
          handlers: makeCardHandlers(),
        },
        {
          id: 'e2',
          entry: makeEntry({ id: 'e2' }),
          model: makeCardModel({ id: 'e2', itemTitle: '电源模块' }),
          handlers: makeCardHandlers(),
        },
      ],
      entries: [makeEntry({ id: 'e1' }), makeEntry({ id: 'e2' })],
      size: 2,
      totalText: '¥300.00',
      readyCount: 1,
      refundCount: 0,
      selectedCount: 0,
    });

    const { host, unmount } = mountComponent(EntryGroupSection, {
      group,
      handlers: {
        onRegisterGroup: (record: EntrySelectionGroup) => registered.push(record),
        onUnregisterGroup: (record: EntrySelectionGroup) => unregistered.push(record),
        onToggleGroup: (record: EntrySelectionGroup) => {
          toggled.push(record);
          group.collapsed = !group.collapsed;
        },
        onSelectGroup: (record: EntrySelectionGroup) => {
          selectedGroups.push(record);
          group.selectedCount = group.selectedCount === group.size ? 0 : group.size;
        },
      },
    });

    assert.equal(registered.length, 1);
    const selBtn = host.querySelector('.group-sel') as HTMLButtonElement;
    const toggleBtn = host.querySelector('.group-toggle') as HTMLButtonElement;
    const contentEl = host.querySelector('#group-p1') as HTMLElement;

    assert.equal(selBtn.getAttribute('aria-checked'), 'false');
    assert.equal(selBtn.textContent, '');
    assert.match(host.querySelector('.group-meta')?.textContent || '', /2 条 · 合计 ¥300\.00 · 齐备 1\/2/);

    // 部分选中态 -> 全选态
    group.selectedCount = 1;
    await flush();
    assert.equal(selBtn.getAttribute('aria-checked'), 'mixed');
    assert.equal(selBtn.textContent, '−');

    selBtn.click();
    await flush();
    assert.equal(selectedGroups.length, 1);
    assert.equal(selBtn.getAttribute('aria-checked'), 'true');
    assert.equal(selBtn.textContent, '✓');

    // 折叠切换
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
    assert.equal(contentEl.hidden, false);
    toggleBtn.click();
    await flush();
    assert.equal(toggled.length, 1);
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(contentEl.hidden, true);

    unmount();
    assert.equal(unregistered.length, 1);
  });

  it('通过 App.vue 与 renderEntries 同步统计栏、分组列表及空状态归档跳转', async () => {
    const appHost = document.getElementById('app') as HTMLElement;
    mountComponent(App, {}, appHost);

    const p1 = makeProfile({ id: 'p1', name: '林远' });
    const p2 = makeProfile({ id: 'p2', name: '苏晴', is_default: false });
    profileState.profiles = [p1, p2];
    profileState.profileById = { p1, p2 };
    batchState.batches = [
      makeBatch({
        id: 'b1',
        name: '3 月第一批',
        reimbursement_stage: 'reimbursed',
        reimbursement_date: '2026-03-18',
        stats: {
          count: 2,
          total: '350.00',
          incomplete: 1,
          by_person: [
            { profile_id: 'p1', name: '林远', reviewer: '陈工', count: 1, total: '150.00', incomplete: 0 },
            { profile_id: 'p2', name: '苏晴', reviewer: '陈工', count: 1, total: '200.00', incomplete: 1 },
          ],
          by_title: {},
        },
      }),
    ];
    batchState.batchFilter = 'b1';
    filterState.groupBy = 'profile';
    entryState.entries = [
      makeEntry({
        id: 'e1',
        profile_id: 'p1',
        profile_name: '林远',
        total: '150.00',
        fields: {
          paid_amount: { origin: '', current: '150.00', modified: true, value_source: 'manual' },
          actual_item_name: { origin: '碳管', current: '碳管', modified: false, value_source: 'invoice' },
          notes: { origin: '', current: '', modified: false, value_source: 'manual' },
        },
      }),
      makeEntry({
        id: 'e2',
        profile_id: 'p2',
        profile_name: '苏晴',
        total: '200.00',
        seller: '精密五金行',
        invoice_no: '251100002',
      }),
    ];

    renderEntries();
    await flush();

    assert.equal(document.querySelectorAll('#entryList .entry-group').length, 2);
    assert.equal(document.querySelectorAll('#entryList .entry-card').length, 2);
    assert.match(document.querySelector('#batchStageBtn')?.textContent || '', /已报销 · 2026-03-18/);
    assert.match(document.querySelector('#stats')?.textContent || '', /合计 ¥350\.00/);
    assert.match(document.querySelector('#stats')?.textContent || '', /实付 ¥150\.00/);
    assert.match(document.querySelector('#stats')?.textContent || '', /林远 1 条/);
    assert.match(document.querySelector('#stats')?.textContent || '', /缺 1/);

    // 切换为空列表并带归档匹配提示
    entryState.entries = [];
    filterState.keyword = '碳管';
    entryState.archivedSearchMatches = { keyword: '碳管', matched_with_filters: 2, matched_keyword_only: 2 };
    renderEntries();
    await flush();

    assert.equal((document.getElementById('entryList') as HTMLElement).hidden, true);
    assert.equal((document.getElementById('emptyState') as HTMLElement).hidden, false);
    assert.equal(document.querySelector('#emptyNew')?.textContent, '清空筛选');
    assert.match(document.querySelector('.archived-match-bar')?.textContent || '', /已归档中还有 2 条匹配/);
  });
});
