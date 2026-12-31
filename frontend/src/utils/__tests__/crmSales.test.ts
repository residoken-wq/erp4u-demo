import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCrmSalesResponse } from '../crmSales.ts';
import { leadConversion } from '../salesKpiDefinitions.ts';

const __filename = fileURLToPath(import.meta.url);
const frontendRoot = resolve(dirname(__filename), '../../..');

test('parseCrmSalesResponse maps quotes, active orders, and customerIdsWithSales', () => {
    const data = {
        quotes: [
            { id: 1, order_code: 'BG-01', status: 'QUOTATION', customer_id: 11, customer: { id: 11, name: 'Khach Demo 01' } },
            { id: 2, order_code: 'BG-02', status: 'SO_CONFIRMED', customer_id: 12, customer: { id: 12, name: 'Khach Demo 02' } },
            { id: 3, order_code: 'BG-03', status: 'CANCELLED', customer_id: 13, customer: { id: 13, name: 'Khach Demo 03' } },
        ],
        orders: [
            { status: 'SO_CONFIRMED', order_date: '2026-02-01', customer_id: 12, customer: { id: 12 } },
            { status: 'DEPOSITED', order_date: '2026-02-02', customer_id: 14, customer: { id: 14 } },
            { status: 'CANCELLED', order_date: '2026-02-03', customer_id: 15, customer: { id: 15 } },
            { status: 'COMPLETED', order_date: '2026-02-04', customer_id: 16 },
        ],
    };

    const parsed = parseCrmSalesResponse(data);
    assert.equal(parsed.salesLoaded, true);
    assert.deepEqual(parsed.quotes.map(q => q.id), [1, 2, 3]);
    assert.deepEqual(parsed.orders.map(o => o.status), ['SO_CONFIRMED', 'DEPOSITED', 'COMPLETED']);
    assert.deepEqual([...parsed.customerIdsWithSales].sort((a, b) => a - b), [11, 12, 13, 14, 15, 16]);

    const leads = [
        { id: 11, type: 'LEAD' },
        { id: 12, type: 'LEAD' },
        { id: 14, type: 'LEAD' },
        { id: 15, type: 'LEAD' },
        { id: 16, type: 'LEAD' },
    ];
    assert.equal(leadConversion(leads, parsed.orders), '60.0%');
});

test('parseCrmSalesResponse falls back safely when sales response is null or malformed', () => {
    for (const invalid of [null, undefined, [], {}, { quotes: [] }, { quotes: [], orders: 'invalid' }]) {
        const parsed = parseCrmSalesResponse(invalid);
        assert.equal(parsed.salesLoaded, false);
        assert.deepEqual(parsed.quotes, []);
        assert.deepEqual(parsed.orders, []);
        assert.equal(parsed.customerIdsWithSales.size, 0);
    }
});

test('CrmPage requests /sales?view=crm instead of /sales?lite=1', () => {
    const src = readFileSync(resolve(frontendRoot, 'src/pages/CrmPage.tsx'), 'utf8');
    assert.ok(src.includes("api.get('/sales?view=crm')"));
    assert.ok(!src.includes("api.get('/sales?lite=1')"));
});
