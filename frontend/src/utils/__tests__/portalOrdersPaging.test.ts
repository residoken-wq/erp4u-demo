import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { mergePortalOrders } from '../portalOrder.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const portalPageSource = readFileSync(resolve(root, 'pages/PortalDashboardPage.tsx'), 'utf8');

test('mergePortalOrders appends next page and deduplicates by id while preserving order', () => {
    const page1 = [
        { id: 30, order_code: 'SO-30' },
        { id: 29, order_code: 'SO-29' },
    ];
    const page2 = [
        { id: 29, order_code: 'SO-29-DUP' },
        { id: 28, order_code: 'SO-28' },
        { id: 28, order_code: 'SO-28-DUP' },
        { id: 27, order_code: 'SO-27' },
    ];

    const merged = mergePortalOrders(page1, page2);

    assert.deepEqual(
        merged.map((o) => o.id),
        [30, 29, 28, 27],
    );
    assert.equal(merged[1].order_code, 'SO-29');
    assert.deepEqual(mergePortalOrders([], page2).map((o) => o.id), [29, 28, 27]);
    assert.deepEqual(mergePortalOrders(page1, []).map((o) => o.id), [30, 29]);
});

test('PortalDashboardPage supports Xem thêm đơn hàng with loading lock and error retry', () => {
    assert.match(portalPageSource, /orders_offset:\s*ordersOffsetRef\.current/);
    assert.match(portalPageSource, /mergePortalOrders\(/);
    assert.match(portalPageSource, /Xem thêm đơn hàng/);
    assert.match(portalPageSource, /disabled=\{ordersMoreLoading\}/);
    assert.match(portalPageSource, /ordersMoreError/);
});
