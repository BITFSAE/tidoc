import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { defineComponent, h, ref } from 'vue';
import BatchVerificationModal from '@/actions/BatchVerificationModal.vue';
import type { ActionEntryLike, BatchVerificationModalHandle, VerificationBatchJob } from '@/actions/types';
import EntryDetailModal from '@/detail/EntryDetailModal.vue';
import ModalFrame from '@/dialogs/ModalFrame.vue';
import SelectField from '@/select/SelectField.vue';
import { quickPaidFlow } from '@/workspace/actions';
import { confirmDialog, mkBtn, modal, openOnce } from '@/workspace/modal';
import { entryState, profileState } from '@/workspace/state';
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

  it('modal() 与 ModalFrame 统一焦点、键盘、遮罩、openOnce、_onResume 及下拉 Esc 嵌套交互', async () => {
    const appEl = document.getElementById('app') as HTMLElement;
    const modalRoot = document.getElementById('modalRoot') as HTMLElement;
    const origGetClientRects = HTMLElement.prototype.getClientRects;
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLElement.prototype.getClientRects = function () {
      if (this.hidden || this.closest('[hidden], [inert]') || this.style.display === 'none') {
        return [] as unknown as DOMRectList;
      }
      return [{ left: 0, top: 0, width: 80, height: 24, right: 80, bottom: 24 }] as unknown as DOMRectList;
    };
    HTMLCanvasElement.prototype.getContext = (() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    try {
      const openerBtn = document.createElement('button');
      openerBtn.textContent = '打开声明式弹窗';
      appEl.appendChild(openerBtn);
      openerBtn.focus();

      // 1. 声明式 ModalFrame (v-model)：统一聚焦、Enter 提交、Tab 环绕、遮罩防误触、guard 与层级叠加
      const open = ref(false);
      const allowClose = ref(false);
      let saveClicks = 0;
      let closeEvents = 0;

      const mountedFrame = mountComponent(defineComponent({
        setup() {
          return () => h(
            ModalFrame,
            {
              modelValue: open.value,
              'onUpdate:modelValue': (v: boolean) => { open.value = v; },
              onClose: () => { closeEvents += 1; },
              title: '声明式窗体',
              modalKey: 'decl-modal',
              guard: () => allowClose.value,
            },
            {
              'header-actions': () => [
                h('button', { type: 'button', class: 'modal-head-action', id: 'declHeadHelp' }, '帮助'),
              ],
              default: () => [
                h('input', { id: 'declInput', type: 'text', value: 'abc' }),
                h('textarea', { id: 'declArea', value: 'note' }),
                h('select', { id: 'declRawSelect' }, [h('option', { value: '1' }, '原生保留')]),
              ],
              footer: () => [
                h('button', { type: 'button', class: 'btn ghost', id: 'declCancel', onClick: () => { open.value = false; } }, '取消'),
                h('button', { type: 'button', class: 'btn primary', id: 'declSave', onClick: () => { saveClicks += 1; } }, '保存'),
              ],
            },
          );
        },
      }));

      open.value = true;
      await flush();

      assert.equal(modalRoot.children.length, 1);
      const declMask = modalRoot.children[0] as HTMLElement & { _onResume?: (closed: HTMLElement) => void };
      assert.equal(declMask.dataset.modalKey, 'decl-modal');
      assert.equal(declMask.style.zIndex, '51');
      assert.equal(appEl.inert, true);
      // 不再增强原生 <select>
      assert.equal(declMask.querySelector('#declRawSelect')?.closest('.select-field'), null);

      const declInput = document.getElementById('declInput') as HTMLInputElement;
      const declArea = document.getElementById('declArea') as HTMLTextAreaElement;
      const declSave = document.getElementById('declSave') as HTMLButtonElement;
      assert.equal(document.activeElement, declInput);
      assert.equal(declInput.selectionStart, 3);

      declInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      assert.equal(saveClicks, 1);
      declArea.focus();
      declArea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      assert.equal(saveClicks, 1);
      declArea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
      assert.equal(saveClicks, 2);

      declSave.focus();
      declSave.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      assert.equal(document.activeElement, document.getElementById('declHeadHelp'));

      // 弹窗内拖拽到遮罩不关闭；直接点击遮罩受 guard 拦截
      declInput.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      declMask.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await flush();
      assert.equal(open.value, true);

      declMask.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      declMask.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await flush();
      assert.equal(open.value, true);

      // 2. 在声明式弹窗上叠加命令式 modal() 与 transient confirmDialog()，验证栈、_onResume 与焦点归还
      const resumed: string[] = [];
      declMask._onResume = (closed) => {
        resumed.push(closed.dataset.modalKey || 'anon');
      };

      declSave.focus();
      const topModal = modal({
        title: '上层命令式窗体',
        key: 'imp-top',
        compact: true,
        body: '<p>内容</p>',
        footer: [mkBtn('完成', 'primary', () => topModal.close())],
      });
      await flush();

      assert.equal(modalRoot.children.length, 2);
      assert.equal(declMask.inert, true);
      assert.equal(topModal.mask.style.zIndex, '52');
      // compact 窗体在框体上直接回车触发主按钮关闭
      let topClicks = 0;
      (topModal.foot.querySelector('button') as HTMLButtonElement).onclick = () => {
        topClicks += 1;
        topModal.close();
      };
      (topModal.mask.querySelector('.modal') as HTMLElement).dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
      assert.equal(topClicks, 1);
      assert.equal(modalRoot.children.length, 1);
      assert.equal(declMask.inert, false);
      assert.equal(document.activeElement, declSave);
      await flush();
      assert.deepEqual(resumed, ['imp-top']);

      // transient confirmDialog 关闭后不触发下层 _onResume
      const transientConfirm = confirmDialog({ title: '临时确认', message: '继续？' });
      assert.equal(modalRoot.children.length, 2);
      (modalRoot.children[1].querySelector('.modal-foot .btn.primary') as HTMLButtonElement).click();
      assert.equal(await transientConfirm, true);
      await flush();
      assert.deepEqual(resumed, ['imp-top']);

      // 声明式弹窗自身按下 Escape（放行 guard 后）关闭并归还焦点给 openerBtn
      allowClose.value = true;
      declMask.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await flush();
      assert.equal(open.value, false);
      assert.equal(closeEvents, 1);
      assert.equal(modalRoot.children.length, 0);
      assert.equal(appEl.inert, false);
      assert.equal(document.activeElement, openerBtn);
      mountedFrame.unmount();

      // 3. openOnce 去重、is-deferred 遮罩保护与 replace 替换过渡
      const onceResult = await openOnce('once-k', async (pending) => {
        assert.equal(pending.mask.classList.contains('is-deferred'), true);
        pending.mask.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        pending.mask.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await flush();
        assert.equal(modalRoot.children.length, 1);

        const dup = await openOnce('once-k', async () => 'ignored');
        assert.equal(dup, undefined);

        const finalModal = modal({
          title: '加载完成',
          key: 'once-k',
          replace: pending.mask,
          bodyComponent: SelectField,
          bodyProps: {
            id: 'impSelect',
            modelValue: 'a',
            options: [
              { value: 'a', label: '选项 A' },
              { value: 'b', label: '选项 B' },
            ],
            ariaLabel: '命令式下拉',
          },
          footer: [mkBtn('关闭', 'ghost', () => finalModal.close())],
        });
        assert.equal(pending.mask.classList.contains('is-replaced'), true);

        // 在命令式弹窗中打开 SelectField：第一次 Esc（即使焦点在弹窗框体上）只关下拉，第二次 Esc 关弹窗
        const trigger = document.getElementById('impSelect') as HTMLButtonElement;
        trigger.focus();
        trigger.click();
        await flush();
        const menu = document.getElementById('selectMenu') as HTMLElement;
        assert.equal(menu.hidden, false);

        (finalModal.mask.querySelector('.modal') as HTMLElement).focus();
        (finalModal.mask.querySelector('.modal') as HTMLElement).dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        );
        await flush();
        assert.equal(menu.hidden, true);
        assert.equal(modalRoot.children.length, 2); // pending (replaced) + finalModal
        assert.equal(document.activeElement, trigger);

        trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await flush();
        return 'ok';
      }, '加载中');

      assert.equal(onceResult, 'ok');
      assert.equal(modalRoot.children.length, 0);
      assert.equal(appEl.inert, false);

      // 4. 声明式弹窗 closeOnEsc=false 时，第一次 Esc 仍关闭嵌套 SelectField，第二次 Esc 不关闭弹窗
      const keepOpen = ref(true);
      const keepSelect = ref('x');
      const escGuardFrame = mountComponent(defineComponent({
        setup() {
          return () => h(
            ModalFrame,
            {
              open: keepOpen.value,
              'onUpdate:open': (v: boolean) => { keepOpen.value = v; },
              closeOnEsc: false,
              title: '禁 Esc 窗体',
            },
            {
              default: () => h(SelectField, {
                id: 'declSelect',
                modelValue: keepSelect.value,
                'onUpdate:modelValue': (v: string) => { keepSelect.value = v; },
                options: [
                  { value: 'x', label: 'X' },
                  { value: 'y', label: 'Y' },
                ],
                ariaLabel: '声明式下拉',
              }),
            },
          );
        },
      }));
      await flush();

      const declTrigger = document.getElementById('declSelect') as HTMLButtonElement;
      declTrigger.focus();
      declTrigger.click();
      await flush();
      const sharedMenu = document.getElementById('selectMenu') as HTMLElement;
      assert.equal(sharedMenu.hidden, false);

      declTrigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await flush();
      assert.equal(sharedMenu.hidden, true);
      assert.equal(keepOpen.value, true);

      declTrigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await flush();
      assert.equal(keepOpen.value, true);
      escGuardFrame.unmount();
      await flush();
      assert.equal(modalRoot.children.length, 0);
      assert.equal(appEl.inert, false);
    } finally {
      HTMLElement.prototype.getClientRects = origGetClientRects;
      HTMLCanvasElement.prototype.getContext = origGetContext;
    }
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
    entryState.entries = [entry];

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
    assert.equal(entryState.entries[0].fields?.paid_amount?.current, '188.50');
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
    assert.equal((host.querySelector('[data-batch-concurrency] .select-trigger') as HTMLButtonElement).disabled, true);
    assert.equal(host.querySelector('[data-batch-row="e-run"]')?.classList.contains('done'), true);
    assert.equal(host.querySelector('[data-batch-row="e-has-inspect"]')?.classList.contains('failed'), true);
    assert.equal(
      (host.querySelector('[data-batch-summary]') as HTMLElement).classList.contains('hidden'),
      false,
    );
  });

  it('EntryDetailModal 支持锁定字段修正、可编辑字段保存、内联核对与已报销锁定只读', async () => {
    const p1 = makeProfile({ id: 'p1', name: '林远' });
    profileState.profiles = [p1];
    profileState.profileById = { p1 };

    const detail = makeEntryDetail({
      id: 'e-detail',
      invoice_no: '251100088',
      total: '300.00',
      check_status: 'warning',
      check_lines: [{ text: '购买方税号待核对', category: 'buyer', reviewed: false }],
      check_open: ['购买方税号待核对'],
    });
    entryState.entries = [makeEntry({ id: 'e-detail', invoice_no: '251100088', check_status: 'warning' })];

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
      banner: null,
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
      banner: null,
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
