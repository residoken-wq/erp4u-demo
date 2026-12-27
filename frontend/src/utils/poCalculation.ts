export type PurchaseVatBasis = 'POST_VAT' | 'PRE_VAT';

export interface PurchaseLineLike {
  quantity?: number | string | null;
  unit_price?: number | string | null;
  subtotal?: number | string | null;
}

export interface PurchaseOrderTotalsInput {
  items?: PurchaseLineLike[] | null;
  vatRate?: number | string | null;
  shippingFee?: number | string | null;
  vatBasis?: PurchaseVatBasis | string | null;
  preferStoredSubtotal?: boolean;
}

export interface PurchaseOrderTotalsResult {
  preVatAmount: number;
  vatAmount: number;
  shippingFee: number;
  totalAmount: number;
}

export function normalizePurchaseVatBasis(raw: string | null | undefined): PurchaseVatBasis {
  return String(raw ?? '').trim().toUpperCase() === 'PRE_VAT' ? 'PRE_VAT' : 'POST_VAT';
}

/**
 * Thành tiền một dòng PO = quantity * unit_price (đồng nhất với BE purchase-vat-basis.util.ts).
 */
export function calculatePurchaseLineSubtotal(
  quantity: number | string | null | undefined,
  unitPrice: number | string | null | undefined,
): number {
  const qty = Number(quantity);
  const price = Number(unitPrice);
  const safeQty = Number.isFinite(qty) ? qty : 0;
  const safePrice = Number.isFinite(price) ? price : 0;
  return safeQty * safePrice;
}

/**
 * Tổng tiền hàng trước VAT của danh sách dòng PO.
 */
export function calculatePurchaseItemsSubtotal(
  items?: PurchaseLineLike[] | null,
  options?: { preferStoredSubtotal?: boolean },
): number {
  if (!Array.isArray(items) || items.length === 0) return 0;
  return items.reduce((sum, item) => {
    if (
      options?.preferStoredSubtotal &&
      item?.subtotal !== undefined &&
      item?.subtotal !== null
    ) {
      const sub = Number(item.subtotal);
      return sum + (Number.isFinite(sub) ? sub : 0);
    }
    return sum + calculatePurchaseLineSubtotal(item?.quantity, item?.unit_price);
  }, 0);
}

export function calculatePurchaseAmountByVatBasis(params: {
  preVatGoodsAmount: number;
  vatRate?: number | null;
  shippingFee?: number | null;
  vatBasis: PurchaseVatBasis;
}): PurchaseOrderTotalsResult {
  const preVatAmount = Math.round(Number(params.preVatGoodsAmount || 0));
  const vatRate = Math.max(0, Number(params.vatRate || 0));
  const shippingFee = Math.round(Number(params.shippingFee || 0));
  const vatAmount =
    params.vatBasis === 'POST_VAT'
      ? Math.round((preVatAmount * vatRate) / 100)
      : 0;

  return {
    preVatAmount,
    vatAmount,
    shippingFee,
    totalAmount: preVatAmount + vatAmount + shippingFee,
  };
}

/**
 * Công thức dùng chung tính tiền hàng, VAT, phí vận chuyển và tổng tiền PO.
 */
export function calculatePurchaseOrderTotals(
  input: PurchaseOrderTotalsInput,
): PurchaseOrderTotalsResult {
  const preVatGoodsAmount = calculatePurchaseItemsSubtotal(input.items, {
    preferStoredSubtotal: input.preferStoredSubtotal,
  });
  const parsedVatRate =
    input.vatRate !== undefined && input.vatRate !== null ? Number(input.vatRate) : 0;
  const parsedShipping =
    input.shippingFee !== undefined && input.shippingFee !== null
      ? Number(input.shippingFee)
      : 0;

  return calculatePurchaseAmountByVatBasis({
    preVatGoodsAmount,
    vatRate: Number.isFinite(parsedVatRate) ? parsedVatRate : 0,
    shippingFee: Number.isFinite(parsedShipping) ? parsedShipping : 0,
    vatBasis: normalizePurchaseVatBasis(input.vatBasis),
  });
}

export function sumCompletedPoReceiptsShippingFee(
  receipts?: Array<{ status?: string | null; shipping_fee?: number | string | null }> | null,
): number {
  if (!Array.isArray(receipts) || receipts.length === 0) return 0;
  return Math.round(
    receipts.reduce((sum, receipt) => {
      if (receipt?.status !== 'COMPLETED') return sum;
      const fee = Number(receipt.shipping_fee);
      return sum + (Number.isFinite(fee) ? fee : 0);
    }, 0),
  );
}
