import { summarizeOrderPaymentHistory, type OrderPaymentHistoryItem } from './orderPayment.ts';

type Payment = OrderPaymentHistoryItem & { description?: string | null };

export function collectedDeposit(history: Payment[]): number {
  return summarizeOrderPaymentHistory(history.filter(item =>
    item.type === 'INCOME' &&
    item.reference_type !== 'SALES_RETURN_COGS_REVERSAL' &&
    /^\[[^\]]*ĐẶT CỌC[^\]]*\]/.test(item.description ?? ''),
  ));
}
