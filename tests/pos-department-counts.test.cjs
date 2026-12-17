const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

test('counts cuts and quantities, updates, and survives cart replacement', async () => {
    function element() {
        return { children: [], append(...nodes) { this.children.push(...nodes); },
            setAttribute() {}, remove() { this.removed = true; },
            replaceChildren() { this.children = []; },
            querySelector() { return this.children[0]; } };
    }
    const lines = [
        { product_id: 'a', department_id: 'fabric', qty: 5, qty_per_unit: 'yards' },
        { product_id: 'a', department_id: 'fabric', qty: 1.5, qty_per_unit: 'yards' },
        { product_id: 'b', department_id: 'precut', qty: 2, qty_per_unit: 'items' }
    ];
    let strip, tick, cleared = false;
    const table = { before(node) { strip = node; node.nextSibling = this; }, querySelectorAll() { return []; } };
    let currentTable = table;
    const window = { angular: { element() { return { scope: () => ({ TillService: { till: { lines } } }) }; } } };
    const context = { window, document: { head: element(), createElement: element, querySelector: () => currentTable },
        fetch: async () => ({ ok: true, json: async () => ({ data: [
            { department_id: 'fabric', title: 'Fabric' }, { department_id: 'precut', title: 'Precuts' }
        ] }) }), console, setInterval(fn) { tick = fn; return 1; }, clearInterval() { cleared = true; }, setTimeout };
    await vm.runInNewContext(readFileSync(require.resolve('../pos-department-counts.user.js'), 'utf8'), context);
    const labels = () => strip.children[0].children.map((node) => node.textContent);
    assert.deepEqual(labels(), ['Fabric: 2 cuts', 'Precuts: 2 items']);
    lines[2].qty = 3;
    lines.splice(0, 1);
    tick();
    assert.deepEqual(labels(), ['Fabric: 1 cuts', 'Precuts: 3 items']);
    currentTable = null;
    tick();
    assert.equal(strip.removed, true);
    currentTable = { ...table };
    tick();
    assert.equal(strip.nextSibling, currentTable);
    lines.length = 0;
    tick();
    assert.equal(strip.hidden, true);
    window.likeSewDepartmentCounts.stop();
    assert.equal(cleared, true);
});
