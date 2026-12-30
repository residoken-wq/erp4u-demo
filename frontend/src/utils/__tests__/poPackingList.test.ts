import { deepStrictEqual, strictEqual, notStrictEqual } from 'node:assert';
import { test } from 'node:test';
import {
    buildMatrixReceiptItems,
    buildSyncedPackingList,
    duplicateLinePrice,
    findMatchingPOItem,
} from '../poPackingList.ts';
import { getReceiptItemDeliveryInfo } from '../receiptQuantity.ts';

const dupPoItems = [
    { id: 101, material_id: 5, material: { id: 5, name: 'Vải A' }, quantity: 50, unit_price: 10000 },
    { id: 102, material_id: 5, material: { id: 5, name: 'Vải A' }, quantity: 80, unit_price: 12000 },
];

test('buildSyncedPackingList tách riêng từng dòng PO theo po_item_id khi cùng material_id', () => {
    const saved = [
        { po_item_id: 101, material_id: 5, material_name: 'Vải A', n1: '30', n2: '20', note: 'Đợt 1' },
        { po_item_id: 102, material_id: 5, material_name: 'Vải A', n1: '80', note: 'Đợt 2' },
    ];
    const rows = buildSyncedPackingList(saved, dupPoItems);
    strictEqual(rows.length, 2);
    strictEqual(rows[0].po_item_id, 101);
    strictEqual(rows[0].quantity, 50);
    strictEqual(rows[0].n1, '30');
    strictEqual(rows[0].n2, '20');
    strictEqual(rows[1].po_item_id, 102);
    strictEqual(rows[1].quantity, 80);
    strictEqual(rows[1].n1, '80');
    strictEqual(rows[1].n2, '');
    notStrictEqual(rows[0].id, rows[1].id);
});

test('buildSyncedPackingList rót dữ liệu cũ (không có po_item_id) lần lượt theo thứ tự, không mất số', () => {
    const legacySaved = [
        { id: 1, material_id: 5, material_name: 'Vải A', n1: '25', c1: '25', note: 'Dòng 1' },
        { id: 2, material_id: 5, material_name: 'Vải A', n1: '50', g1: '30', note: 'Dòng 2' },
    ];
    const rows = buildSyncedPackingList(legacySaved, dupPoItems);
    strictEqual(rows.length, 2);
    strictEqual(rows[0].po_item_id, 101);
    strictEqual(rows[0].n1, '25');
    strictEqual(rows[0].c1, '25');
    strictEqual(rows[1].po_item_id, 102);
    strictEqual(rows[1].n1, '50');
    strictEqual(rows[1].g1, '30');
});

test('buildSyncedPackingList không nhân đôi số khi dữ liệu cũ chỉ có 1 dòng cho 2 dòng PO cùng mã', () => {
    const legacySingle = [
        { id: 1, material_id: 5, material_name: 'Vải A', n1: '50', note: 'Cũ' },
    ];
    const rows = buildSyncedPackingList(legacySingle, dupPoItems);
    strictEqual(rows.length, 2);
    strictEqual(rows[0].po_item_id, 101);
    strictEqual(rows[0].n1, '50');
    strictEqual(rows[1].po_item_id, 102);
    strictEqual(rows[1].n1, '');
    notStrictEqual(rows[0].id, rows[1].id);
});

test('buildSyncedPackingList không làm mất số khi dữ liệu cũ có nhiều dòng hơn số dòng PO cùng mã', () => {
    const legacyExtra = [
        { id: 1, material_id: 5, material_name: 'Vải A', n1: '20' },
        { id: 2, material_id: 5, material_name: 'Vải A', n1: '30' },
    ];
    const singleItem = [dupPoItems[0]];
    const rows = buildSyncedPackingList(legacyExtra, singleItem);
    strictEqual(rows.length, 1);
    strictEqual(rows[0].po_item_id, 101);
    strictEqual(rows[0].n1, '50');
});

test('findMatchingPOItem và buildMatrixReceiptItems gửi đúng po_item_id cho từng dòng trùng mã', () => {
    const rows = buildSyncedPackingList(undefined, dupPoItems);
    rows[0].n1_input = '50';
    rows[1].n1_input = '40';

    const matched2 = findMatchingPOItem(dupPoItems, rows[1]);
    strictEqual(matched2?.id, 102);

    const payload = buildMatrixReceiptItems(rows, dupPoItems, true);
    deepStrictEqual(
        payload.map((p) => ({ po_item_id: p.po_item_id, material_id: p.material_id, quantity: p.quantity })),
        [
            { po_item_id: 101, material_id: 5, quantity: 50 },
            { po_item_id: 102, material_id: 5, quantity: 40 },
        ],
    );
});

