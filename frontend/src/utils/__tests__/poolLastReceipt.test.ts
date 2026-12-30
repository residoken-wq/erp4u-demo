import { strictEqual } from 'node:assert';
import { test } from 'node:test';
import { getReceiptCustomerName, getReceiptItemDeliveryInfo } from '../receiptQuantity.ts';

test('4. Phiếu chờ nhập của PO gộp ưu tiên item.po_item khớp ID khi không có packing, không lấy nhầm SL giao', () => {
    const receipt = {
        id: 1,
        po_id: 30,
        purchase_order: {
            id: 30,
            type: 'POOLED',
            items: [],
            packing_list_details: [],
        },
        items: [
            {
                id: 501,
                po_item_id: 101,
                material_id: 10,
                material: { id: 10, code: 'NPL-01', name: 'Vải Demo' },
                quantity: 3,
                po_item: { id: 101, po_id: 11, material_id: 10, quantity: 10 },
            },
        ],
    };

    const info = getReceiptItemDeliveryInfo(receipt, receipt.items[0], 0, []);
    strictEqual(info.orderQty, 10);
    strictEqual(info.deliveryQty, 3);
    strictEqual(info.normQty, 10);
});

test('4b. Hai dòng PO con cùng mã dùng chung packing tổng ở PO gộp vẫn lấy đúng SL đặt từng dòng', () => {
    const receipt = {
        id: 2,
        po_id: 30,
        purchase_order: {
            id: 30,
            type: 'POOLED',
            items: [],
            child_pos: [
                { id: 11, items: [{ id: 101, material_id: 10, quantity: 10 }] },
                { id: 12, items: [{ id: 102, material_id: 10, quantity: 15 }] },
            ],
            packing_list_details: [
                { material_id: 10, material_name: 'Vải Demo', quantity: 25 },
            ],
        },
        items: [
            {
                id: 501,
                po_item_id: 101,
                material_id: 10,
                material: { id: 10, code: 'NPL-01', name: 'Vải Demo' },
                quantity: 4,
                po_item: { id: 101, po_id: 11, material_id: 10, quantity: 10 },
            },
        ],
    };

    const info = getReceiptItemDeliveryInfo(receipt, receipt.items[0], 0, []);
    strictEqual(info.orderQty, 10);
    strictEqual(info.deliveryQty, 4);
});

test('5. Tên khách trên phiếu chờ nhập của PO gộp chỉ lấy qua PO con của các dòng thực có trên phiếu', () => {
    const receipt = {
        id: 3,
        po_id: 30,
        purchase_order: {
            id: 30,
            type: 'POOLED',
            pfo: null,
            child_pos: [
                {
                    id: 11,
                    items: [{ id: 101 }],
                    pfo: { sales_order: { customer: { name: 'Khách hàng Demo A' } } },
                },
                {
                    id: 12,
                    items: [{ id: 102 }],
                    pfo: { sales_order: { customer: { name: 'Khách hàng Demo B' } } },
                },
            ],
        },
        items: [
            {
                id: 501,
                po_item_id: 101,
                po_item: {
                    id: 101,
                    purchase_order: {
                        id: 11,
                        pfo: { sales_order: { customer: { name: 'Khách hàng Demo A' } } },
                    },
                },
            },
        ],
    };

    strictEqual(getReceiptCustomerName(receipt, []), 'Khách hàng Demo A');

    // Khi item.po_item không lồng purchase_order nhưng child_pos có items + pfo
    const receiptViaChildPos = {
        ...receipt,
        items: [{ id: 501, po_item_id: 101, po_item: { id: 101 } }],
    };
    strictEqual(getReceiptCustomerName(receiptViaChildPos, []), 'Khách hàng Demo A');
});
