import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { nextTick, reactive } from 'vue';
import App from '@/App.vue';
import CheckLines from '@/entries/CheckLines.vue';
import SelectionBar from '@/workspace/SelectionBar.vue';
import TopBar from '@/workspace/TopBar.vue';
import { MOD_KEY } from '@/workspace/common';
import {
  entryState,
  filterState,
  preferenceState,
  selectionState,
  updateState,
} from '@/workspace/state';
import {
  flush,
  makeBatch,
  makeEntry,
  mountComponent,
  resetBridge,
  resetDom,
  resetWorkspaceState,
} from './support/testUtils';

describe('CheckLines / ReviewNotices / SelectionBar 核对交互与响应式状态', () => {
  beforeEach(() => {
    resetDom();
    resetWorkspaceState();
    updateState.updateStatus = null;
    updateState.coreUpdateRuntime = null;
    updateState.ocrStatus = null;
    preferenceState.verificationAutoCaptcha = true;
    preferenceState.verificationAutoSupported = false;
    resetBridge();
  });

  afterEach(() => {
    resetDom();
    resetWorkspaceState();
    updateState.updateStatus = null;
    updateState.coreUpdateRuntime = null;
    updateState.ocrStatus = null;
    preferenceState.verificationAutoCaptcha = true;
    preferenceState.verificationAutoSupported = false;
  });

  it('CheckLines 支持单条核对、撤销核对与全部标为已核对，且已报销条目为只读', async () => {
    const calls: Array<{ texts: string[]; reviewed: boolean }> = [];
    const entry = reactive(
      makeEntry({
        id: 'e-warn',
        check_status: 'warning',
        check_lines: [
          { text: '价税合计与付款截图存在尾差', category: 'amount', reviewed: false },
          { text: '购买方名称疑似简称', category: 'buyer', reviewed: false },
        ],
      }),
    );

    const { host } = mountComponent(CheckLines, {
      entry,
      onReview: (texts: string[], reviewed: boolean) => {
        calls.push({ texts, reviewed });
        for (const line of entry.check_lines || []) {
          if (texts.includes(line.text)) line.reviewed = reviewed;
        }
      },
    });

    const buttons = host.querySelectorAll('[data-check-review]');
    assert.equal(buttons.length, 2);
    assert.ok(host.querySelector('[data-check-review-all]'));

    // 单条标为已核对
    (host.querySelector('[data-check-review="0"]') as HTMLButtonElement).click();
    await flush();
    assert.deepEqual(calls[0], { texts: ['价税合计与付款截图存在尾差'], reviewed: true });
    assert.equal(host.querySelectorAll('.check-line.reviewed').length, 1);
    assert.equal(host.querySelector('.check-line-state')?.textContent, '已核对');
    assert.equal(host.querySelector('[data-check-review="0"]')?.textContent, '撤销');
    // 仅剩 1 条未核对时隐藏“全部标为已核对”
    assert.equal(host.querySelector('[data-check-review-all]'), null);

    // 撤销后恢复两条未核对，再点全部标为已核对
    (host.querySelector('[data-check-review="0"]') as HTMLButtonElement).click();
    await flush();
    assert.deepEqual(calls[1], { texts: ['价税合计与付款截图存在尾差'], reviewed: false });
    const reviewAllBtn = host.querySelector('[data-check-review-all]') as HTMLButtonElement;
    assert.ok(reviewAllBtn);
    reviewAllBtn.click();
    await flush();
    assert.deepEqual(calls[2], {
      texts: ['价税合计与付款截图存在尾差', '购买方名称疑似简称'],
      reviewed: true,
    });
    assert.equal(host.querySelectorAll('.check-line.reviewed').length, 2);

    // 已报销条目隐藏核对操作按钮
    entry.batches = [makeBatch({ id: 'b1', reimbursement_stage: 'reimbursed', reimbursement_date: '2026-03-20' })];
    await flush();
    assert.equal(host.querySelectorAll('[data-check-review]').length, 0);
  });

  it('ReviewNotices 响应核对类别统计与识别升级提示关闭', async () => {
    const initialEntries = [
      makeEntry({
        id: 'e1',
        check_status: 'warning',
        check_open: ['amount'],
        check_lines: [{ text: '金额差异', category: 'amount', reviewed: false }],
        invoice_recognition_outdated: true,
      }),
      makeEntry({
        id: 'e2',
        check_status: 'warning',
        check_open: ['amount'],
        check_lines: [{ text: '金额差异', category: 'amount', reviewed: false }],
        invoice_recognition_outdated: true,
        batches: [makeBatch({ id: 'b-reimb', reimbursement_stage: 'reimbursed' })],
      }),
    ];
    const bridge = resetBridge({
      list_entries: () => initialEntries,
      scope_filter_options: () => ({}),
      railway_filter_options: () => ({}),
      list_batches: () => [],
      invoice_recognition_notice: () => ({ version: '2026.03', dismissed: false }),
      dismiss_invoice_recognition_notice: (version: unknown) => ({
        version: String(version),
        dismissed: true,
      }),
    });

    filterState.quickView = 'warning';
    filterState.checkCategoryCounts = { '': 3, amount: 2, buyer: 1, reviewed: 1 };
    entryState.entries = initialEntries;
    entryState.invoiceRecognitionNotice = { version: '2026.03', dismissed: false };

    const { host } = mountComponent(App, {}, document.getElementById('app') as HTMLElement);

    const catBar = host.querySelector('#checkCategoryBar') as HTMLElement;
    assert.equal(catBar.classList.contains('hidden'), false);
    assert.ok(host.querySelector('[data-check-category="amount"]'));
    assert.ok(host.querySelector('[data-check-category="reviewed"]'));

    // 点击“金额”提醒类别触发视图切换与重新查询
    (host.querySelector('[data-check-category="amount"]') as HTMLButtonElement).click();
    await flush(5);
    assert.equal(filterState.checkCategory, 'amount');
    assert.equal(bridge.callsFor('list_entries').length, 1);

    // 核对完当前类别最后一条后，即使数量为 0 也应保留当前已选类别按钮
    filterState.checkCategoryCounts = { '': 1, amount: 0, buyer: 1, reviewed: 2 };
    await flush();
    const amountBtn = host.querySelector('[data-check-category="amount"]') as HTMLButtonElement;
    assert.ok(amountBtn);
    assert.equal(amountBtn.classList.contains('active'), true);
    assert.equal(amountBtn.querySelector('span')?.textContent, '0');

    // 本机重新识别提示只计入未报销条目（1 条），点击关闭提醒调用后端并隐藏提示条
    assert.equal(
      host.querySelector('#invoiceRecognitionNoticeText')?.textContent,
      '当前列表有 1 张发票可在本机重新识别，不联网、不计费。',
    );
    (host.querySelector('#invoiceRecognitionNoticeDismiss') as HTMLButtonElement).click();
    await flush(4);
    assert.deepEqual(bridge.callsFor('dismiss_invoice_recognition_notice')[0]?.args, ['2026.03']);
    assert.equal(
      (host.querySelector('#invoiceRecognitionNotice') as HTMLElement).classList.contains('hidden'),
      true,
    );
  });

  it('SelectionBar 随 selectionState、识别提醒视图与云识别/查验状态响应式更新', async () => {
    entryState.entries = [makeEntry({ id: 'e1' }), makeEntry({ id: 'e2' })];

    const { host } = mountComponent(SelectionBar);

    assert.equal(host.querySelector('#selCount')?.textContent, '选择条目');
    assert.equal((host.querySelector('#batchExportBtn') as HTMLButtonElement).disabled, true);
    assert.equal((host.querySelector('#batchReviewBtn') as HTMLElement).classList.contains('hidden'), true);
    assert.equal((host.querySelector('#batchOcrBtn') as HTMLElement).classList.contains('hidden'), true);
    assert.equal((host.querySelector('#batchVerificationBtn') as HTMLElement).classList.contains('hidden'), true);

    selectionState.selected.add('e1');
    selectionState.selected.add('e-outside');
    await flush();
    assert.equal(host.querySelector('#selCount')?.textContent, '已选 2（筛选外 1）');
    assert.equal((host.querySelector('#batchExportBtn') as HTMLButtonElement).disabled, false);

    selectionState.selected.add('e2');
    await flush();
    assert.equal(host.querySelector('#selectAllBtn span')?.textContent, '取消全选');

    filterState.quickView = 'warning';
    filterState.checkCategory = '';
    await flush();
    assert.equal((host.querySelector('#batchReviewBtn') as HTMLElement).classList.contains('hidden'), false);

    filterState.checkCategory = 'reviewed';
    await flush();
    assert.equal((host.querySelector('#batchReviewBtn') as HTMLElement).classList.contains('hidden'), true);

    updateState.ocrStatus = { available: true, credentials_configured: false };
    await flush();
    assert.equal((host.querySelector('#batchOcrBtn') as HTMLElement).classList.contains('hidden'), false);

    updateState.ocrStatus = { available: false, credentials_configured: false };
    preferenceState.paymentAiAvailable = true;
    await flush();
    assert.equal((host.querySelector('#batchOcrBtn') as HTMLElement).classList.contains('hidden'), false);

    preferenceState.verificationAutoCaptcha = true;
    preferenceState.verificationAutoSupported = true;
    await flush();
    assert.equal((host.querySelector('#batchVerificationBtn') as HTMLElement).classList.contains('hidden'), false);

    preferenceState.verificationAutoCaptcha = false;
    await flush();
    assert.equal((host.querySelector('#batchVerificationBtn') as HTMLElement).classList.contains('hidden'), true);
  });

  it('顶栏提示循环显示 23 条，复制、粘贴和全选使用系统快捷键', async () => {
    localStorage.removeItem('tidoc.workspaceTips');
    const { host } = mountComponent(TopBar);
    const next = host.querySelector<HTMLButtonElement>('.tip-next')!;
    const tips: string[] = [];
    for (let i = 0; i < 23; i++) {
      tips.push(next.textContent!);
      next.click();
      await flush();
    }
    assert.equal(new Set(tips).size, 23);
    assert.equal(next.textContent, tips[0]);
    for (const text of ['多张付款截图和实物图', '实际支付的金额', '筛选条件', `${MOD_KEY}C`, `${MOD_KEY}V`, '微信', `${MOD_KEY}A`, 'Esc', '取消批次筛选']) {
      assert.ok(tips.some(tip => tip.includes(text)), text);
    }
    localStorage.removeItem('tidoc.workspaceTips');
  });

  it('顶栏每 10 秒换一条，悬停、键盘聚焦和收起时暂停，卸载后停止', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    localStorage.removeItem('tidoc.workspaceTips');
    const { host, unmount } = mountComponent(TopBar);
    const controls = host.querySelector('.tip-controls')!;
    const next = host.querySelector<HTMLButtonElement>('.tip-next')!;
    const advance = async (ms: number) => {
      t.mock.timers.tick(ms);
      await nextTick();
    };
    await advance(9999);
    assert.match(next.textContent!, /一个条目，对应一张发票/);
    await advance(1);
    assert.match(next.textContent!, /同一订单/);
    controls.dispatchEvent(new MouseEvent('mouseenter'));
    await nextTick();
    await advance(10000);
    assert.match(next.textContent!, /同一订单/);
    controls.dispatchEvent(new MouseEvent('mouseleave'));
    next.focus();
    await nextTick();
    await advance(10000);
    assert.match(next.textContent!, /同一订单/);
    next.blur();
    await nextTick();
    await advance(9000);
    next.click();
    await nextTick();
    await advance(9999);
    assert.match(next.textContent!, /多张付款截图/);
    await advance(1);
    assert.match(next.textContent!, /实付有优惠/);
    host.querySelector<HTMLButtonElement>('.tip-close')!.click();
    await nextTick();
    await advance(10000);
    assert.equal(localStorage.getItem('tidoc.workspaceTips'), 'hidden');
    next.click();
    next.blur();
    await nextTick();
    unmount();
    await advance(10000);
    assert.equal(localStorage.getItem('tidoc.workspaceTips'), '3');
    localStorage.removeItem('tidoc.workspaceTips');
  });

  it('系统开启减少动态效果时只手动换提示，关闭后恢复轮播', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    localStorage.removeItem('tidoc.workspaceTips');
    const motion = Object.assign(new window.EventTarget(), { matches: true });
    t.mock.method(window, 'matchMedia', () => motion);
    const { host } = mountComponent(TopBar);
    const next = host.querySelector<HTMLButtonElement>('.tip-next')!;
    t.mock.timers.tick(10000);
    await nextTick();
    assert.match(next.textContent!, /一个条目，对应一张发票/);
    next.click();
    await nextTick();
    assert.match(next.textContent!, /同一订单/);
    motion.matches = false;
    motion.dispatchEvent(new Event('change'));
    await nextTick();
    t.mock.timers.tick(10000);
    await nextTick();
    assert.match(next.textContent!, /多张付款截图/);
    localStorage.removeItem('tidoc.workspaceTips');
  });

  it('顶栏提示可以切换、收起并从灯泡恢复', async () => {
    localStorage.removeItem('tidoc.workspaceTips');
    const { host } = mountComponent(TopBar);
    const next = host.querySelector<HTMLButtonElement>('.tip-next')!;
    assert.match(next.textContent!, /一个条目，对应一张发票/);
    next.click();
    await flush();
    assert.match(next.textContent!, /同一订单.*单独建一个条目/);
    host.querySelector<HTMLButtonElement>('.tip-close')!.click();
    await flush();
    assert.equal(host.querySelector('#workspaceTip'), null);
    assert.equal(next.getAttribute('aria-label'), '展开操作提示');
    const second = mountComponent(TopBar);
    assert.equal(second.host.querySelector('#workspaceTip'), null);
    next.click();
    await flush();
    assert.match(next.textContent!, /同一订单.*单独建一个条目/);
    localStorage.removeItem('tidoc.workspaceTips');
  });

  it('TopBar 随 updateState 响应式更新设置徽标与核心更新按钮', async () => {
    const { host } = mountComponent(TopBar);

    const updateBtn = host.querySelector('#updateActionBtn') as HTMLButtonElement;
    const settingsBtn = host.querySelector('#settingsBtn') as HTMLButtonElement;
    assert.equal(updateBtn.classList.contains('hidden'), true);
    assert.equal(settingsBtn.classList.contains('has-update'), false);
    assert.equal(settingsBtn.title, '设置');

    updateState.updateStatus = {
      updates: [
        { component: 'core', available: true, latest_version: '2.1.0' },
        { component: 'print', available: true, latest_version: '1.2.0' },
      ],
    };
    await flush();
    assert.equal(updateBtn.classList.contains('hidden'), false);
    assert.equal(updateBtn.getAttribute('aria-label'), '下载 v2.1.0 更新');
    assert.equal(settingsBtn.classList.contains('has-update'), true);
    assert.equal(settingsBtn.title, '设置 · 1 项组件更新');

    updateState.coreUpdateRuntime = {
      state: 'downloading',
      stage: 'download',
      version: '2.1.0',
      downloaded_bytes: 50,
      total_bytes: 100,
      progress: 0.5,
    };
    await flush();
    assert.equal(updateBtn.classList.contains('downloading'), true);
    assert.equal(updateBtn.querySelector('[data-update-percent]')?.textContent, '50%');

    updateState.coreUpdateRuntime = { state: 'ready', stage: 'ready', version: '2.1.0' };
    await flush();
    assert.equal(updateBtn.classList.contains('ready'), true);
    assert.equal(updateBtn.getAttribute('aria-label'), '重启并更新到 v2.1.0');
  });
});
