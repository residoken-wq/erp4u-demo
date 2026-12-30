import { getTodayVNDateString } from './posShiftHelpers.ts';

export const pendingTransferMessage = 'Chuyển khoản: chờ kế toán xác nhận';

export function posCheckoutMessage(pendingAmount: unknown) {
  return Number(pendingAmount) > 0 ? pendingTransferMessage : 'Đã tạo đơn bán tại quầy.';
}

export type PosPaymentMethod = 'CASH' | 'TRANSFER' | 'CARD' | 'EWALLET';

export interface PosPaymentDraftLine {
  id: string;
  method: PosPaymentMethod;
  amount: number;
  tenderedAmount?: number;
  cashAccountId?: number;
  note?: string;
}

export interface NormalizedPosPaymentPayload {
  method: string;
  amount: number;
  tendered_amount?: number;
  cash_account_id?: number;
  note?: string;
}

export interface PosPaymentBreakdown {
  totalAmount: number;
  nonCashTotal: number;
  cashRequired: number;
  cashTenderedTotal: number;
  tenderedTotal: number;
  changeAmount: number;
  shortfallAmount: number;
  isNonCashExceeded: boolean;
  isSufficient: boolean;
  errorMessage: string | null;
  normalizedPayments: NormalizedPosPaymentPayload[];
}

export interface PosPromotionOption {
  id: number;
  name: string;
  description?: string;
  discount_type: 'PERCENTAGE' | 'FIXED_AMOUNT' | 'BUY_X_GET_Y' | string;
  discount_value: number;
  start_date: string;
  end_date: string;
  is_active: boolean;
  applicable_customer_ids?: number[];
  applicable_product_ids?: number[];
  min_quantity?: number | null;
  min_order_value?: number | null;
  max_uses?: number | null;
  used_count?: number;
}

export interface PosPromotionEvaluation {
  eligible: boolean;
  discountAmount: number;
  reason: string | null;
}

export function isCashPaymentMethod(method: string | undefined | null): boolean {
  return String(method || '').trim().toUpperCase() === 'CASH';
}

function roundVnd(value: number | undefined | null): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.round(num));
}

/**
 * Resolves effective draft lines for UI convenience:
 * when there is a single CASH line without explicit tenderedAmount, defaults to exact totalAmount.
 */
export function resolveEffectivePosPaymentLines(
  totalAmount: number,
  lines: PosPaymentDraftLine[],
): PosPaymentDraftLine[] {
  const safeTotal = roundVnd(totalAmount);
  if (
    lines.length === 1 &&
    isCashPaymentMethod(lines[0].method) &&
    lines[0].tenderedAmount === undefined
  ) {
    return [
      {
        ...lines[0],
        amount: safeTotal,
        tenderedAmount: safeTotal,
      },
    ];
  }
  return lines;
}

/**
 * Computes multi-payment split, cash change, and backend payload.
 * Change is deducted strictly from CASH lines; non-CASH lines cannot exceed totalAmount.
 */
