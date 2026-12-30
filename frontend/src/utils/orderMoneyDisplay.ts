import { calculateOrderTotals, type OrderCalculationResult } from './salesCalculation.ts';

export interface OrderMoneyDisplayInput {
  items?: Array<{
    quantity?: number | string;
    unit_price?: number | string;
    price?: number | string;
    subtotal?: number | string;
  }>;
  items_subtotal?: number | string | null;
  discount_rate?: number | string | null;
  discount_amount?: number | string | null;
  vat_rate?: number | string | null;
  vat_amount?: number | string | null;
  shipping_fee?: number | string | null;
  total_amount?: number | string | null;
}

export interface OrderDebtInput {
  total_amount?: number | string | null;
  paid_amount?: number | string | null;
  returned_amount?: number | string | null;
  net_order_amount?: number | string | null;
  remaining_amount?: number | string | null;
  remaining_debt?: number | string | null;
  debt?: number | string | null;
}

function parseFiniteNumber(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * Resolves display totals for quotes, orders, and contract appendices.
 * Prefers server-provided `total_amount`, `vat_amount`, and `discount_amount`
 * when present, falling back to `calculateOrderTotals` for missing parts.
 */
export function resolveOrderDisplayTotals(input?: OrderMoneyDisplayInput | null): OrderCalculationResult {
  const data = input || {};
  const normalizedItems = (data.items || []).map((item) => {
    const qty = Number(item.quantity);
    const hasUnitPrice = item.unit_price !== undefined && item.unit_price !== null;
    const hasPrice = item.price !== undefined && item.price !== null;
    if (hasUnitPrice || hasPrice) {
      return {
        quantity: Number.isFinite(qty) ? qty : 0,
        unit_price: hasUnitPrice ? Number(item.unit_price) || 0 : undefined,
        price: hasPrice ? Number(item.price) || 0 : undefined,
        subtotal: item.subtotal !== undefined ? Number(item.subtotal) || 0 : undefined,
      };
    }
    return {
      quantity: 1,
      unit_price: Number(item.subtotal) || 0,
      subtotal: Number(item.subtotal) || 0,
    };
  });

  const calc = calculateOrderTotals({
    items: normalizedItems,
    discount_rate: Number(data.discount_rate) || 0,
    discount_amount: Number(data.discount_amount) || 0,
    vat_rate: Number(data.vat_rate) || 0,
    shipping_fee: Number(data.shipping_fee) || 0,
  });

  const serverItemsSubtotal = parseFiniteNumber(data.items_subtotal);
  const itemsSubtotal =
    serverItemsSubtotal !== null ? Math.max(0, Math.round(serverItemsSubtotal)) : calc.itemsSubtotal;

  const serverDiscount = parseFiniteNumber(data.discount_amount);
  const discountRate = Number(data.discount_rate) || 0;
  const discountAmount =
    serverDiscount !== null && (serverDiscount > 0 || discountRate <= 0)
      ? Math.min(itemsSubtotal, Math.max(0, Math.round(serverDiscount)))
      : calc.discountAmount;

  const taxableAmount = Math.max(0, itemsSubtotal - discountAmount);

  const serverVat = parseFiniteNumber(data.vat_amount);
  const vatAmount = serverVat !== null ? Math.max(0, Math.round(serverVat)) : calc.vatAmount;

  const shippingFee = calc.shippingFee;

  const serverTotal = parseFiniteNumber(data.total_amount);
  const totalAmount = serverTotal !== null ? Math.max(0, Math.round(serverTotal)) : calc.totalAmount;

  return {
    itemsSubtotal,
    discountAmount,
    taxableAmount,
    vatAmount,
    shippingFee,
    totalAmount,
  };
}

/**
 * Computes net order amount (after returns, clamped to >= 0).
 * Uses server-provided `net_order_amount` when present, otherwise
 * `max(0, total_amount - returned_amount)`.
 */
export function calculateOrderNetAmount(order?: OrderDebtInput | null): number {
  if (!order) return 0;

  const totalAmount = Number(order.total_amount) || 0;
  const returnedAmount = Number(order.returned_amount) || 0;

  const serverNetAmount = parseFiniteNumber(order.net_order_amount);
  return serverNetAmount !== null ? Math.max(0, serverNetAmount) : Math.max(0, totalAmount - returnedAmount);
}

/**
 * Computes remaining debt for a single order (clamped to >= 0).
 * Uses server-provided `remaining_amount` / `remaining_debt` / `debt` if present, otherwise
 * `max(0, net_order_amount - paid_amount)` with `net_order_amount = max(0, total_amount - returned_amount)`.
 */
export function calculateOrderDebt(order?: OrderDebtInput | null): number {
  if (!order) return 0;

  const serverDebt = parseFiniteNumber(order.remaining_amount ?? order.remaining_debt ?? order.debt);
  if (serverDebt !== null) {
    return Math.max(0, Math.round(serverDebt));
  }

  const paidAmount = Number(order.paid_amount) || 0;
  const netOrderAmount = calculateOrderNetAmount(order);

  return Math.max(0, Math.round(netOrderAmount - paidAmount));
}

/**
 * Computes integer payment percentage (0..100) against net order amount (after returns).
 * Orders without returns have net_order_amount === total_amount, preserving legacy output.
 */
export function calculateOrderPaymentPct(order?: OrderDebtInput | null): number {
  if (!order) return 0;

  const netOrderAmount = calculateOrderNetAmount(order);
  const paidAmount = Number(order.paid_amount) || 0;
  return netOrderAmount > 0 ? Math.min(Math.round((paidAmount / netOrderAmount) * 100), 100) : 0;
}
