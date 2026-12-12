import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateDeliveryItemsValue,
  calculateDeliveryLineValue,
  calculateGhtkDeclaredValue,
} from '../deliveryValue.ts';

describe('deliveryValue helpers', () => {
  it('rounds single line value to nearest integer VND', () => {
    assert.equal(calculateDeliveryLineValue(1.5, 33333), 50000);
    assert.equal(calculateDeliveryLineValue(0.333, 10000), 3330);
    assert.equal(calculateDeliveryLineValue(2, 150000.4), 300001);
    assert.equal(calculateDeliveryLineValue(null, 10000), 0);
  });

  it('sums rounded line values without floating point drift', () => {
    const total = calculateDeliveryItemsValue([
      { quantity: 1.5, unit_price: 33333 }, // 49999.5 -> 50000
      { quantity: 3, price: 33333.4 }, // 100000.2 -> 100000
    ]);
    assert.equal(total, 150000);
  });

  it('applies the order discount rate and VAT to the delivered quantities, excluding shipping', () => {
    assert.equal(
      calculateGhtkDeclaredValue(
        [{ quantity: 1.5, price: '33333' }],
        { discount_rate: '10', vat_rate: '8', shipping_fee: 30000 },
      ),
      48600,
    );
  });

  it('allocates the stored discount by gross value without reapplying the rate', () => {
    const items = [
      { quantity: 2, unit_price: 100000 },
      { quantity: 1, unit_price: 300000 },
    ];
    const order = { items, discount_amount: '75000', discount_rate: 15, vat_rate: 10 };
    assert.equal(calculateGhtkDeclaredValue([{ quantity: 1, unit_price: 100000 }], order), 93500);
    assert.equal(calculateGhtkDeclaredValue([], order), 467500);
  });

  it('keeps a zero-value shipment at zero and excludes shipping from the legacy fallback', () => {
    const order = { total_amount: '123456.6', shipping_fee: '30000' };
    assert.equal(calculateGhtkDeclaredValue([], order), 93457);
    assert.equal(calculateGhtkDeclaredValue([{ quantity: 1, price: 1000 }], { ...order, discount_rate: 100 }), 0);
    assert.equal(calculateGhtkDeclaredValue([{ quantity: 0, price: 1000 }], order), 0);
  });
});
