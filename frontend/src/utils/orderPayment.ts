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
  payment_method?: string | null;
  pos_shift_id?: number | string | null;
  cash_account_id?: number | null;
  cash_account?: { id?: number; type?: string | null; is_system?: boolean } | null;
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

export function isTransferPaymentMethod(method?: string | null): boolean {
  const normalized = String(method || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .trim()
    .toUpperCase();
  if (!normalized) return false;
  return /(TRANSFER|BANK|QR|CHUYEN)/.test(normalized);
}

export function isPosTransferReceipt(
  row?: Pick<OrderPaymentHistoryItem, 'payment_method' | 'pos_shift_id'> | null,
): boolean {
  if (!row) return false;
  const shiftId = Number(row.pos_shift_id);
  const hasShift = row.pos_shift_id != null && row.pos_shift_id !== '' && Number.isFinite(shiftId) && shiftId > 0;
  return hasShift && isTransferPaymentMethod(row.payment_method);
}

export function resolveApprovalAccountState<T extends { id: number; type?: string }>(
  row: Pick<OrderPaymentHistoryItem, 'payment_method' | 'pos_shift_id' | 'cash_account_id' | 'cash_account'> | null | undefined,
  accounts: T[],
): { requiresBankAccount: boolean; accounts: T[]; initialAccountId: number | undefined } {
  const requiresBankAccount = isPosTransferReceipt(row);
  if (!requiresBankAccount) {
    return {
      requiresBankAccount: false,
      accounts,
      initialAccountId: row?.cash_account_id ?? undefined,
    };
  }
  const bankAccounts = accounts.filter((a) => a.type === 'BANK');
  const savedId = row?.cash_account_id ?? undefined;
  const isSavedBank = savedId != null && (
    accounts.length > 0
      ? bankAccounts.some((a) => a.id === savedId)
      : row?.cash_account?.type === 'BANK'
  );
  return {
    requiresBankAccount: true,
    accounts: bankAccounts,
    initialAccountId: isSavedBank ? savedId : undefined,
  };
}

export const MISSING_BANK_ACCOUNT_MESSAGE =
  'Chưa có tài khoản ngân hàng. Vào Tài chính, mục Quỹ & Phân bổ để tạo.';

export function isMissingRequiredBankAccount<
  T extends { id: number; type?: string; is_active?: boolean; is_system?: boolean },
>(approvalState: { requiresBankAccount: boolean; accounts: T[] } | null | undefined): boolean {
  if (!approvalState?.requiresBankAccount) return false;
  return !approvalState.accounts.some((a) => a.is_active !== false && !a.is_system);
}
