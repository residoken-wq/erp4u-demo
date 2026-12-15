import { Repository } from 'typeorm';
import { findOrderPayments, getOrderAllocatedAmount, receiptCodes, summarizeOrderPayments } from './order-payment';
import { Transaction } from './transaction.entity';

interface ReceivableOrder {
    id: number;
    order_code: string;
    total_amount: number;
    paid_amount?: number;
}

interface ReturnAmounts {
    returned_amount: number;
    refunded_amount: number;
    credited_amount: number;
    refund_transaction_ids?: number[];
}

type LoadReturns = (ids: number[]) => Promise<ReadonlyMap<number, ReturnAmounts>>;

export function orderReceivable(
    totalAmount: number,
    paidAmount: number,
    returnedAmount = 0,
) {
    const netAmount = Math.max(0, Number(totalAmount || 0) - Number(returnedAmount || 0));
    const remaining = Math.max(0, Math.round((netAmount - paidAmount) * 100) / 100);
    return { netAmount, paidAmount, remaining };
}

export function netPaidAfterReturns(basePaid: number, directRefund: number, summary?: Partial<ReturnAmounts>) {
    const refunded = Array.isArray(summary?.refund_transaction_ids)
        ? directRefund + Number(summary?.refunded_amount || 0)
        : Math.max(directRefund, Number(summary?.refunded_amount || 0));
    const deducted = refunded + Number(summary?.credited_amount || 0);
    return Math.max(0, Math.round((basePaid - deducted) * 100) / 100);
}

export async function loadOrderReceivables<T extends ReceivableOrder>(
    orders: T[],
    transactions: Repository<Transaction>,
    loadReturns?: LoadReturns,
) {
    const balances = new Map<T, ReturnType<typeof orderReceivable>>();
    if (orders.length === 0) return balances;
    const returns = await loadReturns?.(orders.map(order => order.id));
    const codes = [...new Set(orders.map(order => order.order_code).filter(Boolean))];
    const payments = new Map<string, Transaction[]>();

    for (let offset = 0; offset < codes.length && transactions?.find; offset += 1000) {
        const batch = codes.slice(offset, offset + 1000);
        const batchCodes = new Set(batch);
        for (const row of await findOrderPayments(transactions, batch, true)) {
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
        // Imported orders can carry a recorded payment without a corresponding receipt.
        let paid = Number(order.paid_amount || 0);
        if (rows) {
            const basePaid = summarizeOrderPayments(rows, order.order_code).paid_amount;
            const linkedIds = Array.isArray(summary?.refund_transaction_ids)
                ? new Set(summary.refund_transaction_ids.map(id => Number(id)).filter(Number.isFinite))
                : null;
            const directRefund = Math.round(
                rows.reduce((sum, row) => {
                    if (
                        row.type === 'EXPENSE' &&
                        String(row.reference_type || '').trim().toUpperCase() === 'SALES_RETURN_REFUND' &&
                        (!row.status || row.status === 'COMPLETED') &&
                        !(linkedIds && row.id != null && linkedIds.has(Number(row.id)))
                    ) {
                        return sum + getOrderAllocatedAmount(row, order.order_code);
                    }
                    return sum;
                }, 0) * 100,
            ) / 100;
            paid = netPaidAfterReturns(basePaid, directRefund, summary);
        }
        balances.set(order, orderReceivable(order.total_amount, paid, summary?.returned_amount));
    }
    return balances;
}
