import { calculateOrderTotals } from './salesCalculation.ts';

export function roundVnd(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

function hasFiniteNumber(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '' && Number.isFinite(Number(value));
}

function normalizeItemsForCalculation(items: any[]): any[] {
  return items.map((item: any) => {
    if (item?.unit_price !== undefined || item?.price !== undefined) {
      return item;
    }
    const itemTotal = Number(item?.subtotal) || Number(item?.total_price) || 0;
    return { quantity: 1, unit_price: itemTotal };
  });
}

/**
 * Compute integer VND VAT amount for an order.
 * Prefers server-provided `vat_amount`, then forward calculation from `subtotal` or `items`,
 * and falls back to per-order rounded reverse calculation only when neither is available.
 */
export function getOrderVatAmount(order: any): number {
  if (!order) return 0;

  if (hasFiniteNumber(order.vat_amount)) {
    return Math.max(0, Math.round(Number(order.vat_amount)));
  }

  const vatRate = Number(order.vat_rate || 0);
  if (!Number.isFinite(vatRate) || vatRate <= 0) {
    return 0;
  }

  if (hasFiniteNumber(order.subtotal)) {
    return calculateOrderTotals({
      items: [{ quantity: 1, unit_price: Math.round(Number(order.subtotal)) }],
      discount_rate: order.discount_rate,
      discount_amount: order.discount_amount,
      vat_rate: vatRate,
      shipping_fee: order.shipping_fee,
    }).vatAmount;
  }

  if (
    Array.isArray(order.items) &&
    order.items.some(
      (it: any) =>
        it?.unit_price !== undefined ||
        it?.price !== undefined ||
        it?.subtotal !== undefined ||
        it?.total_price !== undefined,
    )
  ) {
    return calculateOrderTotals({
      items: normalizeItemsForCalculation(order.items),
      discount_rate: order.discount_rate,
      discount_amount: order.discount_amount,
      vat_rate: vatRate,
      shipping_fee: order.shipping_fee,
    }).vatAmount;
  }

  const total = Number(order.total_amount || 0);
  const shipping = Number(order.shipping_fee || 0);
  const taxable = Math.max(0, (total - shipping) / (1 + vatRate / 100));
  return Math.round((taxable * vatRate) / 100);
}

export function sumOrdersVatAmount(orders: any[] | null | undefined): number {
  if (!Array.isArray(orders)) return 0;
  return orders.reduce((sum, order) => sum + getOrderVatAmount(order), 0);
}

/**
 * Compute revision snapshot subtotal & VAT using server `vat_amount` when present,
 * otherwise forward calculation via `calculateOrderTotals` (never reverse subtraction).
 */
export function calculateRevisionTotals(snapshot: any): {
  subtotal: number;
  vatAmount: number;
} {
  const snap = snapshot || {};
  const snapItems: any[] = Array.isArray(snap.items) ? snap.items : [];
  const normalizedItems = normalizeItemsForCalculation(snapItems);

  const totals = calculateOrderTotals({
    items: normalizedItems,
    discount_rate: snap.discount_rate,
    discount_amount: snap.discount_amount,
    vat_rate: snap.vat_rate,
    shipping_fee: snap.shipping_fee,
  });

  const hasExplicitSubtotal = hasFiniteNumber(snap.subtotal);
  const subtotal =
    snapItems.length > 0
      ? totals.itemsSubtotal
      : hasExplicitSubtotal
        ? Math.round(Number(snap.subtotal))
        : 0;

  let vatAmount = 0;
  if (hasFiniteNumber(snap.vat_amount)) {
    vatAmount = Math.max(0, Math.round(Number(snap.vat_amount)));
  } else if (snapItems.length > 0) {
    vatAmount = totals.vatAmount;
  } else if (hasExplicitSubtotal && Number(snap.vat_rate || 0) > 0) {
    vatAmount = calculateOrderTotals({
      items: [{ quantity: 1, unit_price: Math.round(Number(snap.subtotal)) }],
      discount_rate: snap.discount_rate,
      discount_amount: snap.discount_amount,
      vat_rate: snap.vat_rate,
      shipping_fee: snap.shipping_fee,
    }).vatAmount;
  }

  return { subtotal, vatAmount };
}

export interface SoProfitSummary {
  totalOrderValue: number;
  totalConfirmedEstimate: number;
  hasConfirmedEstimate: boolean;
  totalIncome: number;
  totalExpense: number;
  totalBomCost: number;
  totalStockCost: number;
  totalRoutingCost: number;
  totalLogisticCost: number;
  totalExpected: number;
  totalExpectedProfit: number;
  totalProfit: number;
  totalMargin: number;
}

/**
 * Sum SO profit rows using per-row integer VND rounding to prevent IEEE-754 drift.
 */
export function summarizeSoProfitRows(rows: any[] | null | undefined): SoProfitSummary {
  const list = Array.isArray(rows) ? rows : [];
  let totalOrderValue = 0;
  let totalConfirmedEstimate = 0;
  let hasConfirmedEstimate = false;
  let totalIncome = 0;
  let totalExpense = 0;
  let totalBomCost = 0;
  let totalStockCost = 0;
  let totalRoutingCost = 0;
  let totalLogisticCost = 0;
  let totalExpectedProfit = 0;

  for (const r of list) {
    totalOrderValue += roundVnd(r?.total_amount);
    if (r?.confirmed_estimate?.total != null) {
      hasConfirmedEstimate = true;
      totalConfirmedEstimate += roundVnd(r.confirmed_estimate.total);
    }
    totalIncome += roundVnd(r?.real_income);
    totalExpense += roundVnd(r?.real_expense);
    totalBomCost += roundVnd(r?.expected_bom_cost);
    totalStockCost += roundVnd(r?.expected_stock_cost);
    totalRoutingCost += roundVnd(r?.expected_routing_cost);
    totalLogisticCost += roundVnd(r?.expected_logistic_cost);
    totalExpectedProfit += roundVnd(r?.expected_profit);
  }

  const totalExpected = totalBomCost + totalStockCost + totalRoutingCost + totalLogisticCost;
  const totalProfit = totalIncome - totalExpense;
  const totalMargin = totalIncome > 0 ? (totalProfit / totalIncome) * 100 : 0;

  return {
    totalOrderValue,
    totalConfirmedEstimate,
    hasConfirmedEstimate,
    totalIncome,
    totalExpense,
    totalBomCost,
    totalStockCost,
    totalRoutingCost,
    totalLogisticCost,
    totalExpected,
    totalExpectedProfit,
    totalProfit,
    totalMargin,
  };
}
