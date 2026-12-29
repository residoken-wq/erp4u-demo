import {
  allocateCostProportionally,
  round2,
} from './sales-return-source.service';

const EPSILON = 1e-6;

export interface OrderItemTargetPricing {
  sales_order_item_id: number;
  sku: string;
  sold_quantity: number;
  unit_price: number;
  target_gross: number;
  target_discount: number;
  target_pre_tax: number;
  target_vat: number;
  target_line_total: number;
}

export interface CumulativeReturnedLineTotals {
  qty: number;
  discount_amount: number;
  pre_tax_amount: number;
  vat_amount: number;
  line_total: number;
}

export function extractTransactionPaymentMethod(tx: {
  description?: string | null;
  reference_type?: string | null;
}): string {
  const desc = String(tx?.description || '');
  const methodTag = desc.match(/\[Hình thức:\s*([^\]]+)\]/i);
  if (methodTag && methodTag[1]) {
    return methodTag[1].trim().toUpperCase();
  }
  const parenMatches = Array.from(
    desc.matchAll(/\(([A-Za-z0-9_-]{2,30})\)/g),
  );
  if (parenMatches.length > 0) {
    return parenMatches[parenMatches.length - 1][1].trim().toUpperCase();
  }
  return 'ORIGINAL';
}

/** Chia theo tỷ trọng; phần dư do làm tròn đến xu đưa vào dòng lớn nhất để tổng các dòng luôn bằng `total`. */
function allocateExactly(total: number, weights: number[]): number[] {
  const parts = allocateCostProportionally(total, weights);
  const diff = round2(total - parts.reduce((sum, v) => sum + v, 0));
  if (diff !== 0 && parts.length > 0) {
    const largest = parts.reduce((best, v, i) => (v > parts[best] ? i : best), 0);
    parts[largest] = round2(parts[largest] + diff);
  }
  return parts;
}

export function buildOrderItemPricingTargets(
  order: {
    discount_amount?: number;
    discount_rate?: number;
    vat_rate?: number;
    shipping_fee?: number;
    total_amount?: number;
  },
  orderItems: Array<{
    id: number;
    sku: string;
    quantity: number;
    unit_price: number;
  }>,
): Map<number, OrderItemTargetPricing> {
  const map = new Map<number, OrderItemTargetPricing>();
  if (!orderItems || orderItems.length === 0) return map;

  const grossWeights = orderItems.map((oi) =>
    round2(Math.max(0, Number(oi.quantity || 0)) * Math.max(0, Number(oi.unit_price || 0))),
  );
  const rawSubtotal = round2(
    grossWeights.reduce((sum, g) => sum + g, 0),
  );
  const vatRate = Math.max(0, Number(order.vat_rate || 0));
  const totalsWith = (round: (n: number) => number) => {
    const subtotal = round(rawSubtotal);
    let discount = Number(order.discount_amount || 0);
    if (discount <= 0 && Number(order.discount_rate || 0) > 0) {
      discount = (subtotal * Number(order.discount_rate || 0)) / 100;
    }
    discount = Math.min(subtotal, Math.max(0, round(discount)));
    const taxable = round2(subtotal - discount);
    const vat = round((taxable * vatRate) / 100);
    return { subtotal, discount, taxable, vat, total: round2(taxable + vat + round(Number(order.shipping_fee || 0))) };
  };
  // Làm tròn đồng nguyên như calculateOrderTotals để trả hết thì khớp đủ đơn gốc.
  // Đơn cũ lưu tổng lẻ xu thì giữ cách tính đến xu, để tổng trả không vượt tổng đơn đã lưu.
  let totals = totalsWith(Math.round);
  if (order.total_amount !== undefined && order.total_amount !== null) {
    const stored = Number(order.total_amount);
    const inCents = totalsWith(round2);
    if (Math.abs(totals.total - stored) >= 0.005 && Math.abs(inCents.total - stored) < 0.005) {
      totals = inCents;
    }
  }

  const itemDiscounts = allocateExactly(totals.discount, grossWeights);
  const preTaxTargets =
    totals.subtotal === rawSubtotal
      ? grossWeights.map((g, idx) =>
          round2(Math.max(0, g - (itemDiscounts[idx] || 0))),
        )
      : allocateExactly(totals.taxable, grossWeights);
  const itemVats = allocateExactly(totals.vat, preTaxTargets);

  orderItems.forEach((oi, idx) => {
    const preTax = preTaxTargets[idx] || 0;
    const vat = itemVats[idx] || 0;
    map.set(oi.id, {
      sales_order_item_id: oi.id,
      sku: oi.sku,
      sold_quantity: round2(Math.max(0, Number(oi.quantity || 0))),
      unit_price: round2(Math.max(0, Number(oi.unit_price || 0))),
      target_gross: grossWeights[idx] || 0,
      target_discount: itemDiscounts[idx] || 0,
      target_pre_tax: preTax,
      target_vat: vat,
      target_line_total: round2(preTax + vat),
    });
  });

  return map;
}

