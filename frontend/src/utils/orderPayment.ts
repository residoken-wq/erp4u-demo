export interface OrderPaymentHistoryItem {
  type?: string;
  status?: string;
  reference_type?: string | null;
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
