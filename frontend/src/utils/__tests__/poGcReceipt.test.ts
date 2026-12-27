import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPoGcReceiptRows, buildReceiptPayload, summarizeBatch, validateDeliverQty } from '../poGcReceipt.ts';

const po = { type: 'OUTSOURCING' };
const items = [{ id: 11, product_id: 70, product: { id: 70, sku: 'SP-DEMO-01', name: 'Sản phẩm Demo 01', unit: 'cái' }, quantity: 50 }];
const line = (qty: number, extra: object = {}) => ({ po_item_id: 11, product_id: 70, quantity: qty, ...extra });

test('Chưa giao: Đã giao 0, Còn lại = Tổng', () => {
    const [row] = buildPoGcReceiptRows(po, items, []);
    assert.equal(row.total, 50);
    assert.equal(row.delivered, 0);
    assert.equal(row.remaining, 50);
});

test('2 đợt (30 nháp + 20 xác nhận của 50): Đã giao 50, Còn lại 0, tách nháp/đã xác nhận', () => {
    const receipts = [{ status: 'DRAFT', items: [line(30)] }, { status: 'COMPLETED', items: [line(20)] }];
    const [row] = buildPoGcReceiptRows(po, items, receipts);
    assert.equal(row.draft, 30);
    assert.equal(row.confirmed, 20);
    assert.equal(row.delivered, 50);
    assert.equal(row.remaining, 0);
});

test('Phiếu huỷ không tính vào Đã giao', () => {
    const receipts = [{ status: 'CANCELLED', items: [line(30)] }, { status: 'COMPLETED', items: [line(10)] }];
    const [row] = buildPoGcReceiptRows(po, items, receipts);
    assert.equal(row.delivered, 10);
    assert.equal(row.remaining, 40);
});

test('Số thập phân không sai số: 0.1 + 0.2', () => {
    const [row] = buildPoGcReceiptRows(po, [{ id: 1, quantity: 1 }], [{ status: 'DRAFT', items: [{ po_item_id: 1, quantity: 0.1 }, { po_item_id: 1, quantity: 0.2 }] }]);
    assert.equal(row.delivered, 0.3);
    assert.equal(row.remaining, 0.7);
});

test('PO có đầu ra BTP: tính theo đầu ra, dòng nhập không gắn dòng PO', () => {
    const outPo = { type: 'OUTSOURCING', semi_finished_products: [{ product_id: 70, btp_name: 'BTP Demo 01', output_quantity: 50, unit: 'cái' }] };
    const receipts = [{ status: 'COMPLETED', items: [{ product_id: 70, quantity: 30 }] }, { status: 'DRAFT', items: [{ product_id: 70, quantity: 5 }] }];
    const [row] = buildPoGcReceiptRows(outPo, [], receipts);
    assert.equal(row.kind, 'OUTPUT');
    assert.equal(row.delivered, 35);
    assert.equal(row.remaining, 15);
    assert.deepEqual(buildReceiptPayload([row], { [row.key]: 15 }), [{ product_id: 70, quantity: 15 }]);
});

test('Kiểm tra SL giao: âm, vượt còn lại, quá 2 số thập phân; 0 và trống là hợp lệ', () => {
    assert.equal(validateDeliverQty(20, 20), null);
    assert.equal(validateDeliverQty(0, 20), null);
    assert.equal(validateDeliverQty(null, 20), null);
    assert.match(String(validateDeliverQty(-1, 20)), /âm/);
    assert.match(String(validateDeliverQty(20.01, 20)), /Vượt/);
    assert.match(String(validateDeliverQty(1.234, 20)), /thập phân/);
});

test('Payload bỏ dòng SL 0, chặn khi có dòng vượt, null khi không có gì để giao', () => {
    const rows = buildPoGcReceiptRows(po, items, [{ status: 'DRAFT', items: [line(30)] }]);
    assert.deepEqual(buildReceiptPayload(rows, { [rows[0].key]: 20 }), [{ po_item_id: 11, product_id: 70, quantity: 20 }]);
    assert.equal(buildReceiptPayload(rows, { [rows[0].key]: 21 }), null);
    assert.equal(buildReceiptPayload(rows, { [rows[0].key]: 0 }), null);
});

test('Tổng kết đợt: số dòng, SL đợt này, còn lại sau đợt', () => {
    const rows = buildPoGcReceiptRows(po, items, [{ status: 'DRAFT', items: [line(30)] }]);
    assert.deepEqual(summarizeBatch(rows, { [rows[0].key]: 5 }), { lineCount: 1, batch: 5, remainingAfter: 15 });
});
