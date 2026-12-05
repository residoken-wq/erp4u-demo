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

test('invalid response shapes leave the lookup empty', async () => {
    assert.deepEqual(await fetchLookup(async () => ({ data: null }), 'processes'), []);
});
