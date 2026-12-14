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

export function inferPurchaseVatBasis(
  storedAmount: number,
  preVatAmount: number,
  vatRate: number,
): PurchaseVatBasis {
  return Number(vatRate) > 0 && Number(storedAmount) === preVatAmount
    ? 'PRE_VAT'
    : 'POST_VAT';
}
