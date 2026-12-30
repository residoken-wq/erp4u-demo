import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveOrderDisplayTotals, calculateOrderDebt, calculateOrderPaymentPct } from '../orderMoneyDisplay.ts';

describe('resolveOrderDisplayTotals', () => {
  it('prefers server total_amount, vat_amount, and discount_amount when provided', () => {
    const res = resolveOrderDisplayTotals({
      items: [{ quantity: 2, unit_price: 500000 }],
      discount_rate: 10,
      discount_amount: 120000,
      vat_rate: 8,
      vat_amount: 70400,
      shipping_fee: 30000,
      total_amount: 980400,
    });

    assert.deepEqual(res, {
      itemsSubtotal: 1000000,
      discountAmount: 120000,
      taxableAmount: 880000,
      vatAmount: 70400,
      shippingFee: 30000,
      totalAmount: 980400,
    });
  });

  it('falls back to calculateOrderTotals when server totals are missing and rounds to integer VND', () => {
    const res = resolveOrderDisplayTotals({
      items: [{ quantity: 3, unit_price: 33333.4 }],
      discount_rate: 10,
      vat_rate: 8,
      shipping_fee: 15000.4,
    });

    assert.deepEqual(res, {
      itemsSubtotal: 100000,
      discountAmount: 10000,
      taxableAmount: 90000,
      vatAmount: 7200,
      shippingFee: 15000,
      totalAmount: 112200,
    });
  });

  it('clamps discount_amount between 0 and itemsSubtotal', () => {
    const res = resolveOrderDisplayTotals({
      items: [{ quantity: 1, unit_price: 200000 }],
      discount_amount: 500000,
    });

    assert.equal(res.discountAmount, 200000);
    assert.equal(res.taxableAmount, 0);
    assert.equal(res.totalAmount, 0);
  });

  it('keeps server total_amount when only total_amount is provided alongside items', () => {
    const res = resolveOrderDisplayTotals({
      items: [{ quantity: 3, unit_price: 33333 }],
      vat_rate: 8,
      total_amount: '107999.00',
    });

    assert.equal(res.itemsSubtotal, 99999);
    assert.equal(res.vatAmount, 8000);
    assert.equal(res.totalAmount, 107999);
  });

  it('supports items with only subtotal when unit_price is absent', () => {
    const res = resolveOrderDisplayTotals({
      items: [{ subtotal: 123456.6 }],
      vat_rate: 10,
    });

    assert.equal(res.itemsSubtotal, 123457);
    assert.equal(res.vatAmount, 12346);
    assert.equal(res.totalAmount, 135803);
  });
});

describe('calculateOrderDebt', () => {
  it('uses server remaining_debt or debt when provided', () => {
    assert.equal(
      calculateOrderDebt({
        total_amount: 1000000,
        paid_amount: 200000,
        remaining_debt: 750000,
      }),
      750000,
    );
    assert.equal(
      calculateOrderDebt({
        total_amount: 1000000,
        paid_amount: 200000,
        debt: -500,
      }),
      0,
    );
  });

  it('subtracts paid_amount and returned_amount and clamps at zero', () => {
    assert.equal(
      calculateOrderDebt({
        total_amount: 1000000,
        paid_amount: 400000,
        returned_amount: 250000,
      }),
      350000,
    );
    assert.equal(
      calculateOrderDebt({
        total_amount: 1000000,
        paid_amount: 800000,
        returned_amount: 300000,
      }),
      0,
    );
  });

  it('uses net_order_amount when provided by server without remaining_debt', () => {
    assert.equal(
      calculateOrderDebt({
        total_amount: 1000000,
        net_order_amount: 700000,
        paid_amount: 300000,
      }),
      400000,
    );
  });

  it('prefers server remaining_amount when provided (including 0)', () => {
    assert.equal(
      calculateOrderDebt({
        total_amount: 1000000,
        paid_amount: 600000,
        remaining_amount: 0,
      }),
      0,
    );
    assert.equal(
      calculateOrderDebt({
        total_amount: 1000000,
        paid_amount: 600000,
        remaining_amount: 150000,
      }),
      150000,
    );
  });
});

describe('calculateOrderPaymentPct', () => {
  it('computes payment percentage against net_order_amount when returned and matches total_amount otherwise', () => {
    assert.equal(
      calculateOrderPaymentPct({ total_amount: 1000000, paid_amount: 500000 }),
      50,
    );
    assert.equal(
      calculateOrderPaymentPct({
        total_amount: 1000000,
        net_order_amount: 600000,
        paid_amount: 600000,
      }),
      100,
    );
    assert.equal(
      calculateOrderPaymentPct({
        total_amount: 1000000,
        returned_amount: 1000000,
        paid_amount: 0,
      }),
      0,
    );
  });
});
