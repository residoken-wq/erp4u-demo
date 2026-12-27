import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculatePurchaseLineSubtotal,
  calculatePurchaseOrderTotals,
  sumCompletedPoReceiptsShippingFee,
} from '../poCalculation.ts';

describe('Frontend PO Calculation Utility (INV-PO-TOTAL)', () => {
  it('computes line subtotal as quantity * unit_price and handles invalid values safely', () => {
    assert.equal(calculatePurchaseLineSubtotal(30, 24000), 720000);
    assert.equal(calculatePurchaseLineSubtotal('28', '30000'), 840000);
    assert.equal(calculatePurchaseLineSubtotal(undefined, 30000), 0);
    assert.equal(calculatePurchaseLineSubtotal(10, null), 0);
  });

  it('computes multi-line PO totals with VAT = 0%', () => {
    const res = calculatePurchaseOrderTotals({
      items: [
        { quantity: 30, unit_price: 24000 },
        { quantity: 28, unit_price: 30000 },
        { quantity: 30, unit_price: 30000 },
      ],
      vatRate: 0,
      vatBasis: 'POST_VAT',
    });

    assert.deepEqual(res, {
      preVatAmount: 2460000,
      vatAmount: 0,
      shippingFee: 0,
      totalAmount: 2460000,
    });
  });

  it('computes PO totals with VAT > 0 under POST_VAT and PRE_VAT without PNK shipping', () => {
    const items = [
      { quantity: 30, unit_price: 24000 },
      { quantity: 28, unit_price: 30000 },
      { quantity: 30, unit_price: 30000 },
    ];

    assert.deepEqual(
      calculatePurchaseOrderTotals({
        items,
        vatRate: 8,
        vatBasis: 'POST_VAT',
      }),
      {
        preVatAmount: 2460000,
        vatAmount: 196800,
        shippingFee: 0,
        totalAmount: 2656800,
      },
    );

    assert.deepEqual(
      calculatePurchaseOrderTotals({
        items,
        vatRate: 8,
        vatBasis: 'PRE_VAT',
      }),
      {
        preVatAmount: 2460000,
        vatAmount: 0,
        shippingFee: 0,
        totalAmount: 2460000,
      },
    );
  });

  it('ignores stale item.subtotal unless preferStoredSubtotal is enabled', () => {
    const items = [
      { quantity: 30, unit_price: 24000, subtotal: 999999 },
      { quantity: 28, unit_price: 30000, subtotal: 840000 },
    ];

    const recalculated = calculatePurchaseOrderTotals({ items, vatRate: 0 });
    assert.equal(recalculated.preVatAmount, 1560000);
    assert.equal(recalculated.totalAmount, 1560000);

    const pooled = calculatePurchaseOrderTotals({
      items,
      vatRate: 0,
      preferStoredSubtotal: true,
    });
    assert.equal(pooled.preVatAmount, 1839999);
  });

  it('sums shipping_fee only from COMPLETED goods receipts', () => {
    const fee = sumCompletedPoReceiptsShippingFee([
      { status: 'COMPLETED', shipping_fee: 175000 },
      { status: 'DRAFT', shipping_fee: 50000 },
      { status: 'CANCELLED', shipping_fee: 30000 },
    ]);
    assert.equal(fee, 175000);
  });
});
