import { nextTick } from 'vue';
import OverviewColumns from '@/adapter/OverviewColumns.vue';
import { readHiddenColumns, saveHiddenColumns } from '@/adapter/overviewColumns';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { buildEntryContextMenu, type EntryMenuCallbacks } from '@/actions/contextMenu';
import BatchVerificationModal from '@/actions/BatchVerificationModal.vue';
import InspectionReplacementModal from '@/actions/InspectionReplacementModal.vue';
import OnlineVerificationModal from '@/actions/OnlineVerificationModal.vue';
import type { ActionEntryLike, BatchVerificationModalHandle, VerificationModalHandle } from '@/actions/types';
import AddAttachmentDialog from '@/dialogs/AddAttachmentDialog.vue';
import AttachDroppedFilesDialog from '@/dialogs/AttachDroppedFilesDialog.vue';
import { closeMenu } from '@/select/controller';
import { dropEntryLabel, type MaterialFileInfo } from '@/workspace/drop';
import { filterState } from '@/workspace/state';
import {
  flush,
  makeEntry,
  mountComponent,
  resetBridge,
  resetDom,
  resetWorkspaceState,
} from './support/testUtils';

async function selectOption(trigger: HTMLElement, value: string): Promise<void> {
  trigger.click();
  await flush();
  const option = document.querySelector<HTMLElement>(
    `#selectMenu .select-menu-option[data-value="${encodeURIComponent(value)}"]`,
  );
  assert.ok(option, `未找到选项: ${value}`);
  option.click();
  await flush();
}

