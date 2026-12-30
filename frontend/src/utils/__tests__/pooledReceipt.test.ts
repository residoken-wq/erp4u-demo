import { deepStrictEqual, strictEqual, throws } from 'node:assert';
import { test } from 'node:test';
import { buildMatrixReceiptItems, buildSyncedPackingList } from '../poPackingList.ts';
import { buildPooledReceiptItems } from '../pooledReceipt.ts';

test('buildPooledReceiptItems tạo đúng từng dòng PO con với po_item_id thật và số còn lại', () => {
    const aggItems = [
        {
            id: 'agg-0',
            material_id: 10,
            description: 'Vải Demo',
            po_details: [
                { po_code: 'PO-CON-1', child_po_id: 11, po_item_id: 101, material_id: 10, quantity: 30, delivered: 10, draft_quantity: 5, remaining: 15 },
                { po_code: 'PO-CON-2', child_po_id: 12, po_item_id: 102, material_id: 10, quantity: 20, delivered: 20, draft_quantity: 0, remaining: 0 },
            ],
        },
        {
            id: 'agg-1',
            product_id: 70,
            description: 'Gia công SP Demo',
            po_details: [
                { po_code: 'PO-CON-3', child_po_id: 13, po_item_id: 103, quantity: 12.5, delivered: 2.25 },
            ],
        },
    ];

    const lines = buildPooledReceiptItems(aggItems);
    deepStrictEqual(lines, [
        { po_item_id: 101, material_id: 10, quantity: 15 },
        { po_item_id: 103, product_id: 70, quantity: 10.25 },
    ]);
});

test('buildPooledReceiptItems báo lỗi rõ khi thiếu po_item_id trên po_details', () => {
    throws(
        () =>
            buildPooledReceiptItems([
                {
                    id: 'agg-0',
                    material_id: 10,
                    description: 'Vải Demo',
                    po_details: [{ po_code: 'PO-CON-1', po_item_id: null, quantity: 10, delivered: 0 }],
                },
            ]),
        /Không xác định được dòng PO con/,
    );
});

test('Matrix PO gộp: không gắn mã giả agg-0 và phân bổ đúng vào po_item_id của các PO con', () => {
    const aggItems = [
        {
            id: 'agg-0',
            material_id: 10,
            material: { id: 10, name: 'Vải Demo' },
            description: 'Vải Demo',
            quantity: 50,
            unit_price: 10000,
            po_details: [
                { po_code: 'PO-CON-1', child_po_id: 11, po_item_id: 101, material_id: 10, quantity: 30, delivered: 10, draft_quantity: 0, remaining: 20 },
                { po_code: 'PO-CON-2', child_po_id: 12, po_item_id: 102, material_id: 10, quantity: 20, delivered: 0, draft_quantity: 0, remaining: 20 },
            ],
        },
    ];

    const rows = buildSyncedPackingList(undefined, aggItems, undefined, true);
    strictEqual(rows.length, 1);
    strictEqual(rows[0].po_item_id, undefined);
    strictEqual(rows[0].agg_item_id, 'agg-0');

    rows[0].n1_input = '25';
    const payload = buildMatrixReceiptItems(rows, aggItems, true, { isPooled: true });
    deepStrictEqual(
        payload.map((p) => ({ po_item_id: p.po_item_id, material_id: p.material_id, quantity: p.quantity })),
        [
            { po_item_id: 101, material_id: 10, quantity: 20 },
            { po_item_id: 102, material_id: 10, quantity: 5 },
        ],
    );
});

test('Matrix PO gộp: báo tiếng Việt rõ ràng khi không xác định được dòng PO con, không gửi mã giả', () => {
    const badRow = [{ id: 1, po_item_id: 'agg-0', material_id: 10, material_name: 'Vải Demo', n1_input: '10' }];
    throws(
        () => buildMatrixReceiptItems(badRow, [], true, { isPooled: true }),
        /Không xác định được dòng PO con/,
    );
});