export function computePosPaymentBreakdown(
  totalAmountInput: number,
  lines: PosPaymentDraftLine[],
): PosPaymentBreakdown {
  const totalAmount = roundVnd(totalAmountInput);

  if (!Array.isArray(lines) || lines.length === 0) {
    return {
      totalAmount,
      nonCashTotal: 0,
      cashRequired: totalAmount,
      cashTenderedTotal: 0,
      tenderedTotal: 0,
      changeAmount: 0,
      shortfallAmount: totalAmount,
      isNonCashExceeded: false,
      isSufficient: false,
      errorMessage: 'Chưa nhập thông tin thanh toán',
      normalizedPayments: [],
    };
  }

  let nonCashTotal = 0;
  let cashTenderedTotal = 0;

  const prepared = lines.map((line) => {
    const method = String(line.method || 'CASH').trim().toUpperCase() || 'CASH';
    const isCash = isCashPaymentMethod(method);
    const amount = roundVnd(line.amount);
    const cashTendered = isCash
      ? line.tenderedAmount !== undefined && line.tenderedAmount !== null
        ? roundVnd(line.tenderedAmount)
        : amount
      : 0;

    if (isCash) {
      cashTenderedTotal += cashTendered;
    } else {
      nonCashTotal += amount;
    }

    return {
      line,
      method,
      isCash,
      amount,
      cashTendered,
    };
  });

  const isNonCashExceeded = nonCashTotal > totalAmount;
  const cashRequired = Math.max(0, totalAmount - nonCashTotal);
  const tenderedTotal = nonCashTotal + cashTenderedTotal;
  const changeAmount =
    !isNonCashExceeded && cashTenderedTotal > cashRequired
      ? cashTenderedTotal - cashRequired
      : 0;
  const shortfallAmount =
    !isNonCashExceeded && tenderedTotal < totalAmount
      ? totalAmount - tenderedTotal
      : 0;
  const isSufficient = !isNonCashExceeded && tenderedTotal >= totalAmount;

  let errorMessage: string | null = null;
  if (isNonCashExceeded) {
    errorMessage = 'Tổng các dòng không tiền mặt không được vượt quá tổng đơn hàng';
  } else if (shortfallAmount > 0) {
    errorMessage = `Số tiền thanh toán còn thiếu ${shortfallAmount.toLocaleString('vi-VN')}đ`;
  }

  let remainingCashRequired = cashRequired;
  const normalizedPayments: NormalizedPosPaymentPayload[] = prepared.map((item) => {
    const base: NormalizedPosPaymentPayload = {
      method: item.method,
      amount: item.amount,
      ...(item.line.cashAccountId ? { cash_account_id: item.line.cashAccountId } : {}),
      ...(item.line.note ? { note: item.line.note } : {}),
    };

    if (!item.isCash) {
      return base;
    }

    const recordedCash = Math.min(item.cashTendered, remainingCashRequired);
    remainingCashRequired -= recordedCash;

    return {
      ...base,
      amount: recordedCash,
      tendered_amount: item.cashTendered,
    };
  });

  return {
    totalAmount,
    nonCashTotal,
    cashRequired,
    cashTenderedTotal,
    tenderedTotal,
    changeAmount,
    shortfallAmount,
    isNonCashExceeded,
    isSufficient,
    errorMessage,
    normalizedPayments,
  };
}

/**
 * Evaluates whether an active promotion applies to the current POS cart & customer,
 * returning the preview discount amount (server re-validates authoritatively on checkout).
 */