describe('Actions & Attachment Dialogs SelectField 与领域状态迁移', () => {
  beforeEach(() => {
    resetDom();
    resetWorkspaceState();
    resetBridge();
  });

  afterEach(() => {
    closeMenu();
    resetDom();
    resetWorkspaceState();
  });

  it('AddAttachmentDialog 将 id="atType" 落在 trigger 上并通过 SelectField 更新材料类型', async () => {
    const { host, instance } = mountComponent(AddAttachmentDialog, {
      presetType: 'inspection_pdf',
    });
    const exposed = instance as unknown as { getType: () => string };

    const trigger = host.querySelector('#atType') as HTMLButtonElement | null;
    assert.ok(trigger);
    assert.equal(trigger.tagName, 'BUTTON');
    assert.equal(trigger.classList.contains('select-trigger'), true);
    assert.equal(host.querySelector('select'), null);
    assert.equal(exposed.getType(), 'inspection_pdf');

    await selectOption(trigger, 'payment_screenshot');
    assert.equal(exposed.getType(), 'payment_screenshot');
    assert.match(host.textContent ?? '', /多张付款截图/);
    for (const type of ['invoice_pdf', 'invoice_xml']) {
      await selectOption(trigger, type);
      assert.match(host.textContent ?? '', /同一张发票.*单独新建条目/);
      assert.doesNotMatch(host.textContent ?? '', /多张付款截图/);
    }
    await selectOption(trigger, 'physical_image');
    assert.match(host.textContent ?? '', /多张实物图/);
    assert.doesNotMatch(host.textContent ?? '', /单独新建条目/);
  });

  it('AttachDroppedFilesDialog 通过 SelectField 联动条目、材料类型与自定义角色', async () => {
    const entries = [
      makeEntry({
        id: 'e-custom',
        invoice_no: '251100001',
        material_roles: [
          { id: 'custom:contract', label: '采购合同' },
        ],
      }),
      makeEntry({
        id: 'e-plain',
        invoice_no: '251100002',
        material_roles: [],
      }),
    ];
    const infos: MaterialFileInfo[] = [
      { path: '/tmp/pay.png', name: 'pay.png', type: 'payment_screenshot', binding_reason: '需手动确认' },
    ];

    const { host, instance } = mountComponent(AttachDroppedFilesDialog, {
      infos,
      entries,
      entryLabel: dropEntryLabel,
    });
    const exposed = instance as unknown as {
      getSelectedInfos: () => Array<MaterialFileInfo & { entryId: string; role_id: string | null }>;
    };

    const entryTrigger = host.querySelector('[data-drop-entry="0"] .select-trigger') as HTMLButtonElement;
    const typeTrigger = host.querySelector('[data-drop-type="0"] .select-trigger') as HTMLButtonElement;
    const roleField = host.querySelector('[data-drop-role="0"]') as HTMLElement;
    const roleTrigger = roleField.querySelector('.select-trigger') as HTMLButtonElement;

    assert.equal(host.querySelector('select'), null);
    assert.equal(roleField.classList.contains('hidden'), true);

    await selectOption(entryTrigger, 'e-custom');
    assert.equal(roleField.classList.contains('hidden'), false);

    await selectOption(roleTrigger, 'custom:contract');
    assert.deepEqual(
      exposed.getSelectedInfos().map((item) => ({
        entryId: item.entryId,
        type: item.type,
        role_id: item.role_id,
      })),
      [{ entryId: 'e-custom', type: 'other', role_id: 'custom:contract' }],
    );

    // 改选具体材料类型时清空自定义角色
    await selectOption(typeTrigger, 'inspection_pdf');
    assert.equal(exposed.getSelectedInfos()[0].role_id, null);
    assert.equal(exposed.getSelectedInfos()[0].type, 'inspection_pdf');

    // 切换到没有自定义角色的条目时隐藏角色下拉并清空 role_id
    await selectOption(roleTrigger, 'custom:contract');
    await selectOption(entryTrigger, 'e-plain');
    assert.equal(roleField.classList.contains('hidden'), true);
    assert.equal(exposed.getSelectedInfos()[0].role_id, null);
  });

  it('InspectionReplacementModal 与 OnlineVerificationModal 通过 SelectField 选择查验单处理方式', async () => {
    const replaceMount = mountComponent(InspectionReplacementModal, {
      attachments: [
        { id: 'one', original_name: 'first.pdf', added_at: '2026-03-01' },
        { id: 'two', original_name: 'second.pdf', added_at: '2026-03-02' },
      ],
    });
    const replaceExposed = replaceMount.instance as unknown as { getReplaceId: () => string };
    assert.equal(replaceExposed.getReplaceId(), 'two');
    await selectOption(
      replaceMount.host.querySelector('[data-inspection-replace] .select-trigger') as HTMLButtonElement,
      'one',
    );
    assert.equal(replaceExposed.getReplaceId(), 'one');
    replaceMount.unmount();

    const verifyMount = mountComponent(OnlineVerificationModal, {
      info: {
        invoice_no: ' 251100088 ',
        invoice_date: '20260310',
        verification_value: '150.00',
        auto_available: true,
        auto_save: true,
        existing_inspections: [
          { id: 'ins-1', name: 'old-1.pdf', count: 1 },
          { id: 'ins-2', name: 'old-2.pdf', count: 2 },
        ],
      },
      watchDirectory: '',
      trashSource: false,
    });
    const verifyExposed = verifyMount.instance as unknown as VerificationModalHandle;
    assert.deepEqual(verifyExposed.getFields(), {
      invoice_no: '251100088',
      invoice_date: '20260310',
      verification_value: '150.00',
    });
    assert.deepEqual(verifyExposed.getSaveChoice(), { mode: 'replace', replace_id: 'ins-2' });
    assert.equal(verifyExposed.isAuto(), true);

    const saveTrigger = verifyMount.host.querySelector('[data-verification-save] .select-trigger') as HTMLButtonElement;
    await selectOption(saveTrigger, 'keep');
    assert.deepEqual(verifyExposed.getSaveChoice(), { mode: 'keep' });

    verifyExposed.setLocked(true);
    await flush();
    assert.equal(saveTrigger.disabled, true);
  });

  it('BatchVerificationModal 通过 SelectField 切换并发数并在运行中禁用触发器', async () => {
    const entries: ActionEntryLike[] = [
      { id: 'e1', invoice_no: '251100010', invoice_date: '20260301', total: '120.00' },
    ];
    const { host, instance } = mountComponent(BatchVerificationModal, {
      entries,
      aiReady: true,
      onOpenDevSettings: () => {},
      onPlanChange: () => {},
    });
    const exposed = instance as unknown as BatchVerificationModalHandle;
    const trigger = host.querySelector('[data-batch-concurrency] .select-trigger') as HTMLButtonElement;

    assert.equal(exposed.getConcurrency(), 2);
    await selectOption(trigger, '4');
    assert.equal(exposed.getConcurrency(), 4);

    exposed.setRunning(true);
    await flush();
    assert.equal(trigger.disabled, true);
  });

  it('buildEntryContextMenu 读取 filterState.quickView 与 checkCategory 过滤重复提醒筛选项', () => {
    const noop = () => {};
    const callbacks: EntryMenuCallbacks = {
      closeMenu: noop,
      openEntryDetail: noop,
      quickNoteFlow: noop,
      tagSelectionFlow: noop,
      batchEntryNoteFlow: noop,
      doExport: noop,
      openPrintDialog: noop,
      quickPaidFlow: noop,
      quickAddAttachment: noop,
      onlineVerificationFlow: noop,
      openOcrDialog: noop,
      setQuickView: noop,
      reviewAllLines: noop,
      addSelectionToBatch: noop,
      removeEntryFromCurrentBatch: noop,
      quickDelete: noop,
    };
    const entry: ActionEntryLike = {
      id: 'e-menu',
      check_status: 'warning',
      check_open: ['amount', 'title'],
      check_lines: [{ text: '金额差异', category: 'amount', reviewed: false }],
    };

    filterState.quickView = 'warning';
    filterState.checkCategory = 'amount';

    const menu = buildEntryContextMenu(entry, '', callbacks);
    const labels = [...menu.querySelectorAll('button')].map((btn) => btn.textContent || '');
    assert.equal(labels.some((text) => text.includes('只看「发票金额」提醒')), false);
    assert.equal(labels.some((text) => text.includes('只看「抬头税号」提醒')), true);
  });
});

