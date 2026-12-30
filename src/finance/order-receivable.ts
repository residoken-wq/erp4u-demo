import type { ModuleRef } from '@nestjs/core';
import { Repository } from 'typeorm';
import { findOrderPayments, orderPaymentCents, isNonSalesIncome, receiptCodes, summarizeOrderPayments } from './order-payment';
import { Transaction } from './transaction.entity';

export interface ReceivableOrder {
    id: number;
    order_code: string;
    total_amount: number;
    paid_amount?: number;
}

export interface ReturnAmounts {
    returned_amount: number;
    refunded_amount: number;
    credited_amount: number;
    refund_transaction_ids?: number[];
    credited_ids?: number[];
}

export interface OrderReceivableResult {
    netAmount: number;
    paidAmount: number;
    remaining: number;
}

export interface OrderReceivableDetails extends OrderReceivableResult {
    basePaidAmount: number;
    grossPaidAmount: number;
    returnedAmount: number;
    refundedAmount: number;
    /** Phiếu chi hoàn trả hàng (SALES_RETURN_REFUND) chưa gắn settlement; KHÔNG nằm trong basePaidAmount. */
    directRefundAmount: number;
    creditedAmount: number;
    depositDate: string | null;
}

export interface LoadOrderReceivablesOptions {
    fallbackToRecordedPaid?: boolean;
    dateRange?: { start: string; end: string };
}

export type LoadReturns = (ids: number[]) => Promise<ReadonlyMap<number, ReturnAmounts>>;

export interface OrderReturnSummaryServiceLike {
    getOrderReturnFinancialSummaryWithLinksMap?: (orderIds: number[]) => Promise<ReadonlyMap<number, ReturnAmounts>>;
    getOrderReturnFinancialSummaryMap?: (orderIds: number[]) => Promise<ReadonlyMap<number, ReturnAmounts>>;
}

export function resolveSalesReturnService(
    moduleRef?: ModuleRef | OrderReturnSummaryServiceLike | null,
): OrderReturnSummaryServiceLike | undefined {
    const ref: any = moduleRef;
    if (ref?.getOrderReturnFinancialSummaryWithLinksMap || ref?.getOrderReturnFinancialSummaryMap) {
        return ref as OrderReturnSummaryServiceLike; // test truyền thẳng service
    }
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { SalesReturnService: token } = require('../sales/sales-return.service');
        return ref?.get?.(token, { strict: false });
    } catch {
        return undefined;
    }
}

export function resolveOrderReturnSummaryLoader(
    salesReturnService?: OrderReturnSummaryServiceLike | null,
): LoadReturns | undefined {
    if (!salesReturnService) return undefined;
    if (typeof salesReturnService.getOrderReturnFinancialSummaryWithLinksMap === 'function') {
        return salesReturnService.getOrderReturnFinancialSummaryWithLinksMap.bind(salesReturnService);
    }
    if (typeof salesReturnService.getOrderReturnFinancialSummaryMap === 'function') {
        return salesReturnService.getOrderReturnFinancialSummaryMap.bind(salesReturnService);
    }
    return undefined;
}

export function orderReceivable(
    totalAmount: number,
    paidAmount: number,
    returnedAmount = 0,
): OrderReceivableResult {
    const netAmount = Math.max(0, Number(totalAmount || 0) - Number(returnedAmount || 0));
    const remaining = Math.max(0, Math.round((netAmount - paidAmount) * 100) / 100);
    return { netAmount, paidAmount, remaining };
}

export function resolveReturnRefundAmount(directRefund: number, summary?: Partial<ReturnAmounts>): number {
    // Số đã hoàn chỉ tính từ chứng từ cụ thể, KHÔNG ước lượng bằng Math.max:
    // - Có refund_transaction_ids: các phiếu chi đã liên kết settlement bị loại khỏi directRefund
    //   (xem computeOrderReceivableFromPayments) nên cộng thêm refunded_amount của settlement là không trùng.
    // - Thiếu refund_transaction_ids (summary kiểu cũ/không có liên kết): không thể biết settlement nào đã có phiếu chi,
    //   nên chỉ tin các phiếu chi SALES_RETURN_REFUND thực tế (directRefund) và bỏ qua refunded_amount tổng hợp để
    //   không trừ hai lần. SalesReturnService luôn trả refund_transaction_ids qua *WithLinks*.
    const hasLinks = Array.isArray(summary?.refund_transaction_ids);
    const refunded = hasLinks ? directRefund + Number(summary?.refunded_amount || 0) : directRefund;
    return Math.round(refunded * 100) / 100;
}

export function netPaidAfterReturns(basePaid: number, directRefund: number, summary?: Partial<ReturnAmounts>) {
    const refunded = resolveReturnRefundAmount(directRefund, summary);
    const deducted = refunded + Number(summary?.credited_amount || 0);
    return Math.max(0, Math.round((basePaid - deducted) * 100) / 100);
}

