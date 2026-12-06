const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

function harness() {
  const timers = [];
  const badges = [];
  const label = {
    childNodes: [{ nodeType: 3, textContent: 'Mondo Bag ' }, { nodeType: 8, textContent: 'v-if' }],
    querySelector: () => badges[0],
    appendChild(chip) { badges.push(chip); },
    closest: () => ({}),
    style: {},
  };
  const modal = {
    querySelector: selector => selector.includes('invoiceModalNumber')
      ? { textContent: 'Invoice #123' } : null,
    querySelectorAll: () => [label],
  };
  class XHR {
    listeners = new Map();
    open() {}
    addEventListener(name, callback) { this.listeners.set(name, callback); }
    removeEventListener(name, callback) {
      if (this.listeners.get(name) === callback) this.listeners.delete(name);
    }
  }
  const context = {
    console: { log() {} }, URL, location: new URL('https://example.rainadmin.com/'),
    XMLHttpRequest: XHR,
    MutationObserver: class { observe() {} },
    document: {
      querySelector: selector => selector === '#invoice_dialog' ? modal : null,
      createElement: () => {
        const chip = { style: {}, remove() { badges.splice(badges.indexOf(chip), 1); } };
        return chip;
      },
    },
    setTimeout: callback => timers.push(callback),
    window: { fetch: async () => ({ ok: true, clone: () => ({ json: async () => context.payload }) }) },
  };
  context.window.angular = context.angular = { element: row => ({ scope: () => row.scope }) };
  const source = readFileSync(require.resolve('../class-dates.js'), 'utf8');
  vm.runInNewContext(source.replace(/\}\)\(\);\s*$/, `
    globalThis.api = { captureInvoice, processVueInvoice, processModal, MODALS, fmt, invoiceRequest };
  })();`), context);
  return { context, api: context.api, label, badges, modal, timers };
}
const invoice = classes => ({ invoice_number: '123', sorted_items: { classes } });
const line = (date = '2026-12-07 10:00:00') => ({ title: 'Mondo Bag', start_date: date });

test('Vue invoice renders date and removes it when a recycled row changes title', () => {
  const h = harness();
  h.api.captureInvoice(invoice([line()]));
  h.api.processVueInvoice(h.modal);
  assert.equal(h.badges[0].textContent, `Date: ${h.api.fmt(line().start_date)}`);
  h.api.processVueInvoice(h.modal);
  assert.equal(h.badges.length, 1);
  h.label.childNodes[0].textContent = 'Another class';
  h.api.processVueInvoice(h.modal);
  assert.equal(h.badges.length, 0);
});

test('different sessions with identical titles are omitted; same dates are safe', () => {
  const h = harness();
  h.api.captureInvoice(invoice([line(), line('2026-12-08 10:00:00')]));
  h.api.processVueInvoice(h.modal);
  assert.equal(h.badges.length, 0);
  h.api.captureInvoice(invoice([line(), line()]));
  h.api.processVueInvoice(h.modal);
  assert.equal(h.badges.length, 1);
});

test('another invoice never inherits cached dates', () => {
  const h = harness();
  h.api.captureInvoice({ ...invoice([line()]), invoice_number: '456' });
  h.api.processVueInvoice(h.modal);
  assert.equal(h.badges.length, 0);
});

test('fetch captures matching same-origin responses and preserves the response', async () => {
  const h = harness();
  h.context.payload = invoice([line()]);
  const response = await h.context.window.fetch('/api/invoice/42');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(response.ok, true);
  h.api.processVueInvoice(h.modal);
  assert.equal(h.badges.length, 1);
  assert.equal(h.api.invoiceRequest('https://elsewhere.test/api/invoice/42'), false);
  assert.equal(h.api.invoiceRequest('/api/invoice/42/payments'), false);
});

test('XHR captures JSON and text responses and removes listener on reuse', () => {
  for (const responseType of ['json', '']) {
    const h = harness();
    const xhr = new h.context.XMLHttpRequest();
    xhr.open('GET', '/api/invoice/42');
    Object.assign(xhr, { status: 200, responseType, response: invoice([line()]),
      responseText: JSON.stringify(invoice([line()])) });
    xhr.listeners.get('load').call(xhr);
    h.api.processVueInvoice(h.modal);
    assert.equal(h.badges.length, 1);
    xhr.open('GET', '/api/other');
    assert.equal(xhr.listeners.size, 0);
  }
});

test('legacy Angular transaction rows still use their scope date', () => {
  const h = harness();
  const row = { scope: { line: line() }, querySelector: () => h.label };
  const table = { querySelectorAll: () => [row] };
  h.api.processModal({ querySelector: () => table }, h.api.MODALS.transaction);
  assert.equal(h.badges[0].textContent, `Date: ${h.api.fmt(line().start_date)}`);
});
