import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { notices } from '@/feedback/notifications';
import {
  openQrFailureDialog,
  reportQrOutcome,
  retryQrTicket,
  type QrReport,
  type QrReportFailure,
} from '@/qr-ticket';
import QrReportBanner from '@/transfer/QrReportBanner.vue';
import type { BatchScanResult } from '@/transfer/types';
import { profileState } from '@/workspace/state';
import {
  flush,
  makeProfile,
  mountComponent,
  resetBridge,
  resetDom,
  resetWorkspaceState,
} from './support/testUtils';

describe('QrReportBanner 与 openQrFailureDialog 二维码取票结果组件', () => {
  beforeEach(() => {
    notices.splice(0);
    resetDom();
    resetWorkspaceState();
    resetBridge();
  });

  afterEach(() => {
    notices.splice(0);
    resetDom();
    resetWorkspaceState();
  });

  it('根据 report 渲染空状态、纯成功提示、混合告警/失败与 standalone 对话框样式，且转义文本并隐藏链接', async () => {
    const empty = mountComponent(QrReportBanner, { report: { fetched: [], failed: [] } });
    assert.equal(empty.host.children.length, 0);
    empty.unmount();

    const nullable = mountComponent(QrReportBanner, { report: null });
    assert.equal(nullable.host.children.length, 0);
    nullable.unmount();

    const clean = mountComponent(QrReportBanner, {
      report: {
        fetched: [
          { name: 'a.png', invoice_no: 'N1', warnings: [] },
          { name: 'b.png', invoice_no: 'N2', warnings: [] },
        ],
        failed: [],
        duplicates: 1,
      },
    });
    const cleanHead = clean.host.querySelector('.hint.ok.qr-report-head') as HTMLElement | null;
    assert.ok(cleanHead);
    assert.equal(clean.host.querySelector('.qr-report'), null);
    assert.match(cleanHead.textContent || '', /已从税务平台取回 2 张发票的文件。/);
    assert.match(cleanHead.textContent || '', /另有 1 张图片的发票号码重复，已合并。/);
    clean.unmount();

    const mixedReport: QrReport = {
      fetched: [
        { name: 'ok.png', invoice_no: 'N1', warnings: ['<script>alert(1)</script>只取回 PDF'] },
      ],
      failed: [
        {
          name: '<b>x</b>.png',
          invoice_no: 'N2',
          error: '税务平台拒绝了软件的自动下载请求。',
          code: 'blocked',
          stage: 'download',
          detail: 'http 403',
          open_url: 'https://dppt.example.chinatax.gov.cn:8443/v/secret-token',
        },
        {
          name: 'y.png',
          invoice_no: '',
          error: '页面可能已改版',
          code: 'platform_changed',
          stage: 'link',
          open_url: '',
        },
      ],
      duplicates: 2,
    };

    const inline = mountComponent(QrReportBanner, { report: mixedReport });
    assert.equal(inline.host.querySelector('.qr-report-dialog'), null);
    const reportEl = inline.host.querySelector('.qr-report.has-error') as HTMLElement | null;
    assert.ok(reportEl);
    assert.ok(!reportEl.innerHTML.includes('<b>x</b>'));
    assert.ok(!reportEl.innerHTML.includes('<script>'));
    assert.ok(!reportEl.innerHTML.includes('secret-token'));
    assert.ok(reportEl.textContent?.includes('<b>x</b>.png · 发票号码 N2'));
    assert.ok(reportEl.textContent?.includes('<script>alert(1)</script>只取回 PDF'));
    assert.match(reportEl.querySelector('.qr-report-head')?.textContent || '', /二维码取票：取回 1 张，2 张没有成功/);
    assert.equal(reportEl.querySelector('.qr-report-row.err span')?.getAttribute('title'), '下载文件：http 403');
    assert.equal(reportEl.querySelectorAll('[data-qr-open]').length, 1);
    assert.equal(reportEl.querySelectorAll('[data-qr-retry]').length, 1);
    assert.match(reportEl.querySelectorAll('.qr-report-row.err')[1]?.textContent || '', /用手机扫描/);
    inline.unmount();

    const standalone = mountComponent(QrReportBanner, { report: mixedReport, standalone: true });
    assert.ok(standalone.host.querySelector('.qr-report-dialog > .qr-report.has-error'));
    assert.equal(standalone.host.textContent?.includes('二维码取票：'), false);
    assert.match(standalone.host.querySelector('.qr-report-head')?.textContent || '', /下载 PDF \/ XML 后，把文件拖进软件即可。/);
    standalone.unmount();
  });

  it('在浏览器打开按钮按对象引用传参并在失败时弹出错误提示', async () => {
    const opened: string[] = [];
    let shouldReject = false;
    resetBridge({
      open_external_url: (url) => {
        opened.push(String(url));
        if (shouldReject) throw new Error('无法拉起浏览器');
        return {};
      },
    });

    const { host } = mountComponent(QrReportBanner, {
      report: {
        fetched: [],
        failed: [
          {
            name: 'a.png',
            invoice_no: '',
            error: '失败',
            code: 'link_invalid',
            stage: 'download',
            open_url: '',
          },
          {
            name: 'b.png',
            invoice_no: 'N2',
            error: '拦截',
            code: 'blocked',
            stage: 'download',
            open_url: 'https://dppt.example.chinatax.gov.cn:8443/v/token-2',
          },
        ],
      },
    });

    assert.equal(host.querySelector('[data-qr-open="0"]'), null);
    const openBtn = host.querySelector('[data-qr-open="1"]') as HTMLButtonElement | null;
    assert.ok(openBtn);
    openBtn.click();
    await flush();
    assert.deepEqual(opened, ['https://dppt.example.chinatax.gov.cn:8443/v/token-2']);

    shouldReject = true;
    openBtn.click();
    await flush();
    assert.equal(notices.at(-1)?.kind, 'err');
    assert.match(notices.at(-1)?.text || '', /无法拉起浏览器/);
  });

  it('QrReportBanner 重试时防止重复点击、成功后打开预览、失败清理临时文件并恢复按钮', async () => {
    let resolveFetch!: (value: unknown) => void;
    let fetchMode: 'pending' | 'empty' | 'scan_fail' | 'preview_throw' = 'pending';
    const scanResult: BatchScanResult = {
      groups: [{ key: 'g1', label: '1', files: [{ path: '/stage/retry.xml', name: 'retry.xml', type: 'invoice_xml' }] }],
      total_files: 1,
    };

    const bridge = resetBridge({
      fetch_invoice_by_qr: (_path, options) => {
        const opts = options as { retry_url?: string } | null;
        assert.equal(opts?.retry_url, 'https://dppt.example.chinatax.gov.cn:8443/v/retry-token');
        if (fetchMode === 'pending') {
          return new Promise((resolve) => { resolveFetch = resolve; });
        }
        if (fetchMode === 'empty') {
          return { paths: [] };
        }
        return { paths: ['/stage/retry-fail.xml'] };
      },
      scan_files: () => {
        if (fetchMode === 'scan_fail') throw new Error('扫描损坏');
        return scanResult;
      },
      cleanup_dropped_files: () => ({ deleted: 1 }),
    });

    const emitted: Array<{ scan: BatchScanResult; label: string; paths: string[] }> = [];
    let throwInListener = false;

    const { host } = mountComponent(QrReportBanner, {
      report: {
        fetched: [],
        failed: [
          {
            name: 'retry-ok.png',
            invoice_no: 'N1',
            error: '网络超时',
            code: 'network',
            stage: 'download',
            open_url: 'https://dppt.example.chinatax.gov.cn:8443/v/retry-token',
          },
          {
            name: 'retry-err.png',
            invoice_no: 'N2',
            error: '网络超时',
            code: 'network',
            stage: 'download',
            open_url: 'https://dppt.example.chinatax.gov.cn:8443/v/retry-token',
          },
        ],
      },
      onRetryPreview: (scan: BatchScanResult, label: string, paths: string[]) => {
        if (throwInListener) throw new Error('打开预览失败');
        emitted.push({ scan, label, paths });
      },
    });

    const retryBtn0 = host.querySelector('[data-qr-retry="0"]') as HTMLButtonElement;
    retryBtn0.click();
    await flush();
    assert.equal(retryBtn0.disabled, true);
    assert.equal(retryBtn0.getAttribute('aria-busy'), 'true');
    assert.equal(retryBtn0.textContent?.trim(), '正在重试…');

    // 进行中再次点击不会重复触发请求
    retryBtn0.click();
    await flush();
    assert.equal(bridge.callsFor('fetch_invoice_by_qr').length, 1);

    resolveFetch({ paths: ['/stage/retry.xml'] });
    await flush(3);
    assert.equal(retryBtn0.disabled, true);
    assert.equal(retryBtn0.getAttribute('aria-busy'), null);
    assert.equal(retryBtn0.textContent?.trim(), '已取回');
    assert.deepEqual(emitted, [{ scan: scanResult, label: '二维码取票重试', paths: ['/stage/retry.xml'] }]);
    assert.equal(bridge.callsFor('cleanup_dropped_files').length, 0);

    // 第二个按钮依次覆盖空文件、scanFiles 报错、以及预览回调抛错时的路径清理与按钮恢复
    const retryBtn1 = host.querySelector('[data-qr-retry="1"]') as HTMLButtonElement;

    fetchMode = 'empty';
    retryBtn1.click();
    await flush(3);
    assert.equal(retryBtn1.disabled, false);
    assert.equal(retryBtn1.textContent?.trim(), '重试');
    assert.equal(bridge.callsFor('cleanup_dropped_files').length, 0);
    assert.match(notices.at(-1)?.text || '', /没有取回发票文件/);

    fetchMode = 'scan_fail';
    retryBtn1.click();
    await flush(3);
    assert.equal(retryBtn1.disabled, false);
    assert.equal(retryBtn1.textContent?.trim(), '重试');
    assert.deepEqual(bridge.callsFor('cleanup_dropped_files').map((c) => c.args[0]), [['/stage/retry-fail.xml']]);
    assert.match(notices.at(-1)?.text || '', /扫描损坏/);

    fetchMode = 'preview_throw';
    throwInListener = true;
    retryBtn1.click();
    await flush(3);
    assert.equal(retryBtn1.disabled, false);
    assert.equal(retryBtn1.textContent?.trim(), '重试');
    assert.deepEqual(
      bridge.callsFor('cleanup_dropped_files').map((c) => c.args[0]),
      [['/stage/retry-fail.xml'], ['/stage/retry-fail.xml']],
    );
    assert.match(notices.at(-1)?.text || '', /打开预览失败/);
  });

  it('重试期间关闭取票窗口，清理已下载文件且不再打开预览', async () => {
    let finishScan!: (value: unknown) => void;
    const bridge = resetBridge({
      fetch_invoice_by_qr: () => ({ paths: ['/stage/late.pdf'] }),
      scan_files: () => new Promise(resolve => { finishScan = resolve; }),
      cleanup_dropped_files: () => ({ deleted: 1 }),
    });
    const dialog = openQrFailureDialog({
      fetched: [],
      failed: [{
        name: 'late.png', invoice_no: 'N9', error: '网络超时', code: 'network',
        stage: 'download', open_url: 'https://example.invalid/late',
      }],
    });
    dialog.body.querySelector<HTMLButtonElement>('[data-qr-retry]')!.click();
    await flush();
    dialog.close();
    finishScan({ groups: [], total_files: 1 });
    await flush();
    assert.deepEqual(bridge.callsFor('cleanup_dropped_files').map(c => c.args[0]), [['/stage/late.pdf']]);
    assert.equal(document.querySelector('#modalRoot .modal-mask'), null);
  });

  it('openQrFailureDialog 使用 modal(bodyComponent, bodyProps) 挂载并在重试后打开导入预览、取消时清理文件', async () => {
    profileState.profiles = [makeProfile({ id: 'p1', name: '张三', reviewer: '王审' })];
    profileState.currentProfileId = 'p1';

    const bridge = resetBridge({
      fetch_invoice_by_qr: () => ({ paths: ['/stage/from-dialog.pdf'] }),
      scan_files: (paths) => ({
        groups: [{
          key: 'g-dlg',
          label: '1',
          files: [{ path: (paths as string[])[0], name: 'from-dialog.pdf', type: 'invoice_pdf' }],
        }],
        total_files: 1,
        invoice_pdf_count: 1,
      }),
      open_external_url: () => ({}),
      cleanup_dropped_files: () => ({ deleted: 1 }),
    });

    // 无失败时不弹窗
    reportQrOutcome(null);
    reportQrOutcome({ report: { fetched: [{ name: 'ok.png', invoice_no: 'N1', warnings: [] }], failed: [] } });
    const modalRoot = document.getElementById('modalRoot') as HTMLElement;
    assert.equal(modalRoot.children.length, 0);

    const failureReport: QrReport = {
      fetched: [],
      failed: [{
        name: 'bad.png',
        invoice_no: 'N9',
        error: '税务平台拒绝了软件的自动下载请求。',
        code: 'blocked',
        stage: 'download',
        open_url: 'https://dppt.example.chinatax.gov.cn:8443/v/dialog-secret',
      }],
    };
    reportQrOutcome({ report: failureReport });
    await flush();

    assert.equal(modalRoot.children.length, 1);
    const dialogMask = modalRoot.children[0] as HTMLElement;
    assert.equal(dialogMask.querySelector('h2')?.textContent, '二维码取票没有成功');
    assert.ok(dialogMask.querySelector('.modal-body .qr-report-dialog .qr-report.has-error'));
    assert.equal(dialogMask.textContent?.includes('二维码取票：'), false);
    assert.ok(!dialogMask.innerHTML.includes('dialog-secret'));

    (dialogMask.querySelector('[data-qr-open="0"]') as HTMLButtonElement).click();
    await flush();
    assert.deepEqual(
      bridge.callsFor('open_external_url').map((c) => c.args[0]),
      ['https://dppt.example.chinatax.gov.cn:8443/v/dialog-secret'],
    );

    // 点击重试后打开顶层「确认导入」预览窗口，失败弹窗保留在下方
    const retryBtn = dialogMask.querySelector('[data-qr-retry="0"]') as HTMLButtonElement;
    retryBtn.click();
    await flush(4);
    assert.equal(modalRoot.children.length, 2);
    assert.equal(retryBtn.disabled, true);
    assert.equal(retryBtn.textContent?.trim(), '已取回');
    const previewMask = modalRoot.children[1] as HTMLElement;
    assert.equal(previewMask.querySelector('h2')?.textContent, '确认导入');

    // 取消导入预览窗口时，清理本次重试取回的文件
    const cancelPreviewBtn = [...previewMask.querySelectorAll('.modal-foot button')].find(
      (btn) => btn.textContent?.trim() === '取消',
    ) as HTMLButtonElement;
    cancelPreviewBtn.click();
    await flush(3);
    assert.equal(modalRoot.children.length, 1);
    assert.deepEqual(
      bridge.callsFor('cleanup_dropped_files').map((c) => c.args[0]),
      [['/stage/from-dialog.pdf']],
    );

    // 关闭失败弹窗恢复主界面交互
    const closeBtn = dialogMask.querySelector('.modal-foot button') as HTMLButtonElement;
    closeBtn.click();
    await flush();
    assert.equal(modalRoot.children.length, 0);
    assert.equal((document.getElementById('app') as HTMLElement).inert, false);

    // 直接调用 openQrFailureDialog 与 retryQrTicket（缺少 open_url 时直接返回 false）
    const noUrlResult = await retryQrTicket({
      name: 'no-url.png',
      invoice_no: '',
      error: '失效',
      code: 'link_invalid',
      stage: 'link',
      open_url: '',
    } satisfies QrReportFailure);
    assert.equal(noUrlResult, false);

    const directModal = openQrFailureDialog(failureReport);
    await flush();
    assert.equal(modalRoot.children.length, 1);
    directModal.close();
    await flush();
    assert.equal(modalRoot.children.length, 0);
  });
});
