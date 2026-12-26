export interface CreditScope {
  customerId: number;
  orderCode: string;
}

export interface CreditScopeRef {
  current: CreditScope | undefined;
}

export interface CreditRequestRef {
  current: number;
}

export interface CustomerOrderCreditSummary {
  credit_balance: number;
  order_offsets: any[];
}

export interface ScopedCreditSummary extends CustomerOrderCreditSummary {
  customerId?: number;
  orderCode?: string;
}

export const EMPTY_CREDIT_SUMMARY: CustomerOrderCreditSummary = {
  credit_balance: 0,
  order_offsets: [],
};

export function createEmptyScopedCreditSummary(
  customerId?: number,
  orderCode?: string,
): ScopedCreditSummary {
  return {
    customerId,
    orderCode,
    credit_balance: 0,
    order_offsets: [],
  };
}

/**
 * Normalize raw credit-offsets API payloads into a safe scoped summary object.
 */
export function normalizeCreditSummary(
  data: unknown,
  customerId?: number,
  orderCode?: string,
): ScopedCreditSummary {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return createEmptyScopedCreditSummary(customerId, orderCode);
  }
  const raw = data as { credit_balance?: unknown; order_offsets?: unknown };
  const rawBalance = Number(raw.credit_balance);
  return {
    customerId,
    orderCode,
    credit_balance: Number.isFinite(rawBalance) ? rawBalance : 0,
    order_offsets: Array.isArray(raw.order_offsets) ? raw.order_offsets : [],
  };
}

/**
 * Return the credit summary only when it matches the currently active customerId and orderCode.
 */
export function selectActiveCreditSummary(
  state: ScopedCreditSummary,
  customerId?: number,
  orderCode?: string,
): CustomerOrderCreditSummary {
  if (!customerId || !orderCode) return EMPTY_CREDIT_SUMMARY;
  if (state.customerId !== customerId || state.orderCode !== orderCode) {
    return EMPTY_CREDIT_SUMMARY;
  }
  return {
    credit_balance: state.credit_balance,
    order_offsets: state.order_offsets,
  };
}

/**
 * Check whether an in-flight credit-summary request is still the active one for customerId + orderCode.
 */
export function isActiveCreditRequest(
  requestRef: CreditRequestRef,
  activeScopeRef: CreditScopeRef,
  requestId: number,
  customerId?: number,
  orderCode?: string,
): boolean {
  return (
    Boolean(customerId && orderCode) &&
    requestId === requestRef.current &&
    activeScopeRef.current?.customerId === customerId &&
    activeScopeRef.current?.orderCode === orderCode
  );
}

export interface FetchCreditSummaryGuardedParams {
  customerId?: number;
  orderCode?: string;
  canView: boolean;
  requestRef: CreditRequestRef;
  activeScopeRef: CreditScopeRef;
  fetcher: (customerId: number, orderCode: string) => Promise<{ data?: unknown }>;
  onUpdate: (summary: ScopedCreditSummary) => void;
}

/**
 * Fetch customer/order credit summary while ignoring stale successes or failures
 * from superseded requests or previously active customer/order pairs.
 */
export async function fetchCreditSummaryGuarded({
  customerId,
  orderCode,
  canView,
  requestRef,
  activeScopeRef,
  fetcher,
  onUpdate,
}: FetchCreditSummaryGuardedParams): Promise<void> {
  if (!customerId || !orderCode || !canView) {
    requestRef.current += 1;
    activeScopeRef.current = undefined;
    onUpdate(createEmptyScopedCreditSummary());
    return;
  }
  if (
    activeScopeRef.current?.customerId !== customerId ||
    activeScopeRef.current?.orderCode !== orderCode
  ) {
    return;
  }
  const requestId = ++requestRef.current;
  try {
    const res = await fetcher(customerId, orderCode);
    if (!isActiveCreditRequest(requestRef, activeScopeRef, requestId, customerId, orderCode)) {
      return;
    }
    onUpdate(normalizeCreditSummary(res?.data, customerId, orderCode));
  } catch {
    if (!isActiveCreditRequest(requestRef, activeScopeRef, requestId, customerId, orderCode)) {
      return;
    }
    onUpdate(createEmptyScopedCreditSummary(customerId, orderCode));
  }
}

export interface AttachmentUpdateGuardParams {
  orderCode?: string;
  sessionId: number;
  txSeq: number;
  transactionId: number;
  activeOrderRef: { current: string | undefined };
  sessionRef: { current: number };
  txSeqMapRef: { current: Map<number, number> };
}

/**
 * Check whether an attachment rollback belongs to the active order session and latest edit for that transaction.
 */
export function isActiveAttachmentRequest({
  orderCode,
  sessionId,
  txSeq,
  transactionId,
  activeOrderRef,
  sessionRef,
  txSeqMapRef,
}: AttachmentUpdateGuardParams): boolean {
  return (
    Boolean(orderCode) &&
    activeOrderRef.current === orderCode &&
    sessionRef.current === sessionId &&
    txSeqMapRef.current.get(transactionId) === txSeq
  );
}

/**
 * Check whether an order-scoped state mutation matches the currently active orderCode.
 */
export function isActiveHistoryOrder(
  activeCodeRef: { current: string | undefined },
  orderCode?: string,
): boolean {
  return Boolean(orderCode) && activeCodeRef.current === orderCode;
}

/**
 * Revert only the targeted transaction's attachments in an order's payment history list.
 */
export function revertTransactionAttachments<T extends { id?: number; attachments?: unknown }>(
  items: T[],
  transactionId: number,
  previousAttachments: unknown,
): T[] {
  return items.map((item) =>
    item.id === transactionId ? { ...item, attachments: previousAttachments } : item,
  );
}
