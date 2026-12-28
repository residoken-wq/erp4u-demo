import { EXCLUDED_KPI_STATUSES } from './salesKpi.ts';

export interface ProductSalesHistoryItem {
    id?: number | string;
    order_id?: number | string | null;
    order_code?: string | null;
    status?: string | null;
    quantity?: number | string | null;
    returned_quantity?: number | string | null;
    unit_price?: number | string | null;
    total_price?: number | string | null;
    returned_amount?: number | string | null;
}

export interface ProductSalesHistoryStats {
    totalQty: number;
    totalRevenue: number;
    totalOrders: number;
}

function toFiniteNumber(value: unknown): number {
    const num = Number(value ?? 0);
    return Number.isFinite(num) ? num : 0;
}

function round2(value: number): number {
    return Math.round(value * 100) / 100;
}

/**
 * Match sales report definition: real sales exclude QUOTATION and CANCELLED
 * (internal production orders are already filtered on backend).
 */
export function isRealSaleHistoryItem(item: ProductSalesHistoryItem): boolean {
    const status = String(item?.status ?? '').trim();
    return status.length > 0 && !EXCLUDED_KPI_STATUSES.has(status);
}

export function getHistoryLineGrossAmount(item: ProductSalesHistoryItem): number {
    const rawTotal = toFiniteNumber(item?.total_price);
    if (rawTotal > 0) return rawTotal;
    return toFiniteNumber(item?.quantity) * toFiniteNumber(item?.unit_price);
}

/**
 * Compute summary totals for ProductSalesHistoryTab:
 * - Excludes QUOTATION and CANCELLED orders
 * - Subtracts returned_quantity and returned_amount (clamped >= 0 per line)
 * - Counts distinct orders by order_code (fallback to order_id)
 */
export function calculateProductSalesHistoryStats(
    items: readonly ProductSalesHistoryItem[],
): ProductSalesHistoryStats {
    let totalQty = 0;
    let totalRevenue = 0;
    const uniqueOrders = new Set<string>();

    for (const item of items || []) {
        if (!isRealSaleHistoryItem(item)) continue;

        const soldQty = Math.max(0, toFiniteNumber(item.quantity));
        const returnedQty = Math.max(0, toFiniteNumber(item.returned_quantity));
        totalQty += Math.max(0, soldQty - returnedQty);

        const grossAmount = Math.max(0, getHistoryLineGrossAmount(item));
        const returnedAmount = Math.max(0, toFiniteNumber(item.returned_amount));
        totalRevenue += Math.max(0, grossAmount - returnedAmount);

        const orderKey = item.order_code
            ? String(item.order_code)
            : item.order_id != null
              ? `id:${item.order_id}`
              : '';
        if (orderKey) uniqueOrders.add(orderKey);
    }

    return {
        totalQty: round2(totalQty),
        totalRevenue: round2(totalRevenue),
        totalOrders: uniqueOrders.size,
    };
}
