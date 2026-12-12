import { calculateOrderTotals } from './sales-calculation.util';

/**
 * Dựng các dòng hoá đơn điện tử sao cho tổng hoá đơn khớp tổng đơn bán.
 *
 * - Dòng hàng: Total = round(SL × đơn giá) − chiết khấu dòng (discount_amount hoặc discount_rate %).
 * - Thuế suất: item.vat_rate nếu có, ngược lại thuế suất của đơn. Hỗ trợ nhiều thuế suất.
 * - Chiết khấu tổng đơn: phân bổ theo tỷ trọng tiền hàng của từng nhóm thuế suất, mỗi nhóm một
 *   dòng "Chiết khấu thương mại" (Feature = 3) mang số dương, được trừ khỏi tổng.
 * - Phí vận chuyển: một dòng dịch vụ riêng. Phí trên đơn đã gồm VAT theo thuế suất của đơn
 *   (đơn bán cộng phí ship sau VAT), nên tách ngược: tiền trước thuế = round(phí × 100 / (100 + VAT)).
 * - Làm tròn đến đồng; nếu tổng dòng lệch so với số trên đơn thì dồn chênh lệch vào dòng hàng cuối.
 */

export const EINVOICE_FEATURE_GOODS = 1;
export const EINVOICE_FEATURE_DISCOUNT = 3;

export interface EInvoiceSourceItem {
  sku?: string;
  code?: string;
  productName?: string;
  vat_content?: string;
  unit?: string;
  quantity?: number | string;
  unit_price?: number | string;
  price?: number | string;
  discount_amount?: number | string | null;
  discount_rate?: number | string | null;
  vat_rate?: number | string | null;
  product?: { name?: string; unit?: string; sku?: string } | null;
}

export interface EInvoiceOrderInput {
  vat_rate?: number | string | null;
  discount_rate?: number | string | null;
  discount_amount?: number | string | null;
  shipping_fee?: number | string | null;
}

export interface EInvoiceLine {
  no: number;
  feature: number;
  sku: string;
  productName: string;
  unit: string;
  quantity: number;
  unit_price: number;
  total: number;
  vatRate: number;
  vatAmount: number;
  amount: number;
  kind: 'GOODS' | 'DISCOUNT' | 'SHIPPING';
}

export interface EInvoiceLinesResult {
  lines: EInvoiceLine[];
  totalAmount: number;
  totalVatAmount: number;
  grandTotal: number;
  /** Thuế suất chung nếu mọi dòng cùng thuế suất, ngược lại null. */
  uniformVatRate: number | null;
  /** Tổng đơn bán dùng để đối chiếu (chỉ có khi xuất cả đơn và một thuế suất). */
  expectedGrandTotal: number | null;
}

export const SHIPPING_LINE_NAME = 'Phí vận chuyển';
export const DISCOUNT_LINE_NAME = 'Chiết khấu thương mại';

const toNum = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const vatOf = (net: number, rate: number) => (rate > 0 ? Math.round((net * rate) / 100) : 0);

