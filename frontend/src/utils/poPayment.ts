export interface PoPaymentHistoryItem {
  status?: string;
  amount?: number | string | null;
  allocated_amount?: number | string | null;
  pending_refund_amount?: number | string | null;
}

export interface PoReturnItem {
  status?: string;
  return_type?: string;
  total_amount?: number | string | null;
  debt_reduced_amount?: number | string | null;
}

export interface SummarizePoPaymentsInput {
  totalAmount: number;
  historyList?: PoPaymentHistoryItem[];
  fallbackPaidAmount?: number;
  poReturns?: PoReturnItem[];
  apiReturnedAmount?: number | null;
  reversalBalance?: {
    returned_payable_amount?: number | string | null;
    debt_offset_amount?: number | string | null;
    pending_refund_amount?: number | string | null;
    refunded_amount?: number | string | null;
  } | null;
}

export interface PoPaymentSummary {
  realTimePaidAmount: number;
  totalReturnedGoods: number;
  netPoTotal: number;
  remainingAmount: number;
  debtOffsetAmt: number;
  pendingRefundAmt: number;
  refundedAmt: number;
  isOverpaid: boolean;
}

function roundCurrency2(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

/**
 * Summarize PO paid/returned/remaining amounts using only COMPLETED transactions
 * (excluding DRAFT) and deducting completed vendor returns or API returned amount.
 */
export function summarizePoPayments(input: SummarizePoPaymentsInput): PoPaymentSummary {
  const totalAmount = Math.max(0, roundCurrency2(Number(input.totalAmount) || 0));
  const historyList = input.historyList || [];
  const poReturns = input.poReturns || [];

  let realTimePaidAmount: number;
  if (historyList.length > 0) {
    const paidCents = historyList.reduce((sum, item) => {
      if (item?.status !== 'COMPLETED') return sum;
      const amt = Number(item.allocated_amount ?? item.amount ?? 0) || 0;
      return sum + Math.round(amt * 100);
    }, 0);
    realTimePaidAmount = Math.max(0, paidCents / 100);
  } else {
    realTimePaidAmount = Math.max(0, roundCurrency2(Number(input.fallbackPaidAmount) || 0));
  }

  const completedVendorReturns = poReturns.filter(
    (r) => r?.status === 'COMPLETED' && r?.return_type === 'VENDOR_RETURN',
  );
  const returnsSumCents = completedVendorReturns.reduce(
    (sum, r) => sum + Math.round((Number(r.total_amount) || 0) * 100),
    0,
  );
  const returnsTotal = returnsSumCents / 100;
  const fallbackReturned = Number(
    input.apiReturnedAmount ?? input.reversalBalance?.returned_payable_amount ?? 0,
  ) || 0;
  const totalReturnedGoods = Math.max(0, returnsTotal > 0 ? returnsTotal : roundCurrency2(fallbackReturned));

  const debtOffsetAmt =
    input.reversalBalance?.debt_offset_amount !== undefined
      ? roundCurrency2(Number(input.reversalBalance.debt_offset_amount) || 0)
      : completedVendorReturns.reduce(
          (sum, r) => sum + Math.round((Number(r.debt_reduced_amount) || 0) * 100),
          0,
        ) / 100;

  const pendingRefundAmt =
    input.reversalBalance?.pending_refund_amount !== undefined
      ? roundCurrency2(Number(input.reversalBalance.pending_refund_amount) || 0)
      : historyList.reduce(
          (sum, item) => sum + Math.round((Number(item.pending_refund_amount) || 0) * 100),
          0,
        ) / 100;

  const refundedAmt = roundCurrency2(Number(input.reversalBalance?.refunded_amount) || 0);
  const netPoTotal = Math.max(0, roundCurrency2(totalAmount - totalReturnedGoods));
  const remainingAmount = Math.max(0, roundCurrency2(netPoTotal - realTimePaidAmount));
  const isOverpaid = realTimePaidAmount > netPoTotal + 1e-2 || pendingRefundAmt > 0;

  return {
    realTimePaidAmount,
    totalReturnedGoods,
    netPoTotal,
    remainingAmount,
    debtOffsetAmt,
    pendingRefundAmt,
    refundedAmt,
    isOverpaid,
  };
}