export function computeOrderReceivableFromPayments(
    order: ReceivableOrder,
    paymentRows?: Partial<Transaction>[],
    summary?: Partial<ReturnAmounts>,
    options?: Pick<LoadOrderReceivablesOptions, 'fallbackToRecordedPaid'>,
): OrderReceivableDetails {
    const fallbackToRecordedPaid = options?.fallbackToRecordedPaid ?? true;
    const returnedAmount = Number(summary?.returned_amount || 0);
    const creditedAmount = Number(summary?.credited_amount || 0);

    // Imported orders without transaction rows can carry a recorded paid_amount when fallback is enabled.
    if (paymentRows === undefined && fallbackToRecordedPaid) {
        const paidAmount = Number(order.paid_amount || 0);
        const base = orderReceivable(order.total_amount, paidAmount, returnedAmount);
        return {
            ...base,
            basePaidAmount: paidAmount,
            grossPaidAmount: paidAmount,
            returnedAmount,
            refundedAmount: Number(summary?.refunded_amount || 0),
            directRefundAmount: 0,
            creditedAmount,
            depositDate: null,
        };
    }

    const validRows = (paymentRows ?? []).filter(row => !isNonSalesIncome(row));
    const receiptRows = validRows.filter(
        row => String(row.reference_type || '').trim().toUpperCase() !== 'SALES_RETURN_REFUND',
    );
    const baseSummary = summarizeOrderPayments(receiptRows, order.order_code);
    const grossSummary = summarizeOrderPayments(
        receiptRows.filter(row => row.type !== 'EXPENSE'),
        order.order_code,
    );
    const linkedIds = Array.isArray(summary?.refund_transaction_ids)
        ? new Set(summary.refund_transaction_ids.map(id => Number(id)).filter(Number.isFinite))
        : null;
    const directRefund = validRows.reduce((sum, row) => {
        if (
            row.type === 'EXPENSE' &&
            String(row.reference_type || '').trim().toUpperCase() === 'SALES_RETURN_REFUND' &&
            (!row.status || row.status === 'COMPLETED') &&
            !(linkedIds && row.id != null && linkedIds.has(Number(row.id)))
        ) {
            return sum - orderPaymentCents(row, order.order_code);
        }
        return sum;
    }, 0) / 100;

    const refundedAmount = resolveReturnRefundAmount(directRefund, summary);
    const paidAmount = netPaidAfterReturns(baseSummary.paid_amount, directRefund, summary);
    const base = orderReceivable(order.total_amount, paidAmount, returnedAmount);
    return {
        ...base,
        basePaidAmount: baseSummary.paid_amount,
        grossPaidAmount: grossSummary.paid_amount,
        returnedAmount,
        refundedAmount,
        directRefundAmount: directRefund,
        creditedAmount,
        depositDate: baseSummary.deposit_date,
    };
}

export async function loadOrderReceivableDetails<T extends ReceivableOrder>(
    orders: T[],
    transactions: Repository<Transaction>,
    loadReturns?: LoadReturns,
    options?: LoadOrderReceivablesOptions,
) {
    const balances = new Map<T, OrderReceivableDetails>();
    if (orders.length === 0) return balances;
    const orderIds = orders.map(order => order.id).filter(id => Number.isFinite(id));
    const returns = orderIds.length > 0 ? await loadReturns?.(orderIds) : undefined;
    const codes = [...new Set(orders.map(order => order.order_code).filter(Boolean))];
    const payments = new Map<string, Transaction[]>();

    for (let offset = 0; offset < codes.length && transactions?.find; offset += 1000) {
        const batch = codes.slice(offset, offset + 1000);
        const batchCodes = new Set(batch);
        for (const row of await findOrderPayments(transactions, batch, true, options?.dateRange)) {
            if (row.reference_type === 'SALES_RETURN_COGS_REVERSAL') continue;
            for (const code of receiptCodes(row)) {
                if (!batchCodes.has(code)) continue;
                const rows = payments.get(code) ?? [];
                rows.push(row);
                payments.set(code, rows);
            }
        }
    }

    for (const order of orders) {
        const summary = returns?.get(order.id);
        const rows = payments.get(order.order_code);
        balances.set(order, computeOrderReceivableFromPayments(order, rows, summary, options));
    }
    return balances;
}

export async function loadOrderReceivables<T extends ReceivableOrder>(
    orders: T[],
    transactions: Repository<Transaction>,
    loadReturns?: LoadReturns,
    options?: LoadOrderReceivablesOptions,
) {
    const details = await loadOrderReceivableDetails(orders, transactions, loadReturns, options);
    const balances = new Map<T, OrderReceivableResult>();
    for (const [order, detail] of details.entries()) {
        balances.set(order, {
            netAmount: detail.netAmount,
            paidAmount: detail.paidAmount,
            remaining: detail.remaining,
        });
    }
    return balances;
}
