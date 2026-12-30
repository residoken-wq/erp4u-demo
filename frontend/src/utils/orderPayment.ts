const NON_SALES_INCOME_REFERENCE_TYPES = new Set([
  'SUPPLIER_DEBT_ADJUSTMENT',
  'SUPPLIER_CREDIT_APPLIED',
  'PURCHASE_RETURN_REFUND',
  'PURCHASE_RETURN_DEBT_OFFSET',
  'GOODS_RETURN_NPL',
  'SALES_RETURN_COGS_REVERSAL',
  'STOCKTAKE_SURPLUS',
]);

export interface OrderPaymentAllocationItem {
  refCode?: string | null;
  poCode?: string | null;
  amount?: number | string | null;
}

export interface OrderPaymentHistoryItem {
  id?: number;
  type?: string;
  status?: string;
  payment_return_reason?: string | null;
  cod_tracking_code?: string | null;
  is_cod_receipt?: boolean;
  is_external_order?: boolean;
  customer_opening_balance_id?: number | null;
  reference_type?: string | null;
  reference_code?: string | null;
  allocations?: OrderPaymentAllocationItem[] | null;
  amount?: number | string | null;
  allocated_amount?: number | string | null;
}

export function isOrderRefundItem(item: OrderPaymentHistoryItem | null | undefined): boolean {
  return (
    item?.type === 'EXPENSE' &&
    String(item?.reference_type || '').toUpperCase() === 'SALES_REFUND'
  );
}

export function summarizeOrderPaymentHistory(items: OrderPaymentHistoryItem[]): number {
  let paidCents = 0;
  for (const item of items) {
    if (item?.status !== 'COMPLETED') continue;
    const amtCents = Math.round((Number(item.allocated_amount ?? item.amount) || 0) * 100);
    if (item.type === 'INCOME') {
      paidCents += amtCents;
    } else if (isOrderRefundItem(item)) {
      paidCents -= amtCents;
    }
  }
  return Math.max(0, Math.round(paidCents / 100));
}

export function isSalesDraft(row: OrderPaymentHistoryItem) {
  if (
    row.type !== 'INCOME' ||
    row.status !== 'DRAFT' ||
    row.is_external_order ||
    row.customer_opening_balance_id != null ||
    row.cod_tracking_code ||
    row.is_cod_receipt
  ) {
    return false;
  }
  const kind = String(row.reference_type ?? '').trim().toUpperCase();
  if (kind === 'SALES') return true;
  const hasCodes = [
    row.reference_code,
    ...(Array.isArray(row.allocations) ? row.allocations.flatMap(a => [a?.refCode, a?.poCode]) : []),
  ].some(v => String(v ?? '').split(',').some(s => Boolean(s.trim())));
  return hasCodes && !NON_SALES_INCOME_REFERENCE_TYPES.has(kind);
}

export function isMultiOrderReceipt(row: OrderPaymentHistoryItem | null | undefined): boolean {
  return Array.isArray(row?.allocations) && row.allocations.length >= 2;
}

export function buildSalesPaymentDraftChanges(params: {
  editingPayment: OrderPaymentHistoryItem | null | undefined;
  amount: number;
  date: string;
  description: string;
  attachments: unknown[];
  canUpdate: boolean;
  cashAccountId?: number | null;
}) {
  const multiOrder = isMultiOrderReceipt(params.editingPayment);
  return {
    ...(multiOrder ? {} : { amount: params.amount }),
    date: params.date,
    description: params.description,
    attachments: params.attachments,
    ...(params.canUpdate && params.cashAccountId ? { cash_account_id: params.cashAccountId } : {}),
  };
}

export function isPendingReceipt(row: OrderPaymentHistoryItem) {
  return isSalesDraft(row) && !row.payment_return_reason;
}

export function isReturnedReceipt(row: OrderPaymentHistoryItem) {
  return isSalesDraft(row) && Boolean(row.payment_return_reason);
}
