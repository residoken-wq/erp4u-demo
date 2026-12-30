import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    DEFAULT_PAYMENT_VOUCHER_CIRCULAR,
    getPaymentVoucherCircularText,
    normalizePaymentVoucherCircular,
} from '../paymentVoucherTemplate.ts';

describe('paymentVoucherTemplate (SET-3)', () => {
    it('mặc định dùng Thông tư 99/2025/TT-BTC ngày 27/10/2025 (thay TT 200)', () => {
        assert.equal(DEFAULT_PAYMENT_VOUCHER_CIRCULAR, 'TT99_2025');
        assert.equal(normalizePaymentVoucherCircular(null), 'TT99_2025');
        assert.equal(normalizePaymentVoucherCircular(undefined), 'TT99_2025');
        assert.equal(normalizePaymentVoucherCircular('UNKNOWN'), 'TT99_2025');
        assert.equal(
            getPaymentVoucherCircularText(),
            '(Ban hành theo Thông tư số 99/2025/TT-BTC ngày 27/10/2025 của Bộ Tài chính)',
        );
    });

    it('hỗ trợ Thông tư 133/2016/TT-BTC ngày 26/8/2016 cho doanh nghiệp nhỏ và vừa', () => {
        assert.equal(normalizePaymentVoucherCircular('TT133_2016'), 'TT133_2016');
        assert.equal(
            getPaymentVoucherCircularText('TT133_2016'),
            '(Ban hành theo Thông tư số 133/2016/TT-BTC ngày 26/8/2016 của Bộ Tài chính)',
        );
    });
});
