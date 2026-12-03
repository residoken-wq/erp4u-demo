import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../');

describe('FIN-REVIEW2 Frontend regressions (Issues #2, #4, #7)', () => {
  it('SalesPayments formats date with YYYY-MM-DD instead of UTC toISOString and uses allocated_amount', () => {
    const src = readFileSync(resolve(root, 'src/components/sales/SalesPayments.tsx'), 'utf8');
    assert.equal(src.includes("date.toISOString().split('T')[0]"), false);
    assert.equal(src.includes("date: date,"), false);
    assert.ok(src.includes("date.format('YYYY-MM-DD')"));
    assert.ok(src.includes('item.allocated_amount ?? item.amount'));
    assert.ok(src.includes('const canCreateCredit = financePermissions.canCreate;'));
    assert.ok(src.includes('if (!financePermissions.canView)'));
  });

  it('SalesOrderDetail, PurchasingPage, POPayments, and DeliveriesManagementPage gate finance UI with FINANCE permissions', () => {
    const soDetail = readFileSync(resolve(root, 'src/components/SalesOrderDetail.tsx'), 'utf8');
    assert.ok(soDetail.includes("usePermission('FINANCE', 'view')"));
    assert.ok(soDetail.includes('{canViewFinance && ('));

    const purchasingPage = readFileSync(resolve(root, 'src/pages/PurchasingPage.tsx'), 'utf8');
    assert.ok(purchasingPage.includes("usePermission('FINANCE')"));
    assert.ok(purchasingPage.includes("...(canViewFinance ? [{"));

    const poPayments = readFileSync(resolve(root, 'src/components/purchasing/POPayments.tsx'), 'utf8');
    assert.ok(poPayments.includes('if (!canView) {'));

    const deliveriesPage = readFileSync(resolve(root, 'src/pages/DeliveriesManagementPage.tsx'), 'utf8');
    assert.ok(deliveriesPage.includes("usePermission('FINANCE', 'view')"));
    assert.ok(deliveriesPage.includes("usePermission('FINANCE', 'create')"));
    assert.ok(deliveriesPage.includes('canCreateFinance && r.expense_status === \'UNCREATED\''));
  });
});
