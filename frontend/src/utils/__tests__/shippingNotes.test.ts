import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDriverNote, defaultShippingRemarks } from '../shippingNotes.ts';

test('shipping notes include the sales order code when available', () => {
    assert.equal(buildDriverNote(2, 'Hộp', 'DEMO-01', 'Gọi trước'),
        'Giao 2 kiện (Hộp) - Đơn DEMO-01. Gọi trước');
    assert.equal(defaultShippingRemarks('DEMO-01'), 'Giao hàng đơn DEMO-01');
});

test('shipping notes omit missing order codes', () => {
    for (const code of [undefined, null, '', '  ']) {
        assert.equal(buildDriverNote(1, '', code), 'Giao 1 kiện hàng sản phẩm mẫu.');
        assert.equal(defaultShippingRemarks(code), 'Giao hàng');
    }
});
