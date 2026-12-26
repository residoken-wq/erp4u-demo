import type { OrderPaymentSummaryApi } from './salesPayStockHelpers.ts';

export interface OrderScopedRequestRef {
  current: number;
}

export interface OrderCodeRef {
  current: string | undefined;
}

export interface FetchOrderPaymentSummaryGuardedParams {
  orderCode?: string;
  requestRef: OrderScopedRequestRef;
  activeCodeRef: OrderCodeRef;
  fetcher: (orderCode: string) => Promise<{ data?: unknown }>;
  onUpdate: (summary: OrderPaymentSummaryApi | null) => void;
}

/**
 * Normalize raw payment-summary API payloads, returning null for non-object values.
 */
export function normalizePaymentSummary(data: unknown): OrderPaymentSummaryApi | null {
  return data && typeof data === 'object' && !Array.isArray(data)
    ? (data as OrderPaymentSummaryApi)
    : null;
}

/**
 * Check whether an in-flight order-scoped request is still the latest active request.
 */
export function isActiveOrderRequest(
  requestRef: OrderScopedRequestRef,
  activeCodeRef: OrderCodeRef,
  requestId: number,
  orderCode?: string,
): boolean {
  return Boolean(orderCode) && requestId === requestRef.current && activeCodeRef.current === orderCode;
}

/**
 * Fetch order payment summary while ignoring stale responses or errors from superseded
 * requests or previously active order codes.
 */
export async function fetchOrderPaymentSummaryGuarded({
  orderCode,
  requestRef,
  activeCodeRef,
  fetcher,
  onUpdate,
}: FetchOrderPaymentSummaryGuardedParams): Promise<void> {
  if (!orderCode || activeCodeRef.current !== orderCode) return;
  const requestId = ++requestRef.current;
  try {
    const res = await fetcher(orderCode);
    if (!isActiveOrderRequest(requestRef, activeCodeRef, requestId, orderCode)) return;
    onUpdate(normalizePaymentSummary(res?.data));
  } catch {
    if (!isActiveOrderRequest(requestRef, activeCodeRef, requestId, orderCode)) return;
    onUpdate(null);
  }
}
