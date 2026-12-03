import { In, Raw, Repository } from 'typeorm';
import { PaymentStatus } from '../sales/payment-status';
import { Transaction } from './transaction.entity';

export function receiptCodes(payment: Partial<Transaction>): string[] {
    return [...new Set([
        payment.reference_code,
        ...(Array.isArray(payment.allocations) ? payment.allocations.map(split => split?.refCode) : []),
    ].filter(Boolean))];
}

export function summarizeOrderPayments(payments: Transaction[], code: string) {
    let paidCents = 0;
    let deposit_date: string | null = null;
    for (const payment of payments) {
        const splits = Array.isArray(payment.allocations) ? payment.allocations.filter(split => split?.refCode === code) : [];
        if (!splits.length && payment.reference_code !== code) continue;
        paidCents += splits.length
            ? splits.reduce((sum, split) => sum + Math.round(Number(split.amount || 0) * 100), 0)
            : Math.round(Number(payment.amount || 0) * 100);
        deposit_date ??= payment.date;
    }
    return { paid_amount: paidCents / 100, deposit_date };
}

export function paymentStatus(paid: number, total: number) {
    if (total > 0 && paid >= total) return PaymentStatus.PAID;
    return paid > 0 ? PaymentStatus.PARTIAL_PAID : PaymentStatus.UNPAID;
}

export function findOrderPayments(repo: Repository<Transaction>, codes: string[]) {
    const completed = { type: 'INCOME', status: 'COMPLETED' } as const;
    return repo.find({
        where: [
            { ...completed, reference_code: In(codes) },
            { ...completed, allocations: Raw(column =>
                "jsonb_path_query_array(" + column + ", '$[*].refCode') ?| CAST(:orderCodes AS text[])",
                { orderCodes: codes }) },
        ],
        order: { date: 'ASC', id: 'ASC' },
    });
}

export async function loadOrderPaymentSummaryMap(
    repo: Repository<Transaction>,
    codes: string[],
): Promise<Map<string, { paid_amount: number; deposit_date: string | null }>> {
    const cleanCodes = [...new Set(codes.filter(Boolean))];
    const map = new Map<string, { paid_amount: number; deposit_date: string | null }>();
    if (cleanCodes.length === 0) return map;

    const receipts = await findOrderPayments(repo, cleanCodes);
    const byCode = new Map<string, Transaction[]>();
    for (const receipt of receipts) {
        for (const code of receiptCodes(receipt)) {
            const list = byCode.get(code) ?? [];
            list.push(receipt);
            byCode.set(code, list);
        }
    }
    for (const code of cleanCodes) {
        map.set(code, summarizeOrderPayments(byCode.get(code) ?? [], code));
    }
    return map;
}
