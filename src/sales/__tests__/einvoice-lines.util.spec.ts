import { calculateOrderTotals } from '../sales-calculation.util';
import { buildEInvoiceLines } from '../einvoice-lines.util';

const goods = (sku: string, quantity: number, unit_price: number, extra: Record<string, unknown> = {}) => ({
  sku,
  quantity,
  unit_price,
  ...extra,
});

describe('buildEInvoiceLines (EINV-MATCH)', () => {
  it('không chiết khấu, không phí ship: chỉ có dòng hàng, tổng khớp đơn', () => {
    const order = { vat_rate: 10, items: [goods('SKU-T01', 2, 15000), goods('SKU-T02', 1, 7000)] };
    const res = buildEInvoiceLines(order, order.items, { includeOrderAdjustments: true });
    const calc = calculateOrderTotals(order);
    expect(res.lines.map((l) => l.kind)).toEqual(['GOODS', 'GOODS']);
    expect(res.grandTotal).toBe(calc.totalAmount);
    expect(res.expectedGrandTotal).toBe(calc.totalAmount);
    expect(res.uniformVatRate).toBe(10);
  });

  it('có chiết khấu tổng đơn (%) và phí ship: thêm dòng chiết khấu + dòng dịch vụ vận chuyển, tổng khớp đơn', () => {
    const order = {
      vat_rate: 8,
      discount_rate: 7,
      shipping_fee: 33000,
      items: [goods('SKU-T01', 3, 33333), goods('SKU-T02', 7, 1429)],
    };
    const calc = calculateOrderTotals(order);
    const res = buildEInvoiceLines({ ...order, discount_amount: calc.discountAmount }, order.items, {
      includeOrderAdjustments: true,
    });
    const discount = res.lines.find((l) => l.kind === 'DISCOUNT')!;
    const shipping = res.lines.find((l) => l.kind === 'SHIPPING')!;
    expect(discount).toMatchObject({ feature: 3, total: calc.discountAmount, vatRate: 8 });
    expect(shipping).toMatchObject({ feature: 1, amount: 33000, vatRate: 8, productName: 'Phí vận chuyển' });
    expect(shipping.total + shipping.vatAmount).toBe(33000);
    expect(res.grandTotal).toBe(calc.totalAmount);
    expect(res.lines.every((l) => Number.isInteger(l.total) && Number.isInteger(l.vatAmount))).toBe(true);
  });

  it('có chiết khấu số tiền, không phí ship; lệch làm tròn VAT dồn vào dòng hàng cuối', () => {
    // 3 dòng 3.333đ: VAT từng dòng làm tròn 333 → 999, còn VAT trên tổng sau chiết khấu khác
    const order = {
      vat_rate: 10,
      discount_amount: 1,
      items: [goods('SKU-T01', 1, 3335), goods('SKU-T02', 1, 3335), goods('SKU-T03', 1, 3335)],
    };
    const calc = calculateOrderTotals(order);
    const res = buildEInvoiceLines(order, order.items, { includeOrderAdjustments: true });
    expect(res.grandTotal).toBe(calc.totalAmount);
    expect(res.totalVatAmount).toBe(calc.vatAmount);
    const goodsLines = res.lines.filter((l) => l.kind === 'GOODS');
    expect(goodsLines[0].vatAmount).toBe(334);
    expect(goodsLines[2].vatAmount).not.toBe(goodsLines[0].vatAmount);
    expect(goodsLines[2].amount).toBe(goodsLines[2].total + goodsLines[2].vatAmount);
  });

  it('không chiết khấu, có phí ship với VAT 0%: phí ship giữ nguyên, không tách thuế', () => {
    const order = { vat_rate: 0, shipping_fee: 25000, items: [goods('SKU-T01', 1, 100000)] };
    const res = buildEInvoiceLines(order, order.items, { includeOrderAdjustments: true });
    expect(res.lines.find((l) => l.kind === 'SHIPPING')).toMatchObject({ total: 25000, vatAmount: 0 });
    expect(res.grandTotal).toBe(calculateOrderTotals(order).totalAmount);
  });

  it('chiết khấu dòng (số tiền hoặc %) trừ vào thành tiền từng dòng', () => {
    const items = [
      goods('SKU-T01', 2, 50000, { discount_amount: 10000 }),
      goods('SKU-T02', 4, 25000, { discount_rate: 5 }),
    ];
    const res = buildEInvoiceLines({ vat_rate: 10 }, items, { includeOrderAdjustments: false });
    expect(res.lines.map((l) => l.total)).toEqual([90000, 95000]);
    expect(res.totalVatAmount).toBe(18500);
    expect(res.grandTotal).toBe(203500);
  });

  it('nhiều thuế suất: chiết khấu tổng đơn phân bổ theo nhóm thuế suất, không ghi VATRate chung', () => {
    const items = [
      goods('SKU-T01', 1, 60000, { vat_rate: 10 }),
      goods('SKU-T02', 1, 40000, { vat_rate: 5 }),
    ];
    const res = buildEInvoiceLines({ vat_rate: 10, discount_amount: 10000, shipping_fee: 0 }, items, {
      includeOrderAdjustments: true,
    });
    const discounts = res.lines.filter((l) => l.kind === 'DISCOUNT');
    expect(discounts.map((d) => [d.vatRate, d.total])).toEqual([[5, 4000], [10, 6000]]);
    expect(res.totalAmount).toBe(90000);
    expect(res.totalVatAmount).toBe(6000 - 600 + 2000 - 200);
    expect(res.uniformVatRate).toBeNull();
    expect(res.expectedGrandTotal).toBeNull();
  });

  it('xuất một phần (không gồm điều chỉnh đơn) bỏ qua chiết khấu tổng đơn và phí ship', () => {
    const res = buildEInvoiceLines(
      { vat_rate: 10, discount_amount: 5000, shipping_fee: 30000 },
      [goods('SKU-T01', 1, 50000)],
      { includeOrderAdjustments: false },
    );
    expect(res.lines).toHaveLength(1);
    expect(res.grandTotal).toBe(55000);
  });
});
