import { it } from 'node:test';
import assert from 'node:assert/strict';
import dayjs from 'dayjs';
import { filterOrders, countGroups, searchOrders, statusOptions } from '../salesOrderFilters.ts';

const orders = ['QUOTATION', 'SO_PENDING', 'DEPOSITED', 'SAMPLE_APPROVED', 'IN_PRODUCTION',
    'PLANNED', 'MANUFACTURING_COMPLETED', 'PARTIAL_DELIVERY', 'DELIVERED', 'COMPLETED', 'CANCELLED']
    .map((status, i) => ({ status, order_source: i % 2 ? 'WEBSITE' : 'POS' }));

it('counts each group and keeps cancelled orders in All', () => {
    assert.deepEqual(countGroups(orders).map(g => g.count), [11, 1, 6, 2, 1]);
    assert.deepEqual(filterOrders(orders, 'PROCESSING', [], 'ALL'), orders.slice(1, 7));
    assert.deepEqual(statusOptions('PROCESSING').map(d => d.value),
        ['SO_PENDING', 'DEPOSITED', 'SAMPLE_APPROVED', 'IN_PRODUCTION', 'MANUFACTURING_COMPLETED']);
    assert.deepEqual(filterOrders(orders, 'ALL', ['CANCELLED'], 'ALL'), [orders[10]]);
});

it('combines selected details and preserves the production and delivery pairs', () => {
    assert.deepEqual(filterOrders(orders, 'PROCESSING', ['SO_PENDING', 'IN_PRODUCTION'], 'ALL'),
        [orders[1], orders[4], orders[5]]);
    assert.deepEqual(filterOrders(orders, 'DELIVERED', ['DELIVERED'], 'ALL'), orders.slice(7, 9));
    assert.deepEqual(filterOrders(orders, 'COMPLETED', ['SO_PENDING'], 'ALL'), []);
});

it('intersects group and details with the exact website source', () => {
    assert.deepEqual(filterOrders([...orders, { status: 'PLANNED', order_source: 'website' }],
        'PROCESSING', ['IN_PRODUCTION'], 'WEBSITE'), [orders[5]]);
    assert.equal(filterOrders(orders, 'ALL', [], 'WEBSITE').length, 5);
});

it('counts search matches across both inclusive date boundaries before source and detail filters', () => {
    const matches = searchOrders([
        { ...orders[0], order_code: 'DEMO', order_date: '2026-01-01' },
        { ...orders[1], customer_name: 'Demo 01', order_date: '2026-01-02' },
        { ...orders[7], customer: { name: 'Demo 02' }, order_date: '2026-01-03T22:00' },
        { ...orders[8], order_code: 'Demo', order_date: '2026-01-04' },
        { ...orders[9], order_code: 'SO', order_date: '2026-01-02' },
    ], 'demo', [dayjs('2026-01-01'), dayjs('2026-01-03')]);
    assert.deepEqual(countGroups(matches).map(g => g.count), [3, 1, 1, 1, 0]);
});