export function buildEInvoiceLines(
  order: EInvoiceOrderInput,
  items: EInvoiceSourceItem[],
  options: { includeOrderAdjustments: boolean },
): EInvoiceLinesResult {
  const orderVat = toNum(order.vat_rate);
  const lines: EInvoiceLine[] = [];

  // 1. Dòng hàng (đã trừ chiết khấu dòng)
  for (const item of items || []) {
    const sku = String(item.sku || item.code || item.product?.sku || '');
    const qty = toNum(item.quantity);
    const price = toNum(item.unit_price !== undefined ? item.unit_price : item.price);
    const gross = Math.round(qty * price);
    let lineDiscount = toNum(item.discount_amount);
    if (lineDiscount <= 0 && toNum(item.discount_rate) > 0) {
      lineDiscount = (gross * toNum(item.discount_rate)) / 100;
    }
    lineDiscount = Math.min(Math.max(Math.round(lineDiscount), 0), gross);
    const total = gross - lineDiscount;
    const rate = item.vat_rate !== undefined && item.vat_rate !== null && item.vat_rate !== ''
      ? toNum(item.vat_rate)
      : orderVat;
    const vatAmount = vatOf(total, rate);
    lines.push({
      no: 0,
      feature: EINVOICE_FEATURE_GOODS,
      sku,
      productName: item.vat_content || item.productName || item.product?.name || sku || 'Sản phẩm',
      unit: (item.unit && String(item.unit).trim()) || item.product?.unit || 'Cái',
      quantity: qty,
      unit_price: price,
      total,
      vatRate: rate,
      vatAmount,
      amount: total + vatAmount,
      kind: 'GOODS',
    });
  }

  const goodsLines = lines.slice();
  let expectedGrandTotal: number | null = null;

  if (options.includeOrderAdjustments && goodsLines.length > 0) {
    // 2. Chiết khấu tổng đơn, phân bổ theo nhóm thuế suất
    const goodsNet = goodsLines.reduce((s, l) => s + l.total, 0);
    let orderDiscount = toNum(order.discount_amount);
    if (orderDiscount <= 0 && toNum(order.discount_rate) > 0) {
      orderDiscount = (goodsNet * toNum(order.discount_rate)) / 100;
    }
    orderDiscount = Math.min(Math.max(Math.round(orderDiscount), 0), goodsNet);

    if (orderDiscount > 0 && goodsNet > 0) {
      const rates = [...new Set(goodsLines.map((l) => l.vatRate))].sort((a, b) => a - b);
      let allocated = 0;
      rates.forEach((rate, idx) => {
        const groupNet = goodsLines.filter((l) => l.vatRate === rate).reduce((s, l) => s + l.total, 0);
        const share = idx === rates.length - 1
          ? orderDiscount - allocated
          : Math.round((orderDiscount * groupNet) / goodsNet);
        allocated += share;
        if (share <= 0) return;
        const vatAmount = vatOf(share, rate);
        lines.push({
          no: 0,
          feature: EINVOICE_FEATURE_DISCOUNT,
          sku: '',
          productName: rates.length > 1 ? `${DISCOUNT_LINE_NAME} (VAT ${rate}%)` : DISCOUNT_LINE_NAME,
          unit: '',
          quantity: 0,
          unit_price: 0,
          total: share,
          vatRate: rate,
          vatAmount,
          amount: share + vatAmount,
          kind: 'DISCOUNT',
        });
      });
    }

    // 3. Phí vận chuyển: dòng dịch vụ riêng, phí đã gồm VAT theo thuế suất của đơn
    const shippingGross = Math.max(Math.round(toNum(order.shipping_fee)), 0);
    if (shippingGross > 0) {
      const net = orderVat > 0 ? Math.round((shippingGross * 100) / (100 + orderVat)) : shippingGross;
      lines.push({
        no: 0,
        feature: EINVOICE_FEATURE_GOODS,
        sku: 'SHIPPING',
        productName: SHIPPING_LINE_NAME,
        unit: 'Lần',
        quantity: 1,
        unit_price: net,
        total: net,
        vatRate: orderVat,
        vatAmount: shippingGross - net,
        amount: shippingGross,
        kind: 'SHIPPING',
      });
    }

    // 4. Đối chiếu với tổng đơn khi chỉ có một thuế suất bằng thuế suất của đơn
    const singleRate = goodsLines.every((l) => l.vatRate === orderVat);
    if (singleRate) {
      const calc = calculateOrderTotals({
        items: [{ quantity: 1, unit_price: goodsNet }],
        discount_amount: orderDiscount,
        vat_rate: orderVat,
        shipping_fee: shippingGross,
      });
      expectedGrandTotal = calc.totalAmount;
      const signed = (l: EInvoiceLine) => (l.kind === 'DISCOUNT' ? -1 : 1);
      const vatSum = lines.reduce((s, l) => s + signed(l) * l.vatAmount, 0);
      const vatTarget = calc.vatAmount + lines.filter((l) => l.kind === 'SHIPPING').reduce((s, l) => s + l.vatAmount, 0);
      const diff = vatTarget - vatSum;
      if (diff !== 0) {
        const last = goodsLines[goodsLines.length - 1];
        last.vatAmount += diff;
        last.amount = last.total + last.vatAmount;
      }
    }
  }

  lines.forEach((l, idx) => { l.no = idx + 1; });
  const sign = (l: EInvoiceLine) => (l.kind === 'DISCOUNT' ? -1 : 1);
  const totalAmount = lines.reduce((s, l) => s + sign(l) * l.total, 0);
  const totalVatAmount = lines.reduce((s, l) => s + sign(l) * l.vatAmount, 0);
  const rateSet = new Set(lines.map((l) => l.vatRate));
  return {
    lines,
    totalAmount,
    totalVatAmount,
    grandTotal: totalAmount + totalVatAmount,
    uniformVatRate: rateSet.size === 1 ? [...rateSet][0] : (rateSet.size === 0 ? orderVat : null),
    expectedGrandTotal,
  };
}
