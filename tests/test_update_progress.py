"""Update progress and actions, executing the real frontend in Node."""

from tests.test_selection_performance import run_selection


def test_connecting_and_unknown_size_do_not_show_a_fake_zero_percent():
    run_selection(r"""
(async () => {
  const connecting = {state: 'downloading', stage: 'starting', downloaded_bytes: 0, total_bytes: 100};
  assert.equal(coreUpdateStage(connecting).short, '连接');
  assert.equal(coreUpdateProgressView(connecting).determinate, false);
  assert.match(coreUpdateProgressView(connecting).hintText, /正在连接下载服务器/);

  const unknown = {...connecting, stage: 'download', downloaded_bytes: 40, total_bytes: 0};
  assert.equal(coreUpdateStage(unknown).short, '下载');
  assert.equal(coreUpdateProgressView(unknown).determinate, false);
  assert.match(coreUpdateProgressView(unknown).hintText, /已下载/);

  const known = {...unknown, total_bytes: 100, progress: 0.4};
  assert.equal(coreUpdateStage(known).short, '40%');
  assert.equal(coreUpdateProgressView(known).determinate, true);
  assert.equal(coreUpdateProgressView(known).percent, 40);

  const UpdateDialog = loadComponent('settings/UpdateDialog');
  const host = document.body.appendChild(document.createElement('div'));
  const dialogState = Vue.reactive({
    mode: 'status',
    status: {
      updates: [{component: 'core', available: true, latest_version: '9.9.9', asset: {auto_update: {size: 100}}}],
    },
    shownStatus: null,
    errorMessage: '',
    operationMessage: '',
    operationError: '',
    busyLabel: '',
    busy: false,
    renderSeq: 0,
  });
  const app = Vue.createApp(UpdateDialog, {
    state: dialogState,
    appInfo: {version: '1.0.0'},
    components: {},
    onRefresh: () => {},
    onRetry: () => {},
    onOpenReleases: () => {},
    onDownloadCore: () => {},
    onOpenCore: () => {},
    onInstallComponent: () => {},
  });
  app.mount(host);

  updateState.coreUpdateRuntime = connecting;
  await Vue.nextTick();
  let bar = host.querySelector('[data-core-update-progress] [role="progressbar"]');
  assert.equal(bar.getAttribute('aria-valuenow'), null);
  assert.match(host.querySelector('[data-core-update-progress]').textContent, /正在连接下载服务器/);

  updateState.coreUpdateRuntime = unknown;
  await Vue.nextTick();
  bar = host.querySelector('[data-core-update-progress] [role="progressbar"]');
  assert.equal(bar.getAttribute('aria-valuenow'), null);
  assert.match(host.querySelector('[data-core-update-progress]').textContent, /已下载/);

  updateState.coreUpdateRuntime = known;
  await Vue.nextTick();
  bar = host.querySelector('[data-core-update-progress] [role="progressbar"]');
  assert.equal(bar.getAttribute('aria-valuenow'), '40');

  for (const stage of ['verify', 'extract']) {
    updateState.coreUpdateRuntime = {...connecting, stage};
    await Vue.nextTick();
    bar = host.querySelector('[data-core-update-progress] [role="progressbar"]');
    assert.equal(bar.getAttribute('aria-valuenow'), null);
    assert.match(host.querySelector('[data-core-update-progress]').textContent, stage === 'verify' ? /校验/ : /准备/);
  }
  app.unmount();
})().catch(e => {console.error(e); process.exitCode = 1;});
""")