it('总览列默认全选，取消不保存，恢复全选保留未显示的客票偏好', async () => {
  localStorage.removeItem('tidoc.overview.hiddenColumns');
  assert.deepEqual(readHiddenColumns(), []);
  saveHiddenColumns(['passenger']);
  const { host, unmount } = mountComponent(OverviewColumns, { modelValue: readHiddenColumns(), railway: false });
  const boxes = host.querySelectorAll<HTMLInputElement>('input');
  assert.equal(boxes.length, 15);
  assert.ok([...boxes].every(box => box.checked));
  boxes[2].click();
  await nextTick();
  assert.deepEqual(readHiddenColumns(), ['passenger']);
  assert.equal(boxes[2].checked, false);
  host.querySelector('button')!.click();
  await nextTick();
  assert.ok(boxes[2].checked);
  for (const box of [...boxes].slice(1)) {
    box.click();
    await nextTick();
  }
  assert.ok(boxes[0].disabled);
  assert.deepEqual(readHiddenColumns(), ['passenger']);
  unmount();
  localStorage.removeItem('tidoc.overview.hiddenColumns');
});

it('重新打开总览时恢复常规列和铁路客票列的选择', async () => {
  saveHiddenColumns(['reviewer', 'passenger']);
  const { host, unmount } = mountComponent(OverviewColumns, { modelValue: readHiddenColumns(), railway: true });
  const unchecked = [...host.querySelectorAll('input:not(:checked)')];
  assert.deepEqual(unchecked.map(box => box.closest('label')?.textContent?.trim()), ['审核人', '乘车人']);
  host.querySelector('button')!.click();
  await nextTick();
  assert.equal(host.querySelectorAll('input:not(:checked)').length, 0);
  unmount();
  localStorage.removeItem('tidoc.overview.hiddenColumns');
});
