import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildInvoiceDraftItems } from '../invoiceDraft.ts';

describe('buildInvoiceDraftItems', () => {
  const duplicateSkuOrder = [
    { id: 101, sku: 'SP-A', quantity: 5, unit_price: 100000, vat_content: 'SP A dòng 1', unit: 'Cái' },
    { id: 102, sku: 'SP-A', quantity: 3, unit_price: 80000, vat_content: 'SP A dòng 2', unit: 'Cái' },
  ];

  it('rót lần lượt theo thứ tự dòng khi hoá đơn cũ chỉ có SKU (đơn 5+3, đã xuất 2 → còn 3 và 3)', () => {
    const draft = buildInvoiceDraftItems(duplicateSkuOrder, [
      { invoiceStatus: 1, items: [{ sku: 'SP-A', quantity: 2 }] },
    ]);

    assert.equal(draft[0].already_invoiced_quantity, 2);
    assert.equal(draft[0].remaining_quantity, 3);
    assert.equal(draft[0].quantity, 3);
    assert.equal(draft[0].total, 300000);

    assert.equal(draft[1].already_invoiced_quantity, 0);
    assert.equal(draft[1].remaining_quantity, 3);
    assert.equal(draft[1].quantity, 3);
    assert.equal(draft[1].total, 240000);
  });

  it('rót sang dòng thứ 2 khi vượt dòng 1 (đơn 5+3, đã xuất 6 → còn 0 và 2)', () => {
    const draft = buildInvoiceDraftItems(duplicateSkuOrder, [
      { invoiceStatus: 0, items: [{ sku: 'SP-A', quantity: 4 }] },
      { invoiceStatus: 1, items: [{ sku: 'SP-A', quantity: 2 }] },
    ]);

    assert.equal(draft[0].already_invoiced_quantity, 5);
    assert.equal(draft[0].remaining_quantity, 0);
    assert.equal(draft[0].quantity, 0);

    assert.equal(draft[1].already_invoiced_quantity, 1);
    assert.equal(draft[1].remaining_quantity, 2);
    assert.equal(draft[1].quantity, 2);
  });

  it('ưu tiên khớp theo id dòng khi hoá đơn cũ có id dòng', () => {
    const draft = buildInvoiceDraftItems(duplicateSkuOrder, [
      { invoiceStatus: 1, items: [{ id: 102, sku: 'SP-A', quantity: 2 }] },
    ]);

    assert.equal(draft[0].already_invoiced_quantity, 0);
    assert.equal(draft[0].remaining_quantity, 5);
    assert.equal(draft[0].quantity, 5);

    assert.equal(draft[1].already_invoiced_quantity, 2);
    assert.equal(draft[1].remaining_quantity, 1);
    assert.equal(draft[1].quantity, 1);
  });

  it('id trùng nhưng khác mã hàng thì khớp theo mã hàng', () => {
    const draft = buildInvoiceDraftItems(
      [{ id: 1, sku: 'SP-A', quantity: 5 }, { id: 2, sku: 'SP-B', quantity: 3 }],
      [{ invoiceStatus: 1, items: [{ id: 1, sku: 'SP-B', quantity: 2 }] }],
    );
    assert.deepEqual(draft.map(d => d.remaining_quantity), [5, 1]);
  });

  it('kết hợp hoá đơn có id dòng với hoá đơn cũ chỉ có SKU', () => {
    const draft = buildInvoiceDraftItems(duplicateSkuOrder, [
      { invoiceStatus: 1, items: [{ id: 102, sku: 'SP-A', quantity: 2 }] },
      { invoiceStatus: 1, items: [{ sku: 'SP-A', quantity: 3 }] },
    ]);

    assert.equal(draft[0].already_invoiced_quantity, 3);
    assert.equal(draft[0].remaining_quantity, 2);
    assert.equal(draft[1].already_invoiced_quantity, 2);
    assert.equal(draft[1].remaining_quantity, 1);
  });

  it('bỏ qua hoá đơn đã huỷ (invoiceStatus = 5) và các dòng phụ phí/chiết khấu', () => {
    const draft = buildInvoiceDraftItems(duplicateSkuOrder, [
      { invoiceStatus: 5, items: [{ sku: 'SP-A', quantity: 5 }] },
      { invoiceStatus: 1, items: [{ kind: 'SHIPPING', sku: '', productName: 'Phí vận chuyển', quantity: 1 }] },
    ]);

    assert.equal(draft[0].already_invoiced_quantity, 0);
    assert.equal(draft[0].remaining_quantity, 5);
    assert.equal(draft[1].already_invoiced_quantity, 0);
    assert.equal(draft[1].remaining_quantity, 3);
  });

  it('xử lý hoá đơn cũ không có mảng items (coi như đã xuất hết từng dòng đơn)', () => {
    const draft = buildInvoiceDraftItems(duplicateSkuOrder, [
      { invoiceStatus: 1, items: [] },
    ]);

    assert.equal(draft[0].already_invoiced_quantity, 5);
    assert.equal(draft[0].remaining_quantity, 0);
    assert.equal(draft[1].already_invoiced_quantity, 3);
    assert.equal(draft[1].remaining_quantity, 0);
  });
});
