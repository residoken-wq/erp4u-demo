import assert from 'node:assert/strict';
import test from 'node:test';
import { WIDGET_META, WIDGET_META_BY_KEY } from '../widgetMeta.ts';
import { FALLBACK_DASHBOARD_LAYOUT } from '../defaultLayout.ts';
import {
    addWidgetToLayout, applyGridPositions, removeWidgetFromLayout, splitByRolePermissions, validateDashboardLayout,
} from '../layoutValidation.ts';

const keys = WIDGET_META.map((m) => m.key);
const one = (o: object = {}) => ({ version: 1, items: [{ i: 'a', widget: 'my_tasks', x: 0, y: 0, w: 6, h: 4, ...o }] });

test('validator FE chấp nhận bố cục mặc định', () => {
    assert.deepEqual(validateDashboardLayout(FALLBACK_DASHBOARD_LAYOUT, keys), []);
});

test('validator FE từ chối dữ liệu sai', () => {
    for (const bad of [null, { version: 2, items: [] }, { version: 1, items: {} }, one({ widget: 'evil' }), one({ x: 8, w: 5 }),
        one({ w: 0 }), one({ x: 0.5 }), one({ params: { period: '5y' } })]) {
        assert.ok(validateDashboardLayout(bad, keys).length > 0);
    }
    const dup = { version: 1, items: [one().items[0], one().items[0]] };
    assert.match(validateDashboardLayout(dup, keys).join(), /trùng/);
    const many = { version: 1, items: Array.from({ length: 25 }, (_, k) => ({ i: `w${k}`, widget: 'my_tasks', x: 0, y: k, w: 1, h: 1 })) };
    assert.match(validateDashboardLayout(many, keys).join(), /Tối đa 24/);
});

test('lọc widget theo quyền của vai trò', () => {
    const can = (m: string) => m === 'SALES';
    const { visible, hidden } = splitByRolePermissions(FALLBACK_DASHBOARD_LAYOUT, WIDGET_META_BY_KEY, can);
    assert.ok(visible.some((x) => x.widget === 'kpi_orders_today'));
    assert.ok(visible.some((x) => x.widget === 'my_tasks'));
    assert.deepEqual(hidden.map((h) => h.item.widget).sort(), ['kpi_low_stock', 'kpi_pending_receipts', 'recent_activity']);
    assert.deepEqual(hidden.find((h) => h.item.widget === 'kpi_low_stock')?.missing, ['INVENTORY']);
});

test('canView luôn false: layout mặc định không còn leads_care, recent_activity', () => {
    const { visible } = splitByRolePermissions(FALLBACK_DASHBOARD_LAYOUT, WIDGET_META_BY_KEY, () => false);
    const w = visible.map((x) => x.widget);
    assert.ok(!w.includes('leads_care') && !w.includes('recent_activity'));
});

test('thêm/xoá widget: id duy nhất, đặt dưới cùng, giới hạn 24', () => {
    let l = addWidgetToLayout({ version: 1, items: [] }, WIDGET_META_BY_KEY.kpi_payables);
    l = addWidgetToLayout(l, WIDGET_META_BY_KEY.kpi_payables);
    assert.deepEqual(l.items.map((x) => x.i), ['kpi_payables', 'kpi_payables_2']);
    assert.equal(l.items[1].y, 2);
    assert.deepEqual(validateDashboardLayout(l, keys), []);
    assert.equal(removeWidgetFromLayout(l, 'kpi_payables').items.length, 1);
    const full = { version: 1 as const, items: Array.from({ length: 24 }, (_, k) => ({ i: `w${k}`, widget: 'my_tasks', x: 0, y: k, w: 1, h: 1 })) };
    assert.equal(addWidgetToLayout(full, WIDGET_META_BY_KEY.my_tasks), full);
});

test('applyGridPositions cập nhật toạ độ, giữ params', () => {
    const l = { version: 1 as const, items: [{ i: 'a', widget: 'my_tasks', x: 0, y: 0, w: 6, h: 4, params: { period: '7d' as const } }] };
    const r = applyGridPositions(l, [{ i: 'a', x: 3, y: 2, w: 5, h: 3 }]);
    assert.deepEqual(r.items[0], { i: 'a', widget: 'my_tasks', x: 3, y: 2, w: 5, h: 3, params: { period: '7d' } });
});