export function evaluatePosPromotion(
  promo: PosPromotionOption | null | undefined,
  cartItems: Array<{ id: number; quantity: number; unit_price: number }>,
  customerId: number | null | undefined,
  itemsSubtotalInput: number,
  todayStr?: string,
): PosPromotionEvaluation {
  if (!promo) {
    return { eligible: false, discountAmount: 0, reason: null };
  }

  const itemsSubtotal = roundVnd(itemsSubtotalInput);
  if (!promo.is_active) {
    return { eligible: false, discountAmount: 0, reason: 'Khuyến mãi đã ngừng kích hoạt' };
  }

  // Promotion validity is a Vietnam business date (UTC would be one day behind before 07:00 VN).
  const today = todayStr || getTodayVNDateString();
  const start = String(promo.start_date || '').slice(0, 10);
  const end = String(promo.end_date || '').slice(0, 10);
  if ((start && start > today) || (end && end < today)) {
    return { eligible: false, discountAmount: 0, reason: 'Khuyến mãi chưa bắt đầu hoặc đã hết hạn' };
  }

  if (
    promo.max_uses !== null &&
    promo.max_uses !== undefined &&
    Number(promo.used_count || 0) >= Number(promo.max_uses)
  ) {
    return { eligible: false, discountAmount: 0, reason: 'Khuyến mãi đã hết lượt sử dụng' };
  }

  const applicableCustomerIds = Array.isArray(promo.applicable_customer_ids)
    ? promo.applicable_customer_ids.map(Number)
    : [];
  if (
    applicableCustomerIds.length > 0 &&
    (!customerId || !applicableCustomerIds.includes(Number(customerId)))
  ) {
    return { eligible: false, discountAmount: 0, reason: 'Không áp dụng cho khách hàng hiện tại' };
  }

  const applicableProductIds = Array.isArray(promo.applicable_product_ids)
    ? promo.applicable_product_ids.map(Number)
    : [];
  const eligibleItems =
    applicableProductIds.length > 0
      ? cartItems.filter((item) => applicableProductIds.includes(Number(item.id)))
      : cartItems;

  if (applicableProductIds.length > 0 && eligibleItems.length === 0) {
    return { eligible: false, discountAmount: 0, reason: 'Giỏ hàng chưa có sản phẩm thuộc khuyến mãi' };
  }

  const eligibleQty = eligibleItems.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  const eligibleSubtotal = Math.round(
    eligibleItems.reduce(
      (sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.unit_price) || 0),
      0,
    ),
  );

  if (
    promo.min_quantity !== null &&
    promo.min_quantity !== undefined &&
    eligibleQty < Number(promo.min_quantity)
  ) {
    return {
      eligible: false,
      discountAmount: 0,
      reason: `Cần tối thiểu ${promo.min_quantity} sản phẩm`,
    };
  }

  if (
    promo.min_order_value !== null &&
    promo.min_order_value !== undefined &&
    itemsSubtotal < Number(promo.min_order_value)
  ) {
    return {
      eligible: false,
      discountAmount: 0,
      reason: `Đơn tối thiểu ${Number(promo.min_order_value).toLocaleString('vi-VN')}đ`,
    };
  }

  if (promo.discount_type === 'PERCENTAGE') {
    const pct = Math.max(0, Math.min(100, Number(promo.discount_value) || 0));
    const discountAmount = Math.min(eligibleSubtotal, Math.round((eligibleSubtotal * pct) / 100));
    return { eligible: true, discountAmount, reason: null };
  }

  if (promo.discount_type === 'FIXED_AMOUNT') {
    const discountAmount = Math.min(eligibleSubtotal, Math.max(0, Math.round(Number(promo.discount_value) || 0)));
    return { eligible: true, discountAmount, reason: null };
  }

  return {
    eligible: false,
    discountAmount: 0,
    reason: 'Loại khuyến mãi Mua X tặng Y chưa hỗ trợ tự động tại POS',
  };
}

/** Machine code returned by POST /sales/pos/checkout (HTTP 409) when the server total differs. */
export const POS_TOTAL_CHANGED_CODE = 'POS_TOTAL_CHANGED';

export interface PosTotalChangedInfo {
  serverTotal: number | null;
  message: string;
}

/**
 * Detects the 409 POS_TOTAL_CHANGED response (prices/promotion changed after the cart was built).
 * Returns null for any other error.
 */
export function parsePosTotalChangedError(status: unknown, data: unknown): PosTotalChangedInfo | null {
  if (Number(status) !== 409 || !data || typeof data !== 'object') return null;
  const body = data as { code?: unknown; message?: unknown; server_total_amount?: unknown };
  if (body.code !== POS_TOTAL_CHANGED_CODE) return null;
  const rawTotal = Number(body.server_total_amount);
  const serverTotal = body.server_total_amount !== undefined && body.server_total_amount !== null && Number.isFinite(rawTotal)
    ? roundVnd(rawTotal)
    : null;
  const message = typeof body.message === 'string' && body.message.trim()
    ? body.message
    : 'Tổng tiền đơn hàng đã thay đổi. Vui lòng kiểm tra lại giỏ hàng trước khi thanh toán.';
  return { serverTotal, message };
}

/**
 * Replaces cached cart prices with the latest product prices (matched by id). Items whose
 * product is no longer in the list keep their current price.
 */
export function refreshCartPrices<T extends { id: number; base_price: number }>(
  cart: T[],
  freshProducts: Array<{ id: number; base_price: number }>,
): T[] {
  const priceById = new Map<number, number>();
  for (const p of freshProducts || []) {
    const price = Number(p?.base_price);
    if (Number.isFinite(price)) priceById.set(Number(p.id), price);
  }
  return cart.map((item) => {
    const price = priceById.get(Number(item.id));
    return price === undefined || price === Number(item.base_price) ? item : { ...item, base_price: price };
  });
}
