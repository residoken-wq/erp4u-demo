import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  calculateOrderDebt,
  calculateOrderNetAmount,
  calculateOrderPaymentPct,
} from '../../utils/orderMoneyDisplay.ts';
import { resolvePortalPaymentState } from '../../utils/portalQuote.ts';

const __filename = fileURLToPath(import.meta.url);
const frontendRoot = resolve(dirname(__filename), '../../..');

describe('Sales order remaining debt display on list & detail screens', () => {
  it('SalesPage, BodFollowUpPage, and SalesOrderDetail use shared orderMoneyDisplay helpers instead of raw total_amount - paid_amount', () => {
    const salesPageSrc = readFileSync(resolve(frontendRoot, 'src/pages/SalesPage.tsx'), 'utf8');
    assert.ok(salesPageSrc.includes('calculateOrderDebt(r)'));
    assert.ok(salesPageSrc.includes('calculateOrderNetAmount(r)'));
    assert.ok(salesPageSrc.includes('calculateOrderPaymentPct(r)'));
    assert.ok(!salesPageSrc.includes('const remain = total - paid;'));

    const bodPageSrc = readFileSync(resolve(frontendRoot, 'src/pages/sales/BodFollowUpPage.tsx'), 'utf8');
    assert.ok(bodPageSrc.includes('calculateOrderDebt(r)'));
    assert.ok(bodPageSrc.includes('calculateOrderPaymentPct(r)'));

    const detailSrc = readFileSync(resolve(frontendRoot, 'src/components/SalesOrderDetail.tsx'), 'utf8');
    assert.ok(detailSrc.includes('calculateOrderDebt('));

    const portalQuoteSrc = readFileSync(resolve(frontendRoot, 'src/pages/PortalQuotePage.tsx'), 'utf8');
    assert.ok(portalQuoteSrc.includes('resolvePortalPaymentState(data).remaining'));
    assert.ok(!portalQuoteSrc.includes('resolveOrderDisplayTotals(data).totalAmount - Math.round(Number(data.paid_amount) || 0)'));
  });

  it('computes 0 remaining and 100% paid for returned orders settled by refund/credit, and matches total - paid when there are no returns', () => {
    // Co tra hang 400 (hoan tien/credit), net = 600, da thu = 600
    const returnedOrder = {
      total_amount: 1000,
      net_order_amount: 600,
      paid_amount: 600,
    };
    assert.equal(calculateOrderNetAmount(returnedOrder), 600);
    assert.equal(calculateOrderDebt(returnedOrder), 0);
    assert.equal(calculateOrderPaymentPct(returnedOrder), 100);

    // Cong khach tra remaining_amount = 0
    assert.equal(
      resolvePortalPaymentState({
        total_amount: 1000,
        paid_amount: 600,
        remaining_amount: 0,
        payments: [],
      }).remaining,
      0,
    );

    // Don khong co tra hang: khop y nhu total_amount - paid_amount
    const normalOrder = { total_amount: 1000, paid_amount: 350 };
    assert.equal(calculateOrderNetAmount(normalOrder), 1000);
    assert.equal(calculateOrderDebt(normalOrder), 650);
    assert.equal(calculateOrderPaymentPct(normalOrder), 35);
  });
});
