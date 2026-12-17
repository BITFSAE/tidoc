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
  for (const script of document.scripts) {
    assert.notEqual(script.type, 'module');
    window.eval(script.src ? fs.readFileSync(fileURLToPath(script.src), 'utf8') : script.text);
  }
  await until(() => ready && cards().length === 8, 'startup');
  assert.equal(typeof window.handleSecondaryLaunch, 'function');
  assert.equal(window.State, undefined);
  const batch = [...document.querySelectorAll('.folder-open')].find(b => b.textContent.includes('9 月第一批'));
  batch.click();
  await until(() => cards().length === 4, 'batch filter');
  cards()[0].click();
  await until(() => cards()[0].getAttribute('aria-selected') === 'true', 'selection');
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
