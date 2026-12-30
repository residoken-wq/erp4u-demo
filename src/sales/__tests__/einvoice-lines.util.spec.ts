import { calculateOrderTotals } from '../sales-calculation.util';
import { assertWholeOrderTotalMatches, buildEInvoiceLines, EInvoiceValidationException } from '../einvoice-lines.util';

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

  it('có chiết khấu số tiền, không phí ship; lệch làm tròn VAT chia từng 1đ qua các dòng', () => {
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
    // Mục 7: chênh lệch −2đ chia từng 1đ cho hai dòng đứng đầu (trước đây dồn hết −2đ vào dòng 1)
    expect(goodsLines.map((l) => l.vatAmount)).toEqual([333, 333, 334]);
    expect(goodsLines[0].amount).toBe(goodsLines[0].total + goodsLines[0].vatAmount);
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

describe('buildEInvoiceLines: làm tròn và đối chiếu tổng đơn đã lưu', () => {
  it('hàng tặng 0 đồng ở dòng cuối: chênh lệch VAT dồn vào dòng có Total lớn nhất, không dòng nào VAT âm', () => {
    const order = {
      vat_rate: 10,
      discount_amount: 1,
      items: [goods('SKU-T01', 1, 3335), goods('SKU-T02', 1, 3335), goods('SKU-T03', 1, 3336), goods('SKU-GIFT', 1, 0)],
    };
    const calc = calculateOrderTotals(order);
    const res = buildEInvoiceLines(order, order.items, { includeOrderAdjustments: true });

    expect(res.grandTotal).toBe(calc.totalAmount);
    const gift = res.lines.find((l) => l.sku === 'SKU-GIFT')!;
    expect(gift).toMatchObject({ total: 0, vatAmount: 0, amount: 0 });
    expect(res.lines.every((l) => l.vatAmount >= 0)).toBe(true);
    const adjusted = res.lines.find((l) => l.kind === 'GOODS' && l.vatAmount !== Math.round(l.total * 0.1));
    expect(adjusted?.sku).toBe('SKU-T03');
  });

  it('SL/giá thập phân: tiền hàng dồn chênh lệch làm tròn để khớp tổng đơn đã lưu', () => {
    const order = {
      vat_rate: 10,
      items: [goods('SKU-T01', 1.5, 33333.33), goods('SKU-T02', 1.5, 33333.33), goods('SKU-T03', 1.5, 33333.33)],
    };
    const calc = calculateOrderTotals(order);
    const res = buildEInvoiceLines(order, order.items, { includeOrderAdjustments: true });

    expect(res.totalAmount).toBe(calc.itemsSubtotal);
    expect(res.grandTotal).toBe(calc.totalAmount);
    expect(() => assertWholeOrderTotalMatches({ ...order, total_amount: calc.totalAmount }, res)).not.toThrow();
  });

  it('chặn khi tổng đơn đã lưu khác tổng hoá đơn tính lại, bỏ qua khi đơn chưa có total_amount', () => {
    const order = { vat_rate: 10, discount_amount: 1000, shipping_fee: 500, items: [goods('SKU-T01', 2, 5000)] };
    const res = buildEInvoiceLines(order, order.items, { includeOrderAdjustments: true });
    expect(res.grandTotal).toBe(10400);

    expect(() => assertWholeOrderTotalMatches({ ...order, total_amount: '10400.00' }, res)).not.toThrow();
    expect(() => assertWholeOrderTotalMatches({ ...order, total_amount: null }, res)).not.toThrow();
    expect(() => assertWholeOrderTotalMatches({ ...order, total_amount: 10401 }, res)).toThrow(EInvoiceValidationException);
  });
});

describe('MONEY mục 7: chia phần bù thuế từng 1 đồng, không thuế âm', () => {
  it('5 dòng 1 × 5đ VAT 10%: thuế 0,0,1,1,1, tổng 28đ, không dòng âm', () => {
    const order = { vat_rate: 10, items: Array.from({ length: 5 }, (_, i) => goods(`SKU-N0${i + 1}`, 1, 5)) };
    const res = buildEInvoiceLines(order, order.items, { includeOrderAdjustments: true });
    expect(res.lines.map((l) => l.vatAmount)).toEqual([0, 0, 1, 1, 1]);
    expect(res.grandTotal).toBe(calculateOrderTotals(order).totalAmount);
    expect(res.grandTotal).toBe(28);
  });

  it('ca lẻ khác: 3 dòng 1 × 14đ VAT 8%, không dòng âm, tổng khớp đơn', () => {
    const order = { vat_rate: 8, items: [goods('SKU-N01', 1, 14), goods('SKU-N02', 1, 14), goods('SKU-N03', 1, 14)] };
    const res = buildEInvoiceLines(order, order.items, { includeOrderAdjustments: true });
    expect(res.lines.every((l) => l.vatAmount >= 0)).toBe(true);
    expect(res.grandTotal).toBe(calculateOrderTotals(order).totalAmount);
  });

  it('số chẵn không đổi: không cần bù thì thuế từng dòng giữ nguyên', () => {
    const order = { vat_rate: 10, items: [goods('SKU-N01', 2, 15000), goods('SKU-N02', 1, 7000)] };
    const res = buildEInvoiceLines(order, order.items, { includeOrderAdjustments: true });
    expect(res.lines.map((l) => l.vatAmount)).toEqual([3000, 700]);
  });
});

describe('MONEY mục 6: hoá đơn từng phần cuối bù về đúng tổng đơn', () => {
  const order = { vat_rate: 10, total_amount: 22011, items: [goods('SKU-P01', 1, 10005), goods('SKU-P02', 1, 10005)] };

  it('ví dụ tài liệu: 11.006 + 11.005 = 22.011', () => {
    const first = buildEInvoiceLines(order, [order.items[0]], { includeOrderAdjustments: false });
    expect(first.grandTotal).toBe(11006);
    const last = buildEInvoiceLines(order, [order.items[1]], {
      includeOrderAdjustments: false,
      finalPartial: { orderTotal: 22011, priorGrandTotal: first.grandTotal },
    });
    expect(last.grandTotal).toBe(11005);
    expect(first.grandTotal + last.grandTotal).toBe(22011);
  });

  it('ca lẻ khác: 3 dòng 1 × 5đ VAT 10%, hoá đơn 1 dòng + hoá đơn 2 dòng cuối', () => {
    const o = { vat_rate: 10, total_amount: 17, items: [goods('S1', 1, 5), goods('S2', 1, 5), goods('S3', 1, 5)] };
    const first = buildEInvoiceLines(o, [o.items[0]], { includeOrderAdjustments: false });
    const last = buildEInvoiceLines(o, [o.items[1], o.items[2]], {
      includeOrderAdjustments: false,
      finalPartial: { orderTotal: 17, priorGrandTotal: first.grandTotal },
    });
    expect(first.grandTotal + last.grandTotal).toBe(17);
    expect(last.lines.every((l) => l.vatAmount >= 0)).toBe(true);
  });

  it('số chẵn không đổi và không có finalPartial giữ cách cũ', () => {
    const o = { vat_rate: 10, total_amount: 22000, items: [goods('S1', 1, 10000), goods('S2', 1, 10000)] };
    const first = buildEInvoiceLines(o, [o.items[0]], { includeOrderAdjustments: false });
    const last = buildEInvoiceLines(o, [o.items[1]], {
      includeOrderAdjustments: false,
      finalPartial: { orderTotal: 22000, priorGrandTotal: first.grandTotal },
    });
    expect(last.grandTotal).toBe(11000);
    expect(buildEInvoiceLines(order, [order.items[1]], { includeOrderAdjustments: false }).grandTotal).toBe(11006);
  });
});
