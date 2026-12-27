export const PURCHASE_VAT_BASIS_CONFIG_KEY = 'PURCHASE_VAT_BASIS';

export type PurchaseVatBasis = 'POST_VAT' | 'PRE_VAT';

export function normalizePurchaseVatBasis(
  raw: string | null | undefined,
): PurchaseVatBasis {
  const normalized = String(raw ?? '').trim().toUpperCase();
  if (normalized === 'PRE_VAT') {
    return 'PRE_VAT';
  }
  return 'POST_VAT';
}

export async function getPurchaseVatBasis(
  systemService?: { getValue?: (key: string) => Promise<string | null> } | null,
): Promise<PurchaseVatBasis> {
  if (!systemService || typeof systemService.getValue !== 'function') {
    return 'POST_VAT';
  }
  try {
    const raw = await systemService.getValue(PURCHASE_VAT_BASIS_CONFIG_KEY);
    return normalizePurchaseVatBasis(raw);
  } catch {
    return 'POST_VAT';
  }
}

/** Đọc cơ sở VAT đã lưu trên chứng từ; giá trị trống/không hợp lệ trả về null. */
export function parseStoredPurchaseVatBasis(
  raw: string | null | undefined,
): PurchaseVatBasis | null {
  const normalized = String(raw ?? '').trim().toUpperCase();
  return normalized === 'PRE_VAT' || normalized === 'POST_VAT' ? normalized : null;
}

/** Chốt cơ sở của chứng từ mới, ưu tiên cơ sở đã lưu trên chứng từ nguồn. */
export async function resolvePurchaseVatBasis(
  stored: Array<string | null | undefined>,
  systemService?: { getValue?: (key: string) => Promise<string | null> } | null,
): Promise<PurchaseVatBasis> {
  const picked = pickStoredPurchaseVatBasis(stored);
  return picked ?? getPurchaseVatBasis(systemService);
}

/** Như resolvePurchaseVatBasis nhưng đồng bộ, với cơ sở dự phòng đã đọc sẵn. */
export function pickPurchaseVatBasis(
  stored: Array<string | null | undefined>,
  fallback: PurchaseVatBasis,
): PurchaseVatBasis {
  return pickStoredPurchaseVatBasis(stored) ?? fallback;
}

function pickStoredPurchaseVatBasis(
  stored: Array<string | null | undefined>,
): PurchaseVatBasis | null {
  for (const raw of stored) {
    const basis = parseStoredPurchaseVatBasis(raw);
    if (basis) return basis;
  }
  return null;
}

/**
 * Thành tiền một dòng PO = quantity * unit_price (công thức dùng chung BE & FE).
 * Giữ tích thô để tổng header làm tròn theo đồng ở calculatePurchaseAmountByVatBasis.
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
 * Mặc định tính lại từ quantity * unit_price; chỉ dùng subtotal lưu sẵn khi preferStoredSubtotal=true (PO gộp đã cộng dồn).
 */
export function calculatePurchaseItemsSubtotal(
  items?: Array<{
    quantity?: number | string | null;
    unit_price?: number | string | null;
    subtotal?: number | string | null;
  }> | null,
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

/**
 * Tính tổng tiền PO / công nợ NCC làm tròn theo đồng dựa trên cơ sở VAT.
 * - POST_VAT: tiền hàng làm tròn theo đồng + VAT làm tròn theo đồng + phí ship làm tròn theo đồng.
 * - PRE_VAT: tiền hàng làm tròn theo đồng + phí ship làm tròn theo đồng (không cộng VAT).
 */
export function calculatePurchaseAmountByVatBasis(params: {
  preVatGoodsAmount: number;
  vatRate?: number | null;
  shippingFee?: number | null;
  vatBasis: PurchaseVatBasis;
}): {
  preVatAmount: number;
  vatAmount: number;
  shippingFee: number;
  totalAmount: number;
} {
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
 * Công thức thống nhất tính chi tiết & tổng tiền PO từ danh sách dòng, VAT % và phí vận chuyển.
 */
export function calculatePurchaseOrderTotals(params: {
  items?: Array<{
    quantity?: number | string | null;
    unit_price?: number | string | null;
    subtotal?: number | string | null;
  }> | null;
  vatRate?: number | string | null;
  shippingFee?: number | string | null;
  vatBasis?: PurchaseVatBasis | null;
  preferStoredSubtotal?: boolean;
}): {
  preVatAmount: number;
  vatAmount: number;
  shippingFee: number;
  totalAmount: number;
} {
  const preVatGoodsAmount = calculatePurchaseItemsSubtotal(params.items, {
    preferStoredSubtotal: params.preferStoredSubtotal,
  });
  const parsedVatRate =
    params.vatRate !== undefined && params.vatRate !== null
      ? Number(params.vatRate)
      : 0;
  const parsedShipping =
    params.shippingFee !== undefined && params.shippingFee !== null
      ? Number(params.shippingFee)
      : 0;

  return calculatePurchaseAmountByVatBasis({
    preVatGoodsAmount,
    vatRate: Number.isFinite(parsedVatRate) ? parsedVatRate : 0,
    shippingFee: Number.isFinite(parsedShipping) ? parsedShipping : 0,
    vatBasis: params.vatBasis ?? 'POST_VAT',
  });
}

export function inferPurchaseVatBasis(
  storedAmount: number,
  preVatAmount: number,
  vatRate: number,
): PurchaseVatBasis {
  return Number(vatRate) > 0 && Number(storedAmount) === preVatAmount
    ? 'PRE_VAT'
    : 'POST_VAT';
}