export function computeCumulativeReturnLinePricing(params: {
  order: {
    discount_amount?: number;
    discount_rate?: number;
    vat_rate?: number;
  };
  target: OrderItemTargetPricing | null;
  soItemUnitPrice: number;
  soItemQuantity: number;
  quantity: number;
  previousTotals?: CumulativeReturnedLineTotals | null;
}) {
  const qty = round2(Math.max(0, Number(params.quantity || 0)));
  const unitPrice = round2(Math.max(0, Number(params.soItemUnitPrice || 0)));
  const vatRate = round2(Math.max(0, Number(params.order.vat_rate || 0)));
  const prev = params.previousTotals || {
    qty: 0,
    discount_amount: 0,
    pre_tax_amount: 0,
    vat_amount: 0,
    line_total: 0,
  };

  if (!params.target || params.soItemQuantity <= EPSILON) {
    const gross = round2(qty * unitPrice);
    const preTaxAmount = gross;
    const vatAmount = round2((preTaxAmount * vatRate) / 100);
    return {
      unit_price: unitPrice,
      discount_amount: 0,
      vat_rate: vatRate,
      vat_amount: vatAmount,
      pre_tax_amount: preTaxAmount,
      line_total: round2(preTaxAmount + vatAmount),
    };
  }

  const target = params.target;
  const isFinalReturnForItem =
    prev.qty + qty >= target.sold_quantity - EPSILON;

  if (isFinalReturnForItem) {
    const discountAmount = round2(
      Math.max(0, target.target_discount - prev.discount_amount),
    );
    const preTaxAmount = round2(
      Math.max(0, target.target_pre_tax - prev.pre_tax_amount),
    );
    const vatAmount = round2(
      Math.max(0, target.target_vat - prev.vat_amount),
    );
    const lineTotal = round2(preTaxAmount + vatAmount);
    return {
      unit_price: unitPrice,
      discount_amount: discountAmount,
      vat_rate: vatRate,
      vat_amount: vatAmount,
      pre_tax_amount: preTaxAmount,
      line_total: lineTotal,
    };
  }

  const gross = round2(qty * unitPrice);
  const rawDiscount = round2(
    (target.target_discount * qty) / target.sold_quantity,
  );
  const remainingDiscountCap = round2(
    Math.max(0, target.target_discount - prev.discount_amount),
  );
  const discountAmount = round2(
    Math.min(gross, rawDiscount, remainingDiscountCap),
  );

  const remainingPreTaxCap = round2(
    Math.max(0, target.target_pre_tax - prev.pre_tax_amount),
  );
  const preTaxAmount = round2(
    Math.min(Math.max(0, gross - discountAmount), remainingPreTaxCap),
  );

  const rawVat = round2((preTaxAmount * vatRate) / 100);
  const remainingVatCap = round2(
    Math.max(0, target.target_vat - prev.vat_amount),
  );
  const vatAmount = round2(Math.min(rawVat, remainingVatCap));
  const lineTotal = round2(preTaxAmount + vatAmount);

  return {
    unit_price: unitPrice,
    discount_amount: discountAmount,
    vat_rate: vatRate,
    vat_amount: vatAmount,
    pre_tax_amount: preTaxAmount,
    line_total: lineTotal,
  };
}

export interface ReceiptRefundableSnapshot {
  transaction_id: number;
  date: string | null;
  amount: number;
  already_settled_amount: number;
  remaining_refundable_amount: number;
  detected_method: string;
  description: string;
}

export interface ReceiptAllocationSlice {
  original_transaction_id: number | null;
  method: string;
  amount: number;
}

