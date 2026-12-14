import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultQcQuantities, formatAcRe, qcItemName, qcOverrideReasonRequired, qcQuantitiesMatchLot } from '../qcInspection.ts';

test('confirmation defaults follow each line suggestion and preserve fractional quantities', () => {
    assert.deepEqual(defaultQcQuantities('50.250', 'ACCEPT'), { accepted_qty: 50.25, rejected_qty: 0 });
    assert.deepEqual(defaultQcQuantities('100.30', 'REJECT'), { accepted_qty: 0, rejected_qty: 100.3 });
});

test('accepted and rejected quantities must sum to the actual lot at the storage scale', () => {
    assert.equal(qcQuantitiesMatchLot('0.300', 0.1, 0.2), true);
    assert.equal(qcQuantitiesMatchLot('50.250', 50, 0.25), true);
    assert.equal(qcQuantitiesMatchLot('50.250', 51, 0), false);
    assert.equal(qcQuantitiesMatchLot('50.250', -1, 51.25), false);
});

test('requires a reason for a different decision or conditional acceptance', () => {
    assert.equal(qcOverrideReasonRequired('ACCEPT', 'ACCEPT'), false);
    assert.equal(qcOverrideReasonRequired('REJECT', 'REJECT'), false);
    assert.equal(qcOverrideReasonRequired('REJECT', 'ACCEPT'), true);
    assert.equal(qcOverrideReasonRequired('CONDITIONAL_ACCEPT', 'ACCEPT'), true);
    assert.equal(qcOverrideReasonRequired('SORTING', 'REJECT'), true);
});

test('formats zero Ac and falls back for missing thresholds', () => {
    assert.equal(formatAcRe({ ac: 0, re: 1 }), '0/1');
    assert.equal(formatAcRe(), '—');
});

test('uses the item that matches the scope and retains a label for older data', () => {
    const item = { material_id: 12, product_id: 9 };
    assert.equal(qcItemName('MATERIAL', item, 'Vật liệu Demo', 'Sản phẩm Demo'), 'Vật liệu Demo');
    assert.equal(qcItemName('OUTSOURCING', item, 'Vật liệu Demo', 'Sản phẩm Demo'), 'Sản phẩm Demo');
    assert.equal(qcItemName('PRODUCT', item), 'Sản phẩm #9');
});
