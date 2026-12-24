import assert from 'node:assert/strict';
import { it } from 'node:test';
import BetaChannelSwitch from '@/settings/BetaChannelSwitch.vue';
import { openUpdateDialog } from '@/workspace/help';
import { updateState } from '@/workspace/state';
import { flush, mountComponent, resetBridge, resetDom, resetWorkspaceState } from './support/testUtils';

it('软件更新与设置同步，保存失败可重试，切换后检查失败不会恢复旧版本', async () => {
  resetDom();
  resetWorkspaceState();
  const bridge = resetBridge({
    app_info: () => ({ version: '1.0' }),
    update_channel: () => ({ channel: 'stable' }),
    cached_update_status: () => ({}),
    core_update_status: () => ({}),
    check_updates: () => ({ updates: [], current_core_version: '1.0' }),
    set_update_channel: () => { throw new Error('保存失败'); },
  });
  const settings = mountComponent(BetaChannelSwitch);
  const toggle = () => document.querySelector<HTMLInputElement>('#updateBetaChannel')!;
  const preference = () => document.querySelector<HTMLInputElement>('#setBetaChannel')!;
  try {
    await openUpdateDialog();
    await flush();
    assert.equal(toggle().checked, false);
    toggle().click();
    await flush();
    assert.equal(toggle().checked, false);
    assert.equal(bridge.callsFor('check_updates').length, 1);

    bridge.setHandlers({
      set_update_channel: channel => ({ channel }),
      check_updates: () => { throw new Error('离线'); },
    });
    toggle().click();
    await flush();
    assert.equal(preference().checked, true);
    assert.equal(toggle().checked, true);
    assert.equal(bridge.callsFor('check_updates').length, 2);
    assert.ok(document.querySelector('.update-summary.is-error'));
    assert.equal(document.querySelector('.update-components'), null);

    bridge.setHandlers({ check_updates: () => ({ updates: [] }) });
    toggle().click();
    await flush();
    assert.equal(preference().checked, false);
    assert.equal(bridge.callsFor('check_updates').length, 3);
    assert.deepEqual(bridge.callsFor('set_update_channel').map(call => call.args), [['beta'], ['beta'], ['stable']]);
    assert.equal(document.querySelector('.update-summary.is-error'), null);
  } finally {
    settings.unmount();
    updateState.betaChannel = null;
    resetDom();
    resetBridge();
  }
});
