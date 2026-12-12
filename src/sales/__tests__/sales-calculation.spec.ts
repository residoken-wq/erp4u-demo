import { BadRequestException } from '@nestjs/common';
import { calculateOrderTotals } from '../sales-calculation.util';

describe('Sales Calculation Utility', () => {
  it('returns zeros for empty items', () => {
    const res = calculateOrderTotals({ items: [] });
    expect(res).toEqual({
      itemsSubtotal: 0,
      discountAmount: 0,
      taxableAmount: 0,
      vatAmount: 0,
      shippingFee: 0,
      totalAmount: 0,
    });
  });

  it('calculates itemsSubtotal correctly', () => {
    const res = calculateOrderTotals({
      items: [
        { quantity: 2, unit_price: 150000 },
        { quantity: 3, unit_price: 200000 },
      ],
    });
    expect(res.itemsSubtotal).toBe(900000);
    expect(res.totalAmount).toBe(900000);
  });

  it('calculates discount from discount_rate if discount_amount is 0', () => {
    const res = calculateOrderTotals({
      items: [{ quantity: 1, unit_price: 1000000 }],
      discount_rate: 10,
    });
    expect(res.itemsSubtotal).toBe(1000000);
    expect(res.discountAmount).toBe(100000);
    expect(res.taxableAmount).toBe(900000);
    expect(res.totalAmount).toBe(900000);
  });

  it('prioritizes explicit discount_amount over discount_rate', () => {
    const res = calculateOrderTotals({
      items: [{ quantity: 1, unit_price: 1000000 }],
      discount_rate: 10,
      discount_amount: 150000,
    });
    expect(res.discountAmount).toBe(150000);
    expect(res.taxableAmount).toBe(850000);
  });

  it('rejects discount amount greater than items subtotal with BadRequestException', () => {
    expect(() =>
      calculateOrderTotals({
        items: [{ quantity: 1, unit_price: 100000 }],
        discount_amount: 500000,
      }),
    ).toThrow(BadRequestException);
  });

  it('rejects non-positive quantity, negative unit_price, invalid vat_rate, negative shipping_fee, and negative discount', () => {
    expect(() =>
      calculateOrderTotals({ items: [{ quantity: 0, unit_price: 10000 }] }),
    ).toThrow(BadRequestException);
    expect(() =>
      calculateOrderTotals({ items: [{ quantity: -2, unit_price: 10000 }] }),
    ).toThrow(BadRequestException);
    expect(() =>
      calculateOrderTotals({ items: [{ quantity: 1, unit_price: -5000 }] }),
    ).toThrow(BadRequestException);
    expect(() =>
      calculateOrderTotals({ items: [{ quantity: 1, unit_price: 10000 }], vat_rate: -1 }),
    ).toThrow(BadRequestException);
    expect(() =>
      calculateOrderTotals({ items: [{ quantity: 1, unit_price: 10000 }], vat_rate: 101 }),
    ).toThrow(BadRequestException);
    expect(() =>
      calculateOrderTotals({ items: [{ quantity: 1, unit_price: 10000 }], shipping_fee: -1000 }),
    ).toThrow(BadRequestException);
    expect(() =>
      calculateOrderTotals({ items: [{ quantity: 1, unit_price: 10000 }], discount_amount: -100 }),
    ).toThrow(BadRequestException);
    expect(() =>
      calculateOrderTotals({ items: [{ quantity: 1, unit_price: 10000 }], discount_rate: -5 }),
    ).toThrow(BadRequestException);
  });

  it('calculates VAT on taxable amount and rounds to integer VND', () => {
    const res = calculateOrderTotals({
      items: [{ quantity: 1, unit_price: 1000000 }],
      discount_rate: 10, // discount 100,000 -> taxable 900,000
      vat_rate: 8, // 8% of 900,000 = 72,000
      shipping_fee: 30000,
    });
    expect(res.itemsSubtotal).toBe(1000000);
    expect(res.discountAmount).toBe(100000);
    expect(res.taxableAmount).toBe(900000);
    expect(res.vatAmount).toBe(72000);
    expect(res.shippingFee).toBe(30000);
    expect(res.totalAmount).toBe(1002000);
  });

  it('properly rounds fractional VAT amounts', () => {
    const res = calculateOrderTotals({
      items: [{ quantity: 3, unit_price: 33333 }], // subtotal = 99999
      vat_rate: 8, // 99999 * 0.08 = 7999.92 -> 8000
    });
    expect(res.itemsSubtotal).toBe(99999);
    expect(res.vatAmount).toBe(8000);
    expect(res.totalAmount).toBe(107999);
  });
});
