import { test, describe } from 'node:test';
import assert from 'node:assert';
import { canAccessRbacLog, hasAnyPermission, hasPermission, isSystemAdmin } from '../permissions.ts';

describe('permissions helper unit tests', () => {
    test('user named "admin" without permissions returns false', () => {
        const user = {
            id: 1,
            username: 'admin',
            permissions: [],
        };

        // No bypass: user named admin must not have access without explicit permission
        assert.strictEqual(isSystemAdmin(user), false);
        assert.strictEqual(hasPermission(user, 'SYSTEM', 'update'), false);
        assert.strictEqual(hasPermission(user, 'SYSTEM', 'view'), false);
        assert.strictEqual(hasPermission(user, 'SALES', 'view'), false);
        assert.strictEqual(hasPermission(user, 'PRODUCT', 'view_cost_price'), false);
    });

    test('user with another name with SYSTEM:update returns true for isSystemAdmin', () => {
        const user = {
            id: 42,
            username: 'alice_manager',
            permissions: [
                {
                    module_code: 'SYSTEM',
                    can_view: true,
                    can_create: false,
                    can_update: true,
                    can_delete: false,
                },
                {
                    module_code: 'SALES',
                    can_view: 1,
                    can_create: 1,
                    can_update: 0,
                    can_delete: 0,
                },
            ],
        };

        // alice has SYSTEM:update, so isSystemAdmin returns true
        assert.strictEqual(isSystemAdmin(user), true);
        assert.strictEqual(hasPermission(user, 'SYSTEM', 'update'), true);
        assert.strictEqual(hasPermission(user, 'SYSTEM', 'view'), true);
        assert.strictEqual(hasPermission(user, 'SYSTEM', 'delete'), false);

        // Also handles numeric flags (1 / 0)
        assert.strictEqual(hasPermission(user, 'SALES', 'view'), true);
        assert.strictEqual(hasPermission(user, 'SALES', 'create'), true);
        assert.strictEqual(hasPermission(user, 'SALES', 'update'), false);
    });

    test('missing or undefined permissions returns false', () => {
        assert.strictEqual(isSystemAdmin(null), false);
        assert.strictEqual(isSystemAdmin(undefined), false);
        assert.strictEqual(isSystemAdmin({ id: 99, username: 'admin' }), false);
        assert.strictEqual(isSystemAdmin({ id: 100, username: 'bob', permissions: null as any }), false);
        assert.strictEqual(hasPermission(null, 'SALES', 'view'), false);
        assert.strictEqual(hasPermission(undefined, 'SALES', 'view'), false);
        assert.strictEqual(hasPermission({ id: 1 }, 'SALES', 'view'), false);
        assert.strictEqual(hasPermission({ id: 1, permissions: undefined }, 'SALES', 'view'), false);
    });

    test('view_cost_price permission check works correctly', () => {
        const userWithCost = {
            id: 10,
            username: 'inventory_staff',
            permissions: [
                {
                    module_code: 'PRODUCT',
                    can_view: true,
                    view_cost_price: true,
                },
            ],
        };
        const userWithoutCost = {
            id: 11,
            username: 'sales_rep',
            permissions: [
                {
                    module_code: 'PRODUCT',
                    can_view: true,
                    view_cost_price: false,
                },
            ],
        };

        assert.strictEqual(hasPermission(userWithCost, 'PRODUCT', 'view_cost_price'), true);
        assert.strictEqual(hasPermission(userWithCost, 'PRODUCT', 'viewCost'), true);
        assert.strictEqual(hasPermission(userWithoutCost, 'PRODUCT', 'view_cost_price'), false);
        assert.strictEqual(hasPermission(userWithoutCost, 'PRODUCT', 'viewCost'), false);
    });

    test('hasAnyPermission evaluates OR requirements', () => {
        const purchasingUser = {
            id: 20,
            username: 'purchasing',
            permissions: [{ module_code: 'PURCHASE', can_view: true }],
        };
        assert.strictEqual(
            hasAnyPermission(purchasingUser, [['INVENTORY', 'view'], ['PURCHASE', 'view']]),
            true,
        );
        assert.strictEqual(
            hasAnyPermission(purchasingUser, [['INVENTORY', 'view'], ['SALES', 'view']]),
            false,
        );
        assert.strictEqual(hasAnyPermission(null, [['SYSTEM', 'view']]), false);
    });

    test('canAccessRbacLog matches SYSTEM:view without requiring USERS:view', () => {
        const systemOnlyUser = {
            id: 21,
            username: 'sys_auditor',
            permissions: [{ module_code: 'SYSTEM', can_view: true }],
        };
        const usersOnlyUser = {
            id: 22,
            username: 'user_mgr',
            permissions: [{ module_code: 'USERS', can_view: true }],
        };
        assert.strictEqual(canAccessRbacLog(systemOnlyUser), true);
        assert.strictEqual(canAccessRbacLog(usersOnlyUser), false);
        assert.strictEqual(canAccessRbacLog(null), false);
    });
});
