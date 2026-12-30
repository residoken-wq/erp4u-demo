import { it } from 'node:test';
import assert from 'node:assert/strict';
import dayjs from 'dayjs';
import { filterOrders, countGroup, countGroups, searchOrders, statusOptions } from '../salesOrderFilters.ts';

import { salesOrderStatusOptions } from '../salesOrderStatus.ts';
import { calculateSalesKpiMetrics } from '../salesKpi.ts';

const orders = ['QUOTATION', 'SO_PENDING', 'DEPOSITED', 'SAMPLE_APPROVED', 'IN_PRODUCTION',
    'PLANNED', 'MANUFACTURING_COMPLETED', 'PARTIAL_DELIVERY', 'DELIVERED', 'COMPLETED', 'CANCELLED']
    .map((status, i) => ({ status, order_source: i % 2 ? 'WEBSITE' : 'POS' }));

it('offers every detailed status with separate delivery options', () => {
    assert.deepEqual(statusOptions('ALL').map(d => d.value), salesOrderStatusOptions().map(d => d.value).filter(v => v !== 'LEAD'));
    assert.equal(statusOptions('PROCESSING').find(d => d.value === 'IN_PRODUCTION')?.label, 'Đang sản xuất');
    assert.deepEqual(statusOptions('DELIVERED'), [
        { value: 'DELIVERED', label: 'Đã giao' },
        { value: 'PARTIAL_DELIVERY', label: 'Giao một phần' },
    ]);
});

it('counts the same processing orders in the KPI and segment, including production stages', () => {
    for (const order of orders) {
        const expected = orders.slice(1, 7).includes(order) ? 1 : 0;
        assert.equal(countGroup([order], 'PROCESSING'), expected, order.status);
        assert.equal(calculateSalesKpiMetrics([order]).processingCount, expected, order.status);
    }
    const processing = countGroups(orders).find(g => g.value === 'PROCESSING')!.count;
    const metrics = calculateSalesKpiMetrics([orders[8]], processing);
    assert.equal(metrics.processingCount, 6);
    assert.equal(metrics.count, 1);
});

it('counts each group and keeps cancelled orders in All', () => {
    assert.deepEqual(countGroups(orders).map(g => g.count), [11, 1, 6, 2, 1]);
    assert.deepEqual(filterOrders(orders, 'PROCESSING', [], 'ALL'), orders.slice(1, 7));
    assert.deepEqual(statusOptions('PROCESSING').map(d => d.value),
        ['SO_PENDING', 'SO_CONFIRMED', 'SAMPLE_APPROVED', 'DEPOSITED', 'PLANNED', 'IN_PRODUCTION', 'MANUFACTURING_COMPLETED']);
    assert.deepEqual(filterOrders(orders, 'ALL', ['CANCELLED'], 'ALL'), [orders[10]]);
});

it('keeps confirmed orders in processing and filters them separately from pending orders', () => {
    const confirmed = { status: 'SO_CONFIRMED', order_source: 'WEBSITE' };
    const rows = [orders[1], confirmed];
    assert.equal(countGroup(rows, 'PROCESSING'), 2);
    assert.equal(calculateSalesKpiMetrics(rows).processingCount, 2);
    assert.deepEqual(filterOrders(rows, 'PROCESSING', ['SO_CONFIRMED'], 'ALL'), [confirmed]);
});

it('matches only selected statuses within the group', () => {
    assert.deepEqual(filterOrders(orders, 'PROCESSING', ['SO_PENDING', 'IN_PRODUCTION'], 'ALL'),
        [orders[1], orders[4]]);
    assert.deepEqual(filterOrders(orders, 'DELIVERED', ['DELIVERED'], 'ALL'), [orders[8]]);
    assert.deepEqual(filterOrders(orders, 'DELIVERED', ['PARTIAL_DELIVERY'], 'ALL'), [orders[7]]);
    assert.deepEqual(filterOrders(orders, 'COMPLETED', ['SO_PENDING'], 'ALL'), []);
});

it('intersects group and details with the exact website source', () => {
    assert.deepEqual(filterOrders([...orders, { status: 'PLANNED', order_source: 'website' }],
        'PROCESSING', ['PLANNED'], 'WEBSITE'), [orders[5]]);
    assert.equal(filterOrders(orders, 'ALL', [], 'WEBSITE').length, 5);
});

it('counts search matches across both inclusive date boundaries before source and detail filters', () => {
    const matches = searchOrders([
        { ...orders[0], order_code: 'DEMO', order_date: '2026-01-01' },
        { ...orders[1], customer_name: 'Demo 01', order_date: '2026-01-02' },
        { ...orders[7], customer: { name: 'Demo 02' }, order_date: '2026-01-03T22:00:00+07:00' },
        { ...orders[8], order_code: 'Demo', order_date: '2026-01-04' },
        { ...orders[9], order_code: 'SO', order_date: '2026-01-02' },
    ], 'demo', [dayjs('2026-01-01'), dayjs('2026-01-03')]);
    assert.deepEqual(countGroups(matches).map(g => g.count), [3, 1, 1, 1, 0]);
});
