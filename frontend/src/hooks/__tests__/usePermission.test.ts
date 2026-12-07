import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { getPermissionFlags, checkPermission } from '../usePermission.ts';

describe('usePermission Pure Helpers Unit Tests', () => {
    // Mock localStorage
    const mockStorage: Record<string, string> = {};
    (globalThis as any).localStorage = {
        getItem: (k: string) => mockStorage[k] || null,
        setItem: (k: string, v: string) => { mockStorage[k] = v; },
        removeItem: (k: string) => { delete mockStorage[k]; },
        clear: () => { for (const k in mockStorage) delete mockStorage[k]; }
    };

    beforeEach(() => {
        (globalThis as any).localStorage.clear();
    });

    test('no user in localStorage returns all false flags', () => {
        const flags = getPermissionFlags('SALES');
        assert.deepStrictEqual(flags, {
            canView: false,
            canCreate: false,
            canUpdate: false,
            canDelete: false,
            canViewCost: false,
        });
        assert.strictEqual(checkPermission('SALES', 'view'), false);
        assert.strictEqual(checkPermission('SALES', 'create'), false);
    });

    test('admin user without permissions returns all false flags (no username bypass)', () => {
        localStorage.setItem('user', JSON.stringify({
            username: 'admin',
            permissions: [],
        }));

        const flags = getPermissionFlags('ANY_MODULE');
        assert.deepStrictEqual(flags, {
            canView: false,
            canCreate: false,
            canUpdate: false,
            canDelete: false,
            canViewCost: false,
        });
        assert.strictEqual(checkPermission('ANY_MODULE', 'view'), false);
        assert.strictEqual(checkPermission('ANY_MODULE', 'delete'), false);
        assert.strictEqual(checkPermission('ANY_MODULE', 'view_cost_price'), false);
    });

    test('regular user with specific permissions returns exact flags', () => {
        localStorage.setItem('user', JSON.stringify({
            username: 'sales_rep',
            permissions: [
                {
                    module_code: 'SALES',
                    can_view: true,
                    can_create: true,
                    can_update: false,
                    can_delete: false,
                    view_cost_price: false,
                },
                {
                    module_code: 'FINANCE',
                    can_view: true,
                    can_create: false,
                    can_update: false,
                    can_delete: false,
                    view_cost_price: true,
                }
            ],
        }));

        const sales = getPermissionFlags('SALES');
        assert.strictEqual(sales.canView, true);
        assert.strictEqual(sales.canCreate, true);
        assert.strictEqual(sales.canUpdate, false);
        assert.strictEqual(sales.canDelete, false);
        assert.strictEqual(sales.canViewCost, false);

        assert.strictEqual(checkPermission('SALES', 'view'), true);
        assert.strictEqual(checkPermission('SALES', 'create'), true);
        assert.strictEqual(checkPermission('SALES', 'update'), false);
        assert.strictEqual(checkPermission('SALES', 'delete'), false);

        const finance = getPermissionFlags('FINANCE');
        assert.strictEqual(finance.canView, true);
        assert.strictEqual(finance.canCreate, false);
        assert.strictEqual(finance.canViewCost, true);
        assert.strictEqual(checkPermission('FINANCE', 'view_cost_price'), true);

        const hr = getPermissionFlags('HR');
        assert.strictEqual(hr.canView, false);
        assert.strictEqual(checkPermission('HR', 'view'), false);
    });
});


function readComponent(path: string) {
    return readFileSync(new URL('../../components/' + path, import.meta.url), 'utf8');
}

test('alert settings gate both write actions and configuration inputs on SYSTEM:update', () => {
    const source = readComponent('settings/AlertAdminSettingsTab.tsx');
    assert.match(source, /canUpdateSystem = usePermission\('SYSTEM', 'update'\)/);
    assert.match(source, /<Button\s+disabled=\{!canUpdateSystem\}(?:(?!<\/Button>)[\s\S])*?onClick=\{handleTriggerRun\}/);
    assert.match(source, /<Button\s+disabled=\{!canUpdateSystem\}(?:(?!<\/Button>)[\s\S])*?onClick=\{\(\) => handleSaveSetting\(type\)\}/);
    assert.match(source, /<Switch\s+disabled=\{!canUpdateSystem\}/);
    assert.match(source, /<InputNumber\s+disabled=\{!canUpdateSystem\}/);
    assert.match(source, /handleTriggerRun = async \(\) => \{\s+if \(!canUpdateSystem\) return;/);
    assert.match(source, /handleSaveSetting = async \(type: string\) => \{\s+if \(!canUpdateSystem\) return;/);
});

test('scan kind selector exposes permitted targets and hides when no change is available', () => {
    const source = readComponent('copilot/ScanCard.tsx');
    for (const [module, name, kind] of [
        ['PURCHASE', 'Purchase', 'supplier_quote'],
        ['INVENTORY', 'Inventory', 'delivery_note'],
        ['FINANCE', 'Finance', 'expense_invoice'],
    ]) {
        assert.ok(source.includes("canCreate" + name + " = usePermission('" + module + "', 'create')"));
        assert.ok(source.includes("{ value: '" + kind + "', allowed: canCreate" + name + " }"));
    }
    assert.match(source, /\.filter\(\(\{ allowed \}\) => allowed\)/);
    assert.match(source, /canChangeKind = kindOptions\.some\(\(\{ value \}\) => value !== currentKind\)/);
    assert.match(source, /\{canChangeKind && \([\s\S]*?<Select[\s\S]*?options=\{kindOptions\}/);
    assert.match(source, /!kindOptions\.some\(\(\{ value \}\) => value === newKind\)\) return;\s+setChanging/);
});

for (const [path, module, flag, button] of [
    ['purchasing/DraftPurchaseOrderModal.tsx', 'PURCHASE', 'canCreatePurchase', 'save'],
    ['planning/DraftProductionOrderModal.tsx', 'PRODUCTION', 'canCreateProduction', 'save'],
    ['crm/CustomerEmailModal.tsx', 'SALES', 'canCreateSales', 'submit'],
]) {
    test(path + ' guards the confirmation button and form submission', () => {
        const source = readComponent(path);
        assert.ok(source.includes(flag + " = usePermission('" + module + "', 'create')"));
        assert.match(source, new RegExp('<Button\\s+key="' + button + '"\\s+disabled=\\{!' + flag + '\\}'));
        assert.match(source, new RegExp('handleSubmit = async \\(values: any\\) => \\{\\s+if \\(!' + flag + '\\) return;'));
    });
}