test('PO không trùng mã giữ nguyên kết quả như cũ', () => {
    const normalItems = [
        { id: 11, material_id: 5, material: { id: 5, name: 'Vải A' }, quantity: 100 },
        { id: 12, material_id: 6, material: { id: 6, name: 'Chỉ B' }, quantity: 200 },
    ];
    const saved = [
        { id: 90, material_id: 5, material_name: 'Vải A', n1: '60', n2: '40', po_form_code: 1 },
    ];
    const rows = buildSyncedPackingList(saved, normalItems);
    strictEqual(rows.length, 2);
    strictEqual(rows[0].id, 90);
    strictEqual(rows[0].po_item_id, 11);
    strictEqual(rows[0].n1, '60');
    strictEqual(rows[0].n2, '40');
    strictEqual(rows[1].po_item_id, 12);
    strictEqual(rows[1].quantity, 200);
});

test('getReceiptItemDeliveryInfo hiển thị số đặt theo từng po_item_id (có packing_list mới và cũ)', () => {
    const receiptWithNewPacking = {
        po_id: 10,
        purchase_order: {
            id: 10,
            items: dupPoItems,
            packing_list_details: [
                { po_item_id: 101, po_form_code: 1, material_id: 5, quantity: 50, n1: '50' },
                { po_item_id: 102, po_form_code: 2, material_id: 5, quantity: 80, n1: '80' },
            ],
        },
        items: [
            { id: 1, po_item_id: 101, material_id: 5, quantity: 50 },
            { id: 2, po_item_id: 102, material_id: 5, quantity: 80 },
        ],
    };

    const info1 = getReceiptItemDeliveryInfo(receiptWithNewPacking, receiptWithNewPacking.items[0], 0);
    const info2 = getReceiptItemDeliveryInfo(receiptWithNewPacking, receiptWithNewPacking.items[1], 1);
    strictEqual(info1.orderQty, 50);
    strictEqual(info2.orderQty, 80);

    // Dữ liệu packing_list cũ đã gộp thành 1 dòng 130 (không có po_item_id):
    // khi PO có nhiều dòng cùng mã, không dùng dòng gộp 130 cho từng dòng PNK mà lấy theo po_item_id.
    const receiptWithMergedLegacyPacking = {
        po_id: 10,
        purchase_order: {
            id: 10,
            items: dupPoItems,
            packing_list_details: [
                { po_form_code: 1, material_id: 5, material_name: 'Vải A', quantity: 130, n1: '130' },
            ],
        },
        items: [
            { id: 1, po_item_id: 101, material_id: 5, quantity: 50 },
            { id: 2, po_item_id: 102, material_id: 5, quantity: 80 },
        ],
    };

    const legacy1 = getReceiptItemDeliveryInfo(receiptWithMergedLegacyPacking, receiptWithMergedLegacyPacking.items[0], 0);
    const legacy2 = getReceiptItemDeliveryInfo(receiptWithMergedLegacyPacking, receiptWithMergedLegacyPacking.items[1], 1);
    strictEqual(legacy1.orderQty, 50);
    strictEqual(legacy2.orderQty, 80);
});

test('dòng PO được tạo lại với id mới: số đóng gói đã lưu theo id cũ không mất', () => {
    const rows = buildSyncedPackingList(
        [{ po_item_id: 1, material_id: 5, n1: '50' }, { po_item_id: 2, material_id: 5, n1: '80' }],
        [{ id: 11, material_id: 5, quantity: 50 }, { id: 12, material_id: 5, quantity: 80 }],
    );
    strictEqual(rows.map((r: any) => `${r.po_item_id}:${r.n1}`).join(), '11:50,12:80');
});

test('chỉ hiện đơn giá để phân biệt khi có nhiều dòng cùng tên', () => {
    strictEqual(duplicateLinePrice(dupPoItems, { po_item_id: 102 }), 12000);
    strictEqual(duplicateLinePrice([dupPoItems[0]], { po_item_id: 101 }), null);
});
