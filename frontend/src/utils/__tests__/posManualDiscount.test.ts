import test from 'node:test';
import assert from 'node:assert/strict';
import { manualDiscountForCart } from '../posManualDiscount.ts';

test('giữ nguyên chiết khấu khi giỏ còn hàng', () => {
    const s = { mode: 'PERCENT' as const, input: 10 };
    assert.equal(manualDiscountForCart(2, s), s);
});

test('xóa giỏ (Xóa, Xóa hết, xóa dòng cuối) đặt lại về 0 và PERCENT', () => {
    assert.deepEqual(manualDiscountForCart(0, { mode: 'AMOUNT', input: 50000 }), { mode: 'PERCENT', input: null });
    assert.deepEqual(manualDiscountForCart(0, { mode: 'PERCENT', input: 10 }), { mode: 'PERCENT', input: null });
});

test('giỏ rỗng và đã mặc định thì trả nguyên đối tượng', () => {
    const s = { mode: 'PERCENT' as const, input: null };
    assert.equal(manualDiscountForCart(0, s), s);
});
