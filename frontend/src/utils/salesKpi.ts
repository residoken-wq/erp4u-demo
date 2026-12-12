export interface SalesKpiOrder {
  status?: string | null;
  total_amount?: number | string | null;
  net_order_amount?: number | string | null;
  paid_amount?: number | string | null;
}

export interface SalesKpiMetrics {
  totalRevenue: number;
  totalPaid: number;
  totalRemaining: number;
  count: number;
  processingCount: number;
}

const EXCLUDED_KPI_STATUSES = new Set(['CANCELLED', 'QUOTATION']);
const PROCESSING_KPI_STATUSES = new Set(['SO_PENDING', 'SAMPLE_APPROVED', 'DEPOSITED']);

/**
 * Resolve order value for KPI header: prefer net_order_amount (after returns) when present.
 */
export function getOrderNetAmount(order: SalesKpiOrder): number {
  const hasNet =
    order.net_order_amount !== undefined &&
    order.net_order_amount !== null &&
    order.net_order_amount !== '';
  const raw = hasNet ? order.net_order_amount : order.total_amount;
  const parsed = Number(raw || 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Compute SalesPage KPI metrics excluding quotations and cancelled orders.
 */
export function calculateSalesKpiMetrics(orders: SalesKpiOrder[]): SalesKpiMetrics {
  const validOrders = orders.filter((order) => !EXCLUDED_KPI_STATUSES.has(order.status || ''));
  const totalRevenue = validOrders.reduce((acc, curr) => acc + getOrderNetAmount(curr), 0);
  const totalPaid = validOrders.reduce((acc, curr) => {
    const paid = Number(curr.paid_amount || 0);
    return acc + (Number.isFinite(paid) ? paid : 0);
  }, 0);
  const totalRemaining = totalRevenue - totalPaid;
  const processingCount = validOrders.filter((order) =>
    PROCESSING_KPI_STATUSES.has(order.status || ''),
  ).length;

  return {
    totalRevenue,
    totalPaid,
    totalRemaining,
    count: validOrders.length,
    processingCount,
  };
}
