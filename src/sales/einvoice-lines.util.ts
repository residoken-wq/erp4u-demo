import { BadRequestException } from '@nestjs/common';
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
 * - Làm tròn đến đồng. Khi xuất cả đơn:
 *   + tiền hàng của đơn là round(Σ SL × giá) còn dòng hoá đơn là round(SL × giá) từng dòng; chênh lệch
 *     (chỉ xảy ra với SL/giá thập phân) được dồn vào dòng hàng có Total lớn nhất;
 *   + chênh lệch VAT do làm tròn từng dòng được dồn vào dòng hàng có Total dương lớn nhất cùng thuế
 *     suất của đơn, không bao giờ dồn vào dòng 0 đồng (hàng tặng).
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
  total_amount?: number | string | null;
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

/** Dòng có Total lớn nhất; khi bằng nhau lấy dòng đứng trước. */
const largestLine = (lines: EInvoiceLine[]): EInvoiceLine | undefined =>
  lines.reduce<EInvoiceLine | undefined>((best, l) => (!best || l.total > best.total ? l : best), undefined);

/**
 * Chia `diff` đồng (có dấu) vào tiền thuế các dòng, mỗi lượt 1 đồng, ưu tiên dòng Total lớn hơn
 * (bằng nhau thì dòng đứng trước). Diff âm không bao giờ đưa vatAmount của dòng nào xuống dưới 0.
 * Phần không chia được (hết dòng còn thuế để trừ) giữ nguyên để bước đối chiếu tổng báo lỗi.
 */
function spreadVatDiff(targets: EInvoiceLine[], diff: number): void {
  if (diff === 0 || targets.length === 0) return;
  const ordered = targets
    .map((l, i) => ({ l, i }))
    .sort((a, b) => b.l.total - a.l.total || a.i - b.i)
    .map((x) => x.l);
  const step = diff > 0 ? 1 : -1;
  let left = Math.abs(diff);
  while (left > 0) {
    let moved = false;
    for (const l of ordered) {
      if (left === 0) break;
      if (step < 0 && l.vatAmount <= 0) continue;
      l.vatAmount += step;
      l.amount = l.total + l.vatAmount;
      left -= 1;
      moved = true;
    }
    if (!moved) break;
  }
}

export function buildEInvoiceLines(
  order: EInvoiceOrderInput,
  items: EInvoiceSourceItem[],
  options: {
    includeOrderAdjustments: boolean;
    /** Hoá đơn từng phần cuối của đơn: tổng các hoá đơn trước + hoá đơn này phải bằng orderTotal. */
    finalPartial?: { orderTotal: number; priorGrandTotal: number };
  },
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
    // 1b. Tiền hàng của đơn làm tròn trên tổng (calculateOrderTotals), dòng hoá đơn làm tròn từng dòng.
    //     Khi không có chiết khấu dòng, dồn chênh lệch vào dòng có Total lớn nhất để khớp số đã lưu.
    const hasLineDiscount = goodsLines.some((l) => l.total !== Math.round(l.quantity * l.unit_price));
    if (!hasLineDiscount) {
      const rawGoods = Math.round(goodsLines.reduce((s, l) => s + l.quantity * l.unit_price, 0));
      const goodsDiff = rawGoods - goodsLines.reduce((s, l) => s + l.total, 0);
      const target = largestLine(goodsLines);
      if (goodsDiff !== 0 && target && target.total + goodsDiff >= 0) {
        target.total += goodsDiff;
        target.vatAmount = vatOf(target.total, target.vatRate);
        target.amount = target.total + target.vatAmount;
      }
    }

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
      // Chia chênh lệch từng 1 đồng qua các dòng hàng Total dương cùng thuế suất của đơn
      // (không dồn vào hàng tặng 0 đồng, không làm tiền thuế dòng nào âm)
      spreadVatDiff(goodsLines.filter((l) => l.vatRate === orderVat && l.total > 0), vatTarget - vatSum);
    }
  } else if (options.finalPartial && lines.length > 0) {
    // Hoá đơn từng phần cuối cùng: bù để tổng các hoá đơn bằng đúng total_amount của đơn
    const fp = options.finalPartial;
    const gap = Math.round(fp.orderTotal) - fp.priorGrandTotal - lines.reduce((s, l) => s + l.amount, 0);
    // Chỉ bù phần lệch làm tròn (không quá 1 đồng/dòng); lệch lớn hơn là dữ liệu khác (chiết khấu, phí ship...) nên giữ nguyên
    if (gap !== 0 && Math.abs(gap) <= lines.length) {
      // Không cộng thuế vào dòng 0% hoặc không chịu thuế
      spreadVatDiff(lines.filter((l) => l.total > 0 && l.vatRate > 0), gap);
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

/** Lỗi dữ liệu yêu cầu xuất hoá đơn: trả về HTTP 400 để người dùng sửa đơn hoặc lựa chọn dòng. */
export class EInvoiceValidationException extends BadRequestException {}

const formatVnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

/**
 * Xuất cả đơn: tổng hoá đơn phải bằng total_amount đã lưu trên đơn (không cho lệch đồng nào).
 * Lệch nghĩa là đơn đã đổi sau khi lưu tổng (giá, SL, chiết khấu, phí ship...) nên chặn để nhân viên
 * mở đơn, kiểm tra và lưu lại.
 * Trường hợp bỏ qua: đơn cũ chưa có total_amount (null/rỗng) thì không có số để đối chiếu.
 */
export function assertWholeOrderTotalMatches(order: EInvoiceOrderInput, built: EInvoiceLinesResult): void {
  const raw = order.total_amount;
  if (raw === undefined || raw === null || raw === '') return;
  const stored = Math.round(toNum(raw));
  const computed = built.expectedGrandTotal ?? built.grandTotal;
  if (computed !== stored || built.grandTotal !== stored) {
    throw new EInvoiceValidationException(
      `Tổng hoá đơn tính lại (${formatVnd(built.grandTotal)}) khác tổng đơn đã lưu (${formatVnd(stored)}). ` +
      'Vui lòng mở đơn, kiểm tra giá, số lượng, chiết khấu, phí vận chuyển và lưu lại trước khi xuất hoá đơn.',
    );
  }
}