export function allocateAmountAcrossReceipts(
  targetAmount: number,
  receipts: ReceiptRefundableSnapshot[],
  explicitAllocations?: Array<{ original_transaction_id: number; amount: number }>,
): ReceiptAllocationSlice[] {
  const amount = round2(Math.max(0, Number(targetAmount || 0)));
  if (amount <= EPSILON) return [];

  if (!receipts || receipts.length === 0) {
    return [{ original_transaction_id: null, method: 'ORIGINAL', amount }];
  }

  if (explicitAllocations && explicitAllocations.length > 0) {
    const byId = new Map<number, ReceiptRefundableSnapshot>();
    for (const r of receipts) {
      byId.set(r.transaction_id, r);
    }
    const slices: ReceiptAllocationSlice[] = [];
    let sum = 0;
    for (const alloc of explicitAllocations) {
      const sliceAmt = round2(Math.max(0, Number(alloc.amount || 0)));
      if (sliceAmt <= EPSILON) continue;
      const receipt = byId.get(Number(alloc.original_transaction_id));
      if (!receipt) {
        throw new Error(
          `Không tìm thấy phiếu thu gốc #${alloc.original_transaction_id} của đơn hàng`,
        );
      }
      if (sliceAmt > receipt.remaining_refundable_amount + EPSILON) {
        throw new Error(
          `Số tiền hoàn theo phiếu thu #${receipt.transaction_id} (${sliceAmt}) vượt quá số dư còn hoàn được (${receipt.remaining_refundable_amount})`,
        );
      }
      slices.push({
        original_transaction_id: receipt.transaction_id,
        method: receipt.detected_method,
        amount: sliceAmt,
      });
      sum = round2(sum + sliceAmt);
    }
    if (Math.abs(sum - amount) > 0.01) {
      throw new Error(
        `Tổng phân bổ theo phương thức (${sum}) phải khớp số tiền hoàn (${amount})`,
      );
    }
    return slices;
  }

  const eligible = receipts.filter((r) => r.remaining_refundable_amount > EPSILON);
  const totalCapacity = round2(
    eligible.reduce((s, r) => s + r.remaining_refundable_amount, 0),
  );
  if (totalCapacity + EPSILON < amount) {
    throw new Error(
      `Tổng số dư có thể hoàn trên các phiếu thu gốc (${totalCapacity}) nhỏ hơn số tiền yêu cầu hoàn (${amount})`,
    );
  }

  // Allocate sequentially across original receipts in chronological/ID order
  const slices: ReceiptAllocationSlice[] = [];
  let remaining = amount;
  for (const r of eligible) {
    if (remaining <= EPSILON) break;
    const take = round2(Math.min(remaining, r.remaining_refundable_amount));
    if (take > EPSILON) {
      slices.push({
        original_transaction_id: r.transaction_id,
        method: r.detected_method,
        amount: take,
      });
      remaining = round2(remaining - take);
    }
  }
  return slices;
}

export function computeOrderSettlementBalance(params: {
  orderTotalAmount: number;
  grossPaid: number;
  previousReturnedAmount: number;
  previousRefundedOrCredited: number;
  thisReturnAmount: number;
}) {
  const orderTotal = round2(Math.max(0, Number(params.orderTotalAmount || 0)));
  const grossPaid = round2(Math.max(0, Number(params.grossPaid || 0)));
  const prevReturned = round2(
    Math.max(0, Number(params.previousReturnedAmount || 0)),
  );
  const prevRefundedOrCredited = round2(
    Math.max(0, Number(params.previousRefundedOrCredited || 0)),
  );
  const thisReturn = round2(Math.max(0, Number(params.thisReturnAmount || 0)));

  const netPaidBeforeThis = round2(
    Math.max(0, grossPaid - prevRefundedOrCredited),
  );
  const remainingOrderValueBeforeThis = round2(
    Math.max(0, orderTotal - prevReturned),
  );
  const unpaidReceivableBeforeThis = round2(
    Math.max(0, remainingOrderValueBeforeThis - netPaidBeforeThis),
  );
  const receivableOffsetAmount = round2(
    Math.min(thisReturn, unpaidReceivableBeforeThis),
  );
  const maxRefundableAmount = round2(
    Math.max(
      0,
      Math.min(
        round2(thisReturn - receivableOffsetAmount),
        netPaidBeforeThis,
        thisReturn,
      ),
    ),
  );

  return {
    order_net_paid_before_this: netPaidBeforeThis,
    unpaid_receivable_before_this: unpaidReceivableBeforeThis,
    receivable_offset_amount: receivableOffsetAmount,
    max_refundable_amount: maxRefundableAmount,
  };
}
