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

  it('uses rounded items value for GHTK declared value and falls back to rounded order total', () => {
    assert.equal(
      calculateGhtkDeclaredValue(
        [{ quantity: 1.5, price: 33333 }],
        1000000,
      ),
      50000,
    );
    assert.equal(calculateGhtkDeclaredValue([], 123456.6), 123457);
    assert.equal(calculateGhtkDeclaredValue([{ quantity: 0, price: 1000 }], 500000.4), 500000);
  });
});
