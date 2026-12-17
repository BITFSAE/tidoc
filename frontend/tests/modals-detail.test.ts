import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import BatchVerificationModal from '@/actions/BatchVerificationModal.vue';
import type { ActionEntryLike, BatchVerificationModalHandle, VerificationBatchJob } from '@/actions/types';
import EntryDetailModal from '@/detail/EntryDetailModal.vue';
import { quickPaidFlow } from '@/workspace/actions';
import { confirmDialog, mkBtn, modal } from '@/workspace/modal';
import { State } from '@/workspace/state';
import {
  flush,
  makeBatch,
  makeEntry,
  makeEntryDetail,
  makeProfile,
  mountComponent,
  resetBridge,
  resetDom,
  resetWorkspaceState,
} from './support/testUtils';

describe('Modal / QuickPaid / BatchVerification / EntryDetailModal 弹窗与详情交互', () => {
  beforeEach(() => {
    resetDom();
    resetWorkspaceState();
    resetBridge();
  });

  afterEach(() => {
    resetDom();
    resetWorkspaceState();
  });

  it('modal() 管理弹窗栈 inert 状态、重复 key 去重、guard 拦截关闭与 confirmDialog()', async () => {
    const appEl = document.getElementById('app') as HTMLElement;
    const modalRoot = document.getElementById('modalRoot') as HTMLElement;

    let allowClose = false;
    const first = modal({
      title: '首层窗口',
      key: 'same-key',
      body: '<p class="first-body">内容</p>',
      guard: () => allowClose,
      footer: [mkBtn('确定', 'primary')],
    });

    assert.equal(appEl.inert, true);
    assert.equal(modalRoot.children.length, 1);

    // 相同 key 不重复创建，直接返回现有实例
    const duplicate = modal({ title: '重复窗口', key: 'same-key', body: '<p>ignored</p>' });
    assert.equal(duplicate, first);
    assert.equal(modalRoot.children.length, 1);

    // guard 返回 false 时，点关闭按钮不关闭
    (first.mask.querySelector('.modal-close') as HTMLButtonElement).click();
    await flush();
    assert.equal(modalRoot.children.length, 1);

    // 打开第二层确认弹窗，首层被设为 inert
    const pendingConfirm = confirmDialog({
      title: '删除确认',
      message: '确认删除该记录？',
      confirmText: '确认删除',
      danger: true,
    });
    assert.equal(modalRoot.children.length, 2);
    assert.equal((first.mask as HTMLElement).inert, true);

    const confirmBtns = modalRoot.children[1].querySelectorAll('.modal-foot button');
    (confirmBtns[1] as HTMLButtonElement).click();
    assert.equal(await pendingConfirm, true);
    assert.equal(modalRoot.children.length, 1);
    assert.equal((first.mask as HTMLElement).inert, false);

    // guard 允许关闭后，点击关闭按钮恢复主界面交互
    allowClose = true;
    (first.mask.querySelector('.modal-close') as HTMLButtonElement).click();
    await flush();
    assert.equal(modalRoot.children.length, 0);
    assert.equal(appEl.inert, false);
  });

  it('quickPaidFlow 打开 QuickPaidModal 并将实付金额写回后端和列表状态', async () => {
    const entry = makeEntry({ id: 'e-paid', total: '200.00' });
    const detail = makeEntryDetail({
      id: 'e-paid',
      total: '200.00',
      fields: {
        paid_amount: { origin: '', current: '100.00', modified: true, value_source: 'manual' },
        actual_item_name: { origin: '电路板', current: '电路板', modified: false, value_source: 'invoice' },
        notes: { origin: '', current: '', modified: false, value_source: 'manual' },
      },
    });
    State.entries = [entry];

    const bridge = resetBridge({
      get_entry: () => detail,
      update_field: (_id: unknown, field: unknown, value: unknown) => {
        if (field === 'paid_amount' && detail.fields?.paid_amount) {
          detail.fields.paid_amount.current = String(value);
        }
        return detail;
      },
      list_batches: () => [],
    });

    await quickPaidFlow(entry as unknown as ActionEntryLike);
    await flush();

    const input = document.querySelector('#qpInput') as HTMLInputElement;
    assert.ok(input);
    assert.equal(input.value, '100.00');

    input.value = '188.50';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();

    const saveBtn = document.querySelector('#modalRoot .modal-foot .btn.primary') as HTMLButtonElement;
    saveBtn.click();
    await flush(8);

    assert.deepEqual(bridge.callsFor('update_field')[0]?.args, ['e-paid', 'paid_amount', '188.50', '']);
    assert.equal(document.querySelector('#modalRoot')?.children.length, 0);
    assert.equal(State.entries[0].fields?.paid_amount?.current, '188.50');
  });

  it('BatchVerificationModal 响应重验开关、并发选择与进度状态更新', async () => {
    const planCounts: number[] = [];
    let devSettingsOpened = 0;

    const entries: ActionEntryLike[] = [
      {
        id: 'e-run',
        invoice_no: '251100010',
        invoice_date: '2026-03-01',
        total: '120.00',
      },
      {
        id: 'e-has-inspect',
        invoice_no: '251100011',
        invoice_date: '2026-03-02',
        total: '240.00',
        attachment_types: { inspection_pdf: 1 },
        inspection: { count: 1, files: 1 },
      },
      {
        id: 'e-incomplete',
        invoice_no: '',
        invoice_date: '',
        seller: '缺字段供应商',
        total: '90.00',
      },
    ];

    const { host, instance } = mountComponent(BatchVerificationModal, {
      entries,
      aiReady: false,
      onOpenDevSettings: () => {
        devSettingsOpened++;
      },
      onPlanChange: (count: number) => {
        planCounts.push(count);
      },
    });
    const exposed = instance as unknown as BatchVerificationModalHandle;

    assert.equal(planCounts[0], 1);
    assert.deepEqual(exposed.getSelectedEntryIds(), ['e-run']);
    assert.equal(host.querySelector('[data-batch-count]')?.textContent, '共 3 条，可立即查验 1 条');

    (host.querySelector('[data-open-dev-settings]') as HTMLButtonElement).click();
    assert.equal(devSettingsOpened, 1);

    // 勾选“已有查验单也重新查验”后，可执行数量从 1 变为 2
    const replaceBox = host.querySelector('[data-batch-replace]') as HTMLInputElement;
    replaceBox.checked = true;
    replaceBox.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();

    assert.equal(planCounts[planCounts.length - 1], 2);
    assert.deepEqual(exposed.getSelectedEntryIds(), ['e-run', 'e-has-inspect']);
    assert.equal(host.querySelector('[data-batch-count]')?.textContent, '共 3 条，可立即查验 2 条');

    // 应用任务进度并切换运行中禁用态
    exposed.setRunning(true);
    exposed.applyJobProgress(
      {
        id: 'job-1',
        done: false,
        total: 2,
        completed: 1,
        succeeded: 1,
        failed: 1,
        skipped: 0,
        cost: 0,
        items: [
          { entry_id: 'e-run', state: 'done', message: '查验成功' },
          { entry_id: 'e-has-inspect', state: 'failed', message: '验证码超时' },
        ],
      } satisfies VerificationBatchJob,
      1,
    );
    await flush();

    assert.equal(replaceBox.disabled, true);
    assert.equal((host.querySelector('[data-batch-concurrency]') as HTMLSelectElement).disabled, true);
    assert.equal(host.querySelector('[data-batch-row="e-run"]')?.classList.contains('done'), true);
    assert.equal(host.querySelector('[data-batch-row="e-has-inspect"]')?.classList.contains('failed'), true);
    assert.equal(
      (host.querySelector('[data-batch-summary]') as HTMLElement).classList.contains('hidden'),
      false,
    );
  });

  it('EntryDetailModal 支持锁定字段修正、可编辑字段保存、内联核对与已报销锁定只读', async () => {
    const p1 = makeProfile({ id: 'p1', name: '林远' });
    State.profiles = [p1];
    State.profileById = { p1 };

    const detail = makeEntryDetail({
      id: 'e-detail',
      invoice_no: '251100088',
      total: '300.00',
      check_status: 'warning',
      check_lines: [{ text: '购买方税号待核对', category: 'buyer', reviewed: false }],
      check_open: ['购买方税号待核对'],
    });
    State.entries = [makeEntry({ id: 'e-detail', invoice_no: '251100088', check_status: 'warning' })];

    const reviewedDetail = makeEntryDetail({
      ...detail,
      check_status: 'warning',
      check_lines: [{ text: '购买方税号待核对', category: 'buyer', reviewed: true }],
      check_open: [],
    });

    let reopenCount = 0;
    const bridge = resetBridge({
      correct_locked_field: () => detail,
      update_field: () => detail,
      review_check_lines: () => reviewedDetail,
      list_batches: () => [],
    });

    const { host, unmount } = mountComponent(EntryDetailModal, {
      entry: detail,
      reimbBatch: null,
      reimbLocked: false,
      railway: false,
      hubBannerHtml: '',
      showOcrSection: false,
      showPayAiSection: false,
      payAiFlagged: false,
      trackDetailSave: async (fn: () => Promise<boolean>) => fn(),
      getModal: () => ({ mask: host, body: host, foot: host, close: () => {}, requestClose: async () => {} }),
      onReopen: async () => {
        reopenCount++;
      },
      onOnlineVerification: () => {},
    });

    // 1. 锁定字段点击进入编辑，Esc 取消不调用后端，修改后 blur 调用 correct_locked
    const invoiceWrap = host.querySelector('[data-locked="invoice_no"]') as HTMLElement;
    const invoiceInput = invoiceWrap.querySelector('.locked-input') as HTMLInputElement;
    (invoiceWrap.querySelector('.locked-val') as HTMLElement).click();
    await flush();
    assert.equal(invoiceWrap.classList.contains('locked-editing'), true);

    invoiceInput.value = '999999999';
    invoiceInput.dispatchEvent(new Event('input', { bubbles: true }));
    invoiceInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush();
    assert.equal(invoiceWrap.classList.contains('locked-editing'), false);
    assert.equal(bridge.callsFor('correct_locked_field').length, 0);

    (invoiceWrap.querySelector('.locked-val') as HTMLElement).click();
    await flush();
    invoiceInput.value = '251100099';
    invoiceInput.dispatchEvent(new Event('input', { bubbles: true }));
    invoiceInput.dispatchEvent(new Event('blur'));
    await flush(3);
    assert.deepEqual(bridge.callsFor('correct_locked_field')[0]?.args, ['e-detail', 'invoice_no', '251100099', '']);
    assert.equal(reopenCount, 1);

    // 2. 可编辑字段 change 触发 update_field
    const paidInput = host.querySelector('[data-edit="paid_amount"]') as HTMLInputElement;
    paidInput.value = '295.00';
    paidInput.dispatchEvent(new Event('input', { bubbles: true }));
    paidInput.dispatchEvent(new Event('change', { bubbles: true }));
    await flush(3);
    assert.deepEqual(bridge.callsFor('update_field')[0]?.args, ['e-detail', 'paid_amount', '295.00', '']);

    // 3. 详情页内联核对提醒后，顶部“识别提醒”徽标响应式消失
    assert.equal(host.querySelector('[data-detail-check-badge] .badge')?.textContent, '识别提醒');
    (host.querySelector('[data-check-review="0"]') as HTMLButtonElement).click();
    await flush(4);
    assert.deepEqual(bridge.callsFor('review_check_lines')[0]?.args, [
      'e-detail',
      ['购买方税号待核对'],
      true,
      '',
    ]);
    assert.equal(host.querySelector('[data-detail-check-badge] .badge'), null);

    unmount();

    // 4. 已报销锁定态展示提示语，禁用实付金额输入并隐藏锁定字段输入框，但允许编辑备注
    const lockedMount = mountComponent(EntryDetailModal, {
      entry: detail,
      reimbBatch: makeBatch({
        id: 'b-reimb',
        name: '3 月第一批',
        reimbursement_stage: 'reimbursed',
        reimbursement_date: '2026-03-20',
      }),
      reimbLocked: true,
      railway: false,
      hubBannerHtml: '',
      showOcrSection: false,
      showPayAiSection: false,
      payAiFlagged: false,
      trackDetailSave: async (fn: () => Promise<boolean>) => fn(),
      getModal: () => ({
        mask: lockedMount.host,
        body: lockedMount.host,
        foot: lockedMount.host,
        close: () => {},
        requestClose: async () => {},
      }),
      onReopen: async () => {},
      onOnlineVerification: () => {},
    });

    assert.match(
      lockedMount.host.querySelector('.reimb-detail-lock-notice')?.textContent || '',
      /所属批次「3 月第一批」已于 2026-03-20 报销并锁定/,
    );
    assert.equal((lockedMount.host.querySelector('[data-edit="paid_amount"]') as HTMLInputElement).disabled, true);
    assert.equal(lockedMount.host.querySelector('[data-locked="invoice_no"] .locked-input'), null);
    assert.ok(lockedMount.host.querySelector('[data-edit="notes"]'));
  });
});
