import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { diffGroupPermissions } from '../groupPermissionDiff.ts';

describe('diffGroupPermissions', () => {
    test('returns no changes when permissions match (including boolean/numeric equivalence)', () => {
        const prev = [
            { module_code: 'SALES', can_view: 1, can_create: false, can_update: 0, can_delete: false, view_cost_price: 0 },
            { module_code: 'PRODUCT', can_view: true, view_cost_price: true },
        ];
        const next = [
            { module_code: 'SALES', module_name: 'Bán hàng', can_view: true, can_create: false, can_update: false, can_delete: false, view_cost_price: false },
            { module_code: 'PRODUCT', module_name: 'Sản phẩm', can_view: true, can_create: false, can_update: false, can_delete: false, view_cost_price: true },
        ];

        const result = diffGroupPermissions(prev, next);
        assert.equal(result.hasChanges, false);
        assert.equal(result.totalChanges, 0);
        assert.deepEqual(result.added, []);
        assert.deepEqual(result.removed, []);
        assert.deepEqual(result.byModule, []);
    });

    test('computes added and removed actions grouped by module x action', () => {
        const prev = [
            { module_code: 'SALES', can_view: true, can_create: true, can_delete: false },
            { module_code: 'INVENTORY', can_view: true, view_cost_price: true },
        ];
        const next = [
            { module_code: 'SALES', module_name: 'Bán hàng', can_view: true, can_create: false, can_update: true, can_delete: false, view_cost_price: false },
            { module_code: 'INVENTORY', module_name: 'Kho', can_view: true, can_create: false, can_update: false, can_delete: false, view_cost_price: false },
            { module_code: 'FINANCE', module_name: 'Tài chính', can_view: true, can_create: false, can_update: false, can_delete: false, view_cost_price: false },
        ];

        const result = diffGroupPermissions(prev, next, {
            SALES: 'Quản lý bán hàng',
        });

        assert.equal(result.hasChanges, true);
        assert.equal(result.totalChanges, 4);
        assert.equal(result.added.length, 2);
        assert.equal(result.removed.length, 2);

        assert.deepEqual(result.byModule, [
            {
                module_code: 'SALES',
                module_name: 'Quản lý bán hàng',
                added: [{ action: 'can_update', label: 'Sửa (Update)' }],
                removed: [{ action: 'can_create', label: 'Tạo (Create)' }],
            },
            {
                module_code: 'INVENTORY',
                module_name: 'Kho',
                added: [],
                removed: [{ action: 'view_cost_price', label: 'Xem Giá Vốn' }],
            },
            {
                module_code: 'FINANCE',
                module_name: 'Tài chính',
                added: [{ action: 'can_view', label: 'Xem (View)' }],
                removed: [],
            },
        ]);
    });

    test('treats new group (empty/undefined previous) as additions only and ignores all-false modules', () => {
        const next = [
            { module_code: 'CRM', module_name: 'CRM', can_view: true, can_create: false },
            { module_code: 'HR', module_name: 'Nhân sự', can_view: false, can_create: false },
        ];

        const result = diffGroupPermissions(undefined, next);
        assert.equal(result.hasChanges, true);
        assert.equal(result.totalChanges, 1);
        assert.deepEqual(result.removed, []);
        assert.deepEqual(result.byModule, [
            {
                module_code: 'CRM',
                module_name: 'CRM',
                added: [{ action: 'can_view', label: 'Xem (View)' }],
                removed: [],
            },
        ]);
    });

    test('detects removed permissions when a module is omitted from nextPermissions', () => {
        const prev = [
            { module_code: 'LEGACY', can_view: true, can_delete: true },
        ];
        const result = diffGroupPermissions(prev, []);
        assert.equal(result.hasChanges, true);
        assert.equal(result.removed.length, 2);
        assert.deepEqual(result.byModule[0].removed.map((r) => r.action), ['can_view', 'can_delete']);
    });
});
