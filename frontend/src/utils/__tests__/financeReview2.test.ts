import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarizeOrderPaymentHistory } from '../orderPayment.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../');

describe('FIN-REVIEW2 Frontend regressions (Issues #2, #4, #7)', () => {
  it('SalesPayments formats date with YYYY-MM-DD instead of UTC toISOString and uses allocated_amount', () => {
    const src = readFileSync(resolve(root, 'src/components/sales/SalesPayments.tsx'), 'utf8');
    assert.equal(src.includes("date.toISOString().split('T')[0]"), false);
    assert.equal(src.includes("date: date,"), false);
    assert.ok(src.includes("date.format('YYYY-MM-DD')"));
    assert.ok(src.includes('item.allocated_amount ?? item.amount'));
    assert.ok(src.includes('const canCreateCredit = financePermissions.canCreate;'));
    assert.ok(src.includes('useCashAccounts(financePermissions.canView || canUpdate)'));
    const picker = readFileSync(resolve(root, 'src/components/finance/CashAccountSelect.tsx'), 'utf8');
    assert.match(picker, /if \(!enabled\) return;[\s\S]*?api\.get\('\/lookups\/cash-accounts'\)/);
  });

  it('SalesOrderDetail, PurchasingPage, POPayments, and DeliveriesManagementPage gate finance UI with FINANCE permissions', () => {
    const soDetail = readFileSync(resolve(root, 'src/components/SalesOrderDetail.tsx'), 'utf8');
    assert.ok(soDetail.includes("usePermission('FINANCE', 'view')"));
    assert.ok(soDetail.includes('{(canViewFinance || canViewSales) && ('));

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

  it('Issue E: summarizeOrderPaymentHistory nets completed SALES_REFUND and SalesPayments uses payment-summary', () => {
    const netPaid = summarizeOrderPaymentHistory([
      { type: 'INCOME', status: 'COMPLETED', amount: 120 },
      { type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SALES_REFUND', amount: 20 },
      { type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SHIPPING', amount: 15 },
      { type: 'INCOME', status: 'DRAFT', amount: 50 },
    ]);
    assert.equal(netPaid, 100);

    const src = readFileSync(resolve(root, 'src/components/sales/SalesPayments.tsx'), 'utf8');
    assert.ok(src.includes('/payment-summary'));
    assert.ok(src.includes('summarizeOrderPaymentHistory'));
    assert.ok(src.includes('isOrderRefundItem'));
    assert.equal(src.includes("new Date().toISOString().split('T')[0]"), false);
  });
});
