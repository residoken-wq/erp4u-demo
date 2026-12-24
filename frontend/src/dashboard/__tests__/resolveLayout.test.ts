import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveVisibleItems, columnSpan } from '../resolveLayout.ts';
import { WIDGET_META_BY_KEY, WIDGET_META } from '../widgetMeta.ts';
import { FALLBACK_DASHBOARD_LAYOUT } from '../defaultLayout.ts';

const perms = (...codes: string[]) => (m: string) => codes.includes(m);
const keys = (items: { widget: string }[]) => items.map((i) => i.widget);

describe('resolveVisibleItems (dashboard widgets lọc theo quyền)', () => {
    it('người dùng chỉ có quyền SALES: không thấy widget INVENTORY/FINANCE/PURCHASE', () => {
        const k = keys(resolveVisibleItems(FALLBACK_DASHBOARD_LAYOUT, WIDGET_META_BY_KEY, perms('SALES')));
        assert.ok(k.includes('kpi_orders_today') && k.includes('kpi_revenue_month'));
        assert.ok(!k.includes('kpi_low_stock') && !k.includes('kpi_pending_receipts'));
        assert.ok(k.includes('my_tasks') && k.includes('header'));
    });

    it('không có quyền nào: chỉ còn widget không đòi quyền', () => {
        const k = keys(resolveVisibleItems(FALLBACK_DASHBOARD_LAYOUT, WIDGET_META_BY_KEY, perms()));
        assert.deepEqual(k, ['header', 'alerts_summary', 'my_tasks', 'leads_care', 'quick_actions', 'recent_activity']);
    });

    it('bố cục mặc định + đủ quyền tái tạo đúng thứ tự giao diện cũ', () => {
        const k = keys(resolveVisibleItems(FALLBACK_DASHBOARD_LAYOUT, WIDGET_META_BY_KEY, perms('SALES', 'INVENTORY')));
        assert.deepEqual(k, [
            'header', 'alerts_summary', 'kpi_orders_today', 'kpi_revenue_month', 'kpi_low_stock',
            'kpi_pending_receipts', 'my_tasks', 'leads_care', 'quick_actions', 'recent_activity',
        ]);
    });

    it('widget mới đòi FINANCE / PURCHASE; widget lạ bị bỏ', () => {
        const layout = {
            version: 1 as const,
            items: [
                { i: 'a', widget: 'kpi_receivables', x: 0, y: 0, w: 3, h: 2 },
                { i: 'b', widget: 'kpi_pending_po', x: 3, y: 0, w: 3, h: 2 },
                { i: 'c', widget: 'khong_ton_tai', x: 6, y: 0, w: 3, h: 2 },
            ],
        };
        assert.deepEqual(keys(resolveVisibleItems(layout, WIDGET_META_BY_KEY, perms('FINANCE'))), ['kpi_receivables']);
        assert.deepEqual(keys(resolveVisibleItems(layout, WIDGET_META_BY_KEY, perms('FINANCE', 'PURCHASE'))), ['kpi_receivables', 'kpi_pending_po']);
    });

    it('widget thuộc gói chưa bật bị ẩn; layout null → rỗng; sắp theo (y, x)', () => {
        const reg = { ...WIDGET_META_BY_KEY, x1: { key: 'x1', title: 'X', permissions: [], package: 'STUDIO', size: { minW: 1, minH: 1, w: 1, h: 1 } } };
        const layout = { version: 1 as const, items: [
            { i: 'b', widget: 'my_tasks', x: 6, y: 0, w: 6, h: 2 },
            { i: 'a', widget: 'header', x: 0, y: 0, w: 6, h: 2 },
            { i: 'c', widget: 'x1', x: 0, y: 3, w: 6, h: 2 },
        ] };
        assert.deepEqual(keys(resolveVisibleItems(layout, reg, perms(), () => false)), ['header', 'my_tasks']);
        assert.deepEqual(keys(resolveVisibleItems(layout, reg, perms(), () => true)), ['header', 'my_tasks', 'x1']);
        assert.deepEqual(resolveVisibleItems(null, reg, perms()), []);
    });

    it('registry có ≥ 4 widget mới và mọi khoá là duy nhất', () => {
        const ks = WIDGET_META.map((m) => m.key);
        assert.equal(new Set(ks).size, ks.length);
        assert.ok(['kpi_receivables', 'kpi_payables', 'kpi_packing_orders', 'kpi_pending_po'].every((k) => ks.includes(k)));
    });
});

describe('columnSpan', () => {
    it('co giãn theo breakpoint', () => {
        assert.equal(columnSpan(3, { md: true, sm: true }), 3);
        assert.equal(columnSpan(3, { md: false, sm: true }), 6);
        assert.equal(columnSpan(8, { md: false, sm: true }), 12);
        assert.equal(columnSpan(3, { md: false, sm: false }), 12);
        assert.equal(columnSpan(99, { md: true, sm: true }), 12);
    });
});
