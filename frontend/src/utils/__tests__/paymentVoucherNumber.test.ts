import assert from 'node:assert/strict';
import { it } from 'node:test';
import { paymentVoucherNumber } from '../paymentVoucherNumber.ts';

it('formats receipt and expense numbers the same way as printed vouchers', () => {
    assert.equal(paymentVoucherNumber(42, 'INCOME'), 'PT-000042');
    assert.equal(paymentVoucherNumber(42, 'EXPENSE'), 'PC-000042');
    assert.equal(paymentVoucherNumber(1234567, 'EXPENSE'), 'PC-1234567');
});
