import { deepStrictEqual } from 'node:assert';
import { test } from 'node:test';
import { pooledPoTotals, receiptOrderIds, selectedSupplierIds } from '../pooledPoDetail.ts';

test('Lịch sử lấy cha và mỗi con hiệu lực một lần, PO thường chỉ lấy chính nó', () => {
    const order = { id: 3, type: 'POOLED', child_pos: [{ id: 1 }, { id: 2 }, { id: 1 }, { id: 4, status: 'CANCELLED' }] };
    deepStrictEqual(receiptOrderIds(order), [3, 1, 2]);
    deepStrictEqual(receiptOrderIds({ ...order, type: 'MATERIAL' }), [3]);
});

test('Tách phí khỏi VAT và giữ tổng đã chốt ngay cả khi không có thuế', () => {
    for (const vat of [0, 10]) {
        deepStrictEqual(pooledPoTotals({
            items_subtotal: '100', vat_amount: vat, shipping_fee: '5', total_amount: 105 + vat,
        }), { preVatAmount: 100, vatAmount: vat, shippingFee: 5, totalAmount: 105 + vat });
    }
});

test('Cho phép chọn NCC khi chưa có, so sánh theo ID khi đã có', () => {
    deepStrictEqual(selectedSupplierIds([{}, {}]), []);
    deepStrictEqual(selectedSupplierIds([{}, { supplier_id: 7 }, { supplier: { id: 7 } }]), [7]);
    deepStrictEqual(selectedSupplierIds([{ supplier_id: 7 }, { supplier_id: 8 }]), [7, 8]);
});