def test_dialog_and_topbar_follow_the_same_runtime_and_restart_is_explicit():
    run_selection(r"""
(async () => {
  globalThis.HubUI = {isConnected: () => false};
  const topbarHost = document.body.appendChild(document.createElement('div'));
  const topbarApp = Vue.createApp(loadComponent('workspace/TopBar'));
  topbarApp.mount(topbarHost);
  const topbar = topbarHost.querySelector('#updateActionBtn');
  const settingsBtn = topbarHost.querySelector('#settingsBtn');

  const UpdateDialog = loadComponent('settings/UpdateDialog');
  const host = document.querySelector('#modalRoot').appendChild(document.createElement('div'));
  const dialogState = Vue.reactive({
    mode: 'status',
    status: {
      updates: [{component: 'core', available: true, latest_version: '9.9.9', asset: {auto_update: {size: 100}}}],
    },
    shownStatus: null,
    errorMessage: '',
    operationMessage: '',
    operationError: '',
    busyLabel: '',
    busy: false,
    renderSeq: 0,
  });
  updateState.updateStatus = dialogState.status;
  let installs = 0, finishInstall;
  globalThis.Api = {installCoreUpdate: () => {installs++; return new Promise(resolve => {finishInstall = resolve;});}};

  const app = Vue.createApp(UpdateDialog, {
    state: dialogState,
    appInfo: {version: '1.0.0'},
    components: {},
    onRefresh: () => {},
    onRetry: () => {},
    onOpenReleases: () => {},
    onDownloadCore: () => {},
    onOpenCore: () => {},
    onInstallComponent: () => {},
  });
  app.mount(host);
  await Vue.nextTick();

  assert.equal(topbar.classList.contains('hidden'), false);
  assert.equal(topbar.getAttribute('aria-label'), '下载 v9.9.9 更新');
  assert.equal(settingsBtn.classList.contains('has-update'), false);
  assert.equal(settingsBtn.title, '设置');

  updateState.updateStatus = {
    updates: [
      ...dialogState.status.updates,
      {component: 'print', available: true, latest_version: '2.0.0'},
    ],
  };
  await Vue.nextTick();
  assert.equal(settingsBtn.classList.contains('has-update'), true);
  assert.equal(settingsBtn.title, '设置 · 1 项组件更新');

  const row = () => host.querySelector('[data-core-update]');
  const badge = () => row().querySelector('[data-core-update-state]');
  const actionBtn = () => row().querySelector('.update-component-action button');
  const progress = () => row().querySelector('[data-core-update-progress]');

  for (const [stage, done, pct, expected] of [
    ['download', 0, 0, '连接'], ['download', 40, 0.4, '40%'],
    ['verify', 100, 1, '校验'], ['extract', 100, 1, '准备'],
  ]) {
    updateState.coreUpdateRuntime = {state: 'downloading', stage, downloaded_bytes: done,
      total_bytes: 100, progress: pct, speed_bps: 20, download_mode: 'segmented',
      version: '9.9.9', install_supported: true};
    await Vue.nextTick();
    assert.match(badge().textContent, new RegExp(expected));
    assert.equal(topbar.querySelector('[data-update-percent]').textContent, expected);
    assert.equal(topbar.classList.contains('downloading'), true);
    assert.equal(actionBtn().disabled, true);
    assert.ok(progress().querySelector('[role="progressbar"]'));
    if (stage !== 'download') assert.doesNotMatch(topbar.getAttribute('aria-label'), /秒|加速下载/);
  }
  updateState.coreUpdateRuntime = {...updateState.coreUpdateRuntime, state: 'ready', stage: 'ready'};
  await Vue.nextTick();
  assert.equal(topbar.classList.contains('ready'), true);
  assert.equal(topbar.getAttribute('aria-label'), '重启并更新到 v9.9.9');
  assert.match(actionBtn().textContent, /重启更新/);
  assert.equal(actionBtn().disabled, false);
  assert.equal(progress().textContent.trim(), '');
  assert.equal(installs, 0);

  actionBtn().click();
  await Vue.nextTick();
  assert.equal(installs, 1);
  assert.equal(actionBtn().disabled, true);
  assert.equal(topbar.classList.contains('installing'), true);
  assert.match(progress().textContent, /正在退出并更新/);

  finishInstall({...updateState.coreUpdateRuntime});
  await Promise.resolve();
  await Vue.nextTick();

  updateState.coreUpdateRuntime = {state: 'failed', error: '<下载中断>'};
  await Vue.nextTick();
  assert.equal(topbar.classList.contains('failed'), true);
  assert.equal(topbar.getAttribute('aria-label'), '下载失败，点击重试');
  assert.match(actionBtn().textContent, /重试下载/);
  const warn = progress().querySelector('.hint.warn');
  assert.equal(warn.textContent.trim(), '<下载中断>');
  assert.equal(warn.querySelectorAll('*').length, 0);
  topbarApp.unmount();
  app.unmount();
})().catch(e => {console.error(e); process.exitCode = 1;});
""")


def test_update_polling_waits_for_each_response_and_stops_when_ready():
    run_selection(r"""
(async () => {
  const timers = [], responses = [], notices = [];
  globalThis.setTimeout = callback => {timers.push(callback); return timers.length;};
  globalThis.Api = {coreUpdateStatus: () => new Promise(resolve => responses.push(resolve))};
  toast = message => notices.push(message);
  startCoreUpdatePolling();
  startCoreUpdatePolling();
  assert.equal(timers.length, 1);
  const first = timers[0]();
  startCoreUpdatePolling();
  assert.equal(responses.length, 1);
  assert.equal(timers.length, 1);
  responses[0]({state: 'downloading', progress: 0.4});
  await first;
  assert.equal(timers.length, 2);
  const second = timers[1]();
  responses[1]({state: 'ready'});
  await second;
  assert.equal(timers.length, 2);
  assert.equal(coreUpdatePollTimer, null);
  assert.equal(notices.length, 1);
  assert.equal(updateState.coreUpdateRuntime.state, 'ready');
})().catch(e => {console.error(e); process.exitCode = 1;});
""")
