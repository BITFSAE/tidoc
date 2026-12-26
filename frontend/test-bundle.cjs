// Run the compiled bundle without test-only exports or a TS transform.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL, fileURLToPath } = require('node:url');
const { JSDOM } = require('jsdom');

const index = path.resolve(__dirname, '../tidoc/web/index.html');
const dom = new JSDOM(fs.readFileSync(index, 'utf8'), {
  url: pathToFileURL(index).href, pretendToBeVisual: true, runScripts: 'outside-only',
});
const { window } = dom;
const { document } = window;
// jsdom treats file URLs as opaque origins and disables their Storage API.
const storage = new Map([['tidoc.usageGuide.seen.v2', '1']]);
Object.defineProperty(window, 'localStorage', { value: {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key),
} });
window.matchMedia = () => ({ matches: false, addEventListener() {} });
window.HTMLElement.prototype.scrollIntoView = () => {};
const errors = [];
window.addEventListener('error', event => errors.push(event.message));
const one = selector => document.querySelector(selector);
const cards = () => document.querySelectorAll('.entry-card');
let ready = false;
window.pywebview = { api: new Proxy({}, {
  get: (_, name) => async (...args) => {
    const response = await fetch('http://127.0.0.1:' + process.argv[2] + '/rpc/' + name, {
      method: 'POST', body: JSON.stringify(args),
    });
    const result = await response.json();
    if (name === 'mark_frontend_ready') ready = true;
    return result;
  },
}) };

async function until(condition, description) {
  const start = Date.now();
  while (!condition()) {
    if (errors.length || Date.now() - start > 6000) {
      throw Error(description + ': ' + errors.join(', ') + ' ' + one('#toastRoot').textContent);
    }
    await new Promise(resolve => window.requestAnimationFrame(resolve));
  }
}

async function run() {
  storage.set('tidoc.palette', 'amber:iris');
  for (const script of document.scripts) {
    if (script.src) assert.equal(document.documentElement.dataset.palette, 'amber');
    assert.notEqual(script.type, 'module');
    window.eval(script.src ? fs.readFileSync(fileURLToPath(script.src), 'utf8') : script.text);
  }
  await until(() => ready && cards().length === 8, 'startup');
  assert.equal(document.title, 'Tidoc');
  assert.equal(document.documentElement.dataset.palette, 'grove');
  assert.equal(storage.get('tidoc.palette'), 'grove');
  assert.equal(typeof window.handleSecondaryLaunch, 'function');
  assert.equal(window.State, undefined);
  // Exercise the compiled template and actual bridge together. The empty-state
  // action must clear filters without also opening the new-entry dialog.
  const search = one('#filterKeyword');
  search.value = '不存在的虚构物资';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  search.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await until(() => !one('#emptyState').hidden && one('#emptyNew'), 'no matches');
  assert.equal(one('#emptyNew').textContent, '清空筛选');
  one('#emptyNew').click();
  await until(() => cards().length === 8 && !search.value, 'reset search');
  assert.equal(one('.modal-mask'), null);
  one('#advancedToggle').click();
  await until(() => !one('#advancedPanel').classList.contains('hidden'), 'advanced filters');
  const minimum = one('#filterAmountMin');
  minimum.value = '800.00';
  minimum.dispatchEvent(new window.Event('input', { bubbles: true }));
  await until(() => cards().length === 1, 'amount filter');
  assert.equal(one('#advancedToggle').getAttribute('aria-expanded'), 'true');
  one('#clearFilters').click();
  await until(() => cards().length === 8 && !minimum.value, 'reset amount');
  one('#advancedToggle').click();
  const group = one('.group-toggle');
  group.click();
  assert.equal(group.getAttribute('aria-expanded'), 'false');
  group.click();
  assert.equal(group.getAttribute('aria-expanded'), 'true');
  const batch = [...document.querySelectorAll('.folder-open')].find(b => b.textContent.includes('9 月第一批'));
  batch.click();
  await until(() => cards().length === 4, 'batch filter');
  cards()[0].click();
  await until(() => cards()[0].getAttribute('aria-selected') === 'true', 'selection');
  await until(() => one('#selCount').textContent === '已选 1', 'selection count');
  one('#selectAllBtn').click();
  await until(() => one('#selCount').textContent === '已选 4', 'select all in batch');
  one('#selectAllBtn').click();
  await until(() => one('#batchExportBtn').disabled, 'clear selection');
  one('.entry-detail-action').click();
  await until(() => one('.modal .modal-body input'), 'detail');
  one('.modal-close').click();
  await until(() => !one('.modal-mask'), 'close detail');
  one('#settingsBtn').click();
  await until(() => one('#setSchemeSummary') && one('[data-ai-provider]'), 'settings');
  one('.modal-close').click();
  await until(() => !one('.modal-mask'), 'close settings');
  assert.equal(cards().length, 4);
  assert.deepEqual(errors, []);
}
run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => window.close());
