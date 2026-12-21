import { strictEqual } from 'node:assert';
import { test } from 'node:test';
import { normalizeReceiptQuantity } from '../receiptQuantity.ts';

test('Số lượng mặc định và giá trị dự phòng từ API đều được gửi dạng số', () => {
    strictEqual(normalizeReceiptQuantity('2.00'), 2);
    strictEqual(normalizeReceiptQuantity('2.35', undefined), 2.35);
    strictEqual(normalizeReceiptQuantity(2, '2.00'), 2);
});

test('Giữ giá trị đã nhập kể cả 0, không tự làm tròn hoặc thay bằng mặc định', () => {
    strictEqual(normalizeReceiptQuantity('2.00', 1.25), 1.25);
    strictEqual(normalizeReceiptQuantity('2.00', 0), 0);
    strictEqual(normalizeReceiptQuantity('2.00', 1.234), 1.234);
});
