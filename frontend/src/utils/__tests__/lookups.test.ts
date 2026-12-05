import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchLookup } from '../lookups.ts';

test('sales lookup keeps reference fields and labels orders with the customer name', async () => {
    const orders = [
        { id: 7, code: 'SO-DEMO-01', customerName: 'Khách hàng Demo 01', status: 'CONFIRMED' },
        { id: 8, code: 'BG-DEMO-01', customerName: null, status: 'QUOTATION' },
    ];

    const result = await fetchLookup(async (path, config) => {
        assert.equal(path, '/lookups/sales-orders');
        assert.deepEqual(config.params, { q: 'SO-DEMO', limit: 50 });
        return { data: orders };
    }, 'sales-orders', '  SO-DEMO  ', 80);

    assert.deepEqual(result, [
        { ...orders[0], label: 'SO-DEMO-01 — Khách hàng Demo 01' },
        { ...orders[1], label: 'BG-DEMO-01' },
    ]);
});

test('groups and processes preserve IDs and names and send valid lookup limits', async () => {
    const group = { id: 2, name: 'Nhóm Demo 02' };
    const process = { id: 3, code: 'DEMO', name: 'Công đoạn Demo 03' };

    assert.deepEqual(await fetchLookup(async (path, config) => {
        assert.equal(path, '/lookups/user-groups');
        assert.deepEqual(config.params, { q: undefined, limit: 50 });
        return { data: [group] };
    }, 'user-groups', '   '), [group]);

    assert.deepEqual(await fetchLookup(async (path, config) => {
        assert.equal(path, '/lookups/processes');
        assert.deepEqual(config.params, { q: 'Demo', limit: 10 });
        return { data: [process] };
    }, 'processes', 'Demo', 10), [process]);
});

test('purchase lookup labels orders and preserves status', async () => {
    const orders = [
        { id: 7, code: 'PO-DEMO-01', supplierName: 'NCC Demo 01', status: 'DRAFT' },
        { id: 8, code: 'PO-DEMO-02', supplierName: null, status: 'CONFIRMED' },
    ];
    const result = await fetchLookup(async (path, config) => {
        assert.equal(path, '/lookups/purchase-orders');
        assert.deepEqual(config.params, { q: 'PO-DEMO', limit: 50 });
        return { data: orders };
    }, 'purchase-orders', '  PO-DEMO  ', 90);
    assert.deepEqual(result, [
        { ...orders[0], label: 'PO-DEMO-01 — NCC Demo 01' },
        { ...orders[1], label: 'PO-DEMO-02' },
    ]);
});

test('PFO lookup searches by code and preserves reference fields', async () => {
    const pfo = { id: 4, code: 'PFO-DEMO-01', status: 'DRAFT' };
    const result = await fetchLookup(async (path, config) => {
        assert.equal(path, '/lookups/pfos');
        assert.deepEqual(config.params, { q: 'PFO-DEMO', limit: 10 });
        return { data: [pfo] };
    }, 'pfos', ' PFO-DEMO ', 10);
    assert.deepEqual(result, [pfo]);
});

test('invalid response shapes leave the lookup empty', async () => {
    assert.deepEqual(await fetchLookup(async () => ({ data: null }), 'processes'), []);
});
