import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { reactive } from 'vue';
import App from '@/App.vue';
import CheckLines from '@/entries/CheckLines.vue';
import SelectionBar from '@/workspace/SelectionBar.vue';
import { State } from '@/workspace/state';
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
    resetBridge();
  });

  afterEach(() => {
    resetDom();
    resetWorkspaceState();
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

    State.quickView = 'warning';
    State.checkCategoryCounts = { '': 3, amount: 2, buyer: 1, reviewed: 1 };
    State.entries = initialEntries;
    State.invoiceRecognitionNotice = { version: '2026.03', dismissed: false };

    const { host } = mountComponent(App, {}, document.getElementById('app') as HTMLElement);

    const catBar = host.querySelector('#checkCategoryBar') as HTMLElement;
    assert.equal(catBar.classList.contains('hidden'), false);
    assert.ok(host.querySelector('[data-check-category="amount"]'));
    assert.ok(host.querySelector('[data-check-category="reviewed"]'));

    // 点击“金额”提醒类别触发视图切换与重新查询
    (host.querySelector('[data-check-category="amount"]') as HTMLButtonElement).click();
    await flush(5);
    assert.equal(State.checkCategory, 'amount');
    assert.equal(bridge.callsFor('list_entries').length, 1);

    // 核对完当前类别最后一条后，即使数量为 0 也应保留当前已选类别按钮
    State.checkCategoryCounts = { '': 1, amount: 0, buyer: 1, reviewed: 2 };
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

  it('SelectionBar 随 State.selected 与识别提醒视图响应式更新', async () => {
    State.entries = [makeEntry({ id: 'e1' }), makeEntry({ id: 'e2' })];

    const { host } = mountComponent(SelectionBar);

    assert.equal(host.querySelector('#selCount')?.textContent, '选择条目');
    assert.equal((host.querySelector('#batchExportBtn') as HTMLButtonElement).disabled, true);
    assert.equal((host.querySelector('#batchReviewBtn') as HTMLElement).classList.contains('hidden'), true);

    State.selected.add('e1');
    State.selected.add('e-outside');
    await flush();
    assert.equal(host.querySelector('#selCount')?.textContent, '已选 2（筛选外 1）');
    assert.equal((host.querySelector('#batchExportBtn') as HTMLButtonElement).disabled, false);

    State.selected.add('e2');
    await flush();
    assert.equal(host.querySelector('#selectAllBtn span')?.textContent, '取消全选');

    State.quickView = 'warning';
    State.checkCategory = '';
    await flush();
    assert.equal((host.querySelector('#batchReviewBtn') as HTMLElement).classList.contains('hidden'), false);

    State.checkCategory = 'reviewed';
    await flush();
    assert.equal((host.querySelector('#batchReviewBtn') as HTMLElement).classList.contains('hidden'), true);
  });
});
