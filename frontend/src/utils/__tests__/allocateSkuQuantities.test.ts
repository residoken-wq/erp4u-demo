import assert from 'node:assert/strict';
import test from 'node:test';
import { allocateSkuQuantities } from '../allocateSkuQuantities.ts';
import { calculateDeliveryItemsValue, calculateGhtkDeclaredValue } from '../deliveryValue.ts';

const line = (quantity: number | string, sku = 'A') => ({ sku, quantity });
const order = [line(5), line(3)];

test('fills duplicate lines in order and keeps excess on the last line', () => {
    assert.deepEqual(allocateSkuQuantities(order, [line(2)]), [2, 0]);
    assert.deepEqual(allocateSkuQuantities(order, [line(6)]), [5, 1]);
    assert.deepEqual(allocateSkuQuantities(order, [line(9)]), [5, 4]);
});

test('sums repeated delivery rows, preserves single SKUs and ignores unknown ones', () => {
    assert.deepEqual(allocateSkuQuantities([line(5), line(2, 'B'), line(3)],
        [line('4'), line(7, 'B'), line(2), line(10, 'C')]), [5, 7, 1]);
});

test('pending quantities and warranty limits use only open capacity before overflow', () => {
    const delivered = allocateSkuQuantities(order, [line(4)]);
    assert.deepEqual(allocateSkuQuantities(order, [line(3)], delivered), [1, 2]);
    assert.deepEqual(allocateSkuQuantities(order, [line(6)], delivered), [1, 5]);
    assert.deepEqual(allocateSkuQuantities(order, [], delivered), [0, 0]);
});

test('an edited delivery uses the remaining paid units before the free units', () => {
    const occupied = allocateSkuQuantities(order, [line(4)]);
    const quantities = allocateSkuQuantities(order, [line(1), line(2)], occupied);
    const items = quantities.map((quantity, i) => ({ quantity, unit_price: [100000, 0][i] }));
    assert.equal(calculateDeliveryItemsValue(items), 100000);
    assert.equal(calculateGhtkDeclaredValue(items), 100000);
});
