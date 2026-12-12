import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calculateOrderTotals } from '../salesCalculation.ts';

describe('Frontend Sales Calculation Utility', () => {
  it('returns zeros for empty items', () => {
    const res = calculateOrderTotals({ items: [] });
    assert.deepEqual(res, {
      itemsSubtotal: 0,
      discountAmount: 0,
      taxableAmount: 0,
      vatAmount: 0,
      shippingFee: 0,
      totalAmount: 0,
    });
  });

  it('calculates itemsSubtotal correctly', () => {
    const res = calculateOrderTotals({
      items: [
        { quantity: 2, unit_price: 150000 },
        { quantity: 3, unit_price: 200000 },
      ],
    });
    assert.equal(res.itemsSubtotal, 900000);
    assert.equal(res.totalAmount, 900000);
  });

  it('calculates discount from discount_rate if discount_amount is 0', () => {
    const res = calculateOrderTotals({
      items: [{ quantity: 1, unit_price: 1000000 }],
      discount_rate: 10,
    });
    assert.equal(res.itemsSubtotal, 1000000);
    assert.equal(res.discountAmount, 100000);
    assert.equal(res.taxableAmount, 900000);
    assert.equal(res.totalAmount, 900000);
  });

  it('prioritizes explicit discount_amount over discount_rate', () => {
    const res = calculateOrderTotals({
      items: [{ quantity: 1, unit_price: 1000000 }],
      discount_rate: 10,
      discount_amount: 150000,
    });
    assert.equal(res.discountAmount, 150000);
    assert.equal(res.taxableAmount, 850000);
  });

  it('caps discount amount at subtotal so taxable amount is never negative', () => {
    const res = calculateOrderTotals({
      items: [{ quantity: 1, unit_price: 100000 }],
      discount_amount: 500000,
    });
    assert.equal(res.discountAmount, 100000);
    assert.equal(res.taxableAmount, 0);
    assert.equal(res.totalAmount, 0);
  });

  it('calculates VAT on taxable amount and rounds to integer VND', () => {
    const res = calculateOrderTotals({
      items: [{ quantity: 1, unit_price: 1000000 }],
      discount_rate: 10,
      vat_rate: 8,
      shipping_fee: 30000,
    });
    assert.equal(res.itemsSubtotal, 1000000);
    assert.equal(res.discountAmount, 100000);
    assert.equal(res.taxableAmount, 900000);
    assert.equal(res.vatAmount, 72000);
    assert.equal(res.shippingFee, 30000);
    assert.equal(res.totalAmount, 1002000);
  });

  it('properly rounds fractional VAT amounts', () => {
    const res = calculateOrderTotals({
      items: [{ quantity: 3, unit_price: 33333 }],
      vat_rate: 8,
    });
    assert.equal(res.itemsSubtotal, 99999);
    assert.equal(res.vatAmount, 8000);
    assert.equal(res.totalAmount, 107999);
  });

  it('rounds discount_rate amounts with Math.round instead of Math.floor', () => {
    const res = calculateOrderTotals({
      items: [{ quantity: 1, unit_price: 999 }],
      discount_rate: 10,
      vat_rate: 8,
      shipping_fee: 1000,
    });
    assert.equal(res.discountAmount, 100);
    assert.equal(res.taxableAmount, 899);
    assert.equal(res.vatAmount, 72);
    assert.equal(res.totalAmount, 1971);
  });
});
