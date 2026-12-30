import { Between, In, Raw, Repository } from 'typeorm';
import { PaymentStatus } from '../sales/payment-status';
import { normalizeReferenceType } from './cash-account.utils';
import { Transaction } from './transaction.entity';

/**
 * Bút toán INCOME không phải tiền khách trả cho đơn (hoàn giá vốn/NPL, công nợ NCC, kiểm kê...).
 * Một số loại vẫn gắn allocations[].refCode = mã đơn bán (vd GOODS_RETURN_NPL), nên phải loại ra
 * khỏi mọi phép tính "đã thu" của đơn.
 */
export const NON_SALES_INCOME_REFERENCE_TYPES: ReadonlySet<string> = new Set([
    'SUPPLIER_DEBT_ADJUSTMENT',
    'SUPPLIER_CREDIT_APPLIED',
    'PURCHASE_RETURN_REFUND',
    'PURCHASE_RETURN_DEBT_OFFSET',
    'GOODS_RETURN_NPL',
    'SALES_RETURN_COGS_REVERSAL',
    'STOCKTAKE_SURPLUS',
]);

export function isNonSalesIncome(payment: Partial<Transaction>): boolean {
    if (payment.is_external_order) return true;
    if (payment.type === 'EXPENSE') return false;
    return NON_SALES_INCOME_REFERENCE_TYPES.has(String(normalizeReferenceType(payment.reference_type)));
}

export const COD_NOTE_PREFIX = 'Đối soát COD GHTK ';

export function matchesLegacyCodReceipt(tx: Partial<Transaction>, orderCode: string, trackingCode?: string | null) {
    const code = trackingCode?.trim();
    if (!code || !orderCode || tx.is_external_order || tx.type !== 'INCOME' || tx.reference_code !== orderCode) return false;
    const desc = String(tx.description ?? '').trim();
    const note = COD_NOTE_PREFIX + code;
    return desc === note || desc.startsWith(note + ' ');
}

export function isOrderReceipt(row: Partial<Transaction>): boolean {
    if (
        row.is_external_order ||
        row.type !== 'INCOME' ||
        row.customer_opening_balance_id != null ||
        row.cod_tracking_code != null
    ) {
        return false;
    }
    const kind = normalizeReferenceType(row.reference_type);
    if (kind === 'SALES') return true;
    const codes = [
        row.reference_code,
        ...(Array.isArray(row.allocations) ? row.allocations.flatMap(a => [a?.refCode, a?.poCode]) : []),
    ].flatMap(r => String(r ?? '').split(',').map(s => s.trim()).filter(Boolean));
    return codes.length > 0 && !NON_SALES_INCOME_REFERENCE_TYPES.has(kind ?? '');
}

export interface SafePortalPaymentDto {
    id: number;
    date: string;
    created_at: Date;
    type: 'INCOME' | 'EXPENSE';
    payment_kind: 'DEPOSIT' | 'FINAL' | 'PAYMENT' | 'REFUND';
    status: 'DRAFT' | 'COMPLETED' | 'CANCELLED';
    amount: number;
}

type PortalPaymentSource = Partial<Transaction> & Partial<Pick<SafePortalPaymentDto, 'payment_kind'>>;

function getPortalPaymentKind(payment: PortalPaymentSource): SafePortalPaymentDto['payment_kind'] {
    if (payment.type === 'EXPENSE') return 'REFUND';
    if (payment.description?.startsWith('[ĐẶT CỌC]')) return 'DEPOSIT';
    if (payment.description?.startsWith('[TẤT TOÁN]')) return 'FINAL';
    // An already projected portal payment carries its classification without the original description.
    if (payment.payment_kind === 'DEPOSIT' || payment.payment_kind === 'FINAL') {
        return payment.payment_kind;
    }
    return 'PAYMENT';
}

export function toSafePortalPaymentDto(payment: PortalPaymentSource): SafePortalPaymentDto {
    return {
        id: payment.id as number,
        date: payment.date as string,
        created_at: payment.created_at as Date,
        type: payment.type as 'INCOME' | 'EXPENSE',
        payment_kind: getPortalPaymentKind(payment),
        status: payment.status as 'DRAFT' | 'COMPLETED' | 'CANCELLED',
        amount: Number(payment.amount || 0),
    };
}

export function receiptCodes(payment: Partial<Transaction>): string[] {
    return [...new Set([
        payment.reference_code,
        ...(Array.isArray(payment.allocations) ? payment.allocations.map(split => split?.refCode) : []),
    ].filter(Boolean))];
}

// Shift the decimal point before rounding so 1.005 becomes 100.5 exactly.
// Math.round breaks ties toward +infinity, like SQL FLOOR(numeric * 100 + 0.5).
export function allocationCents(amount: unknown): number {
    const [digits, exponent = '0'] = Number(amount).toString().split('e');
    return Math.round(Number(digits + 'e' + (Number(exponent) + 2)));
}

export function getOrderAllocatedCents(payment: Partial<Transaction>, code: string): number {
    if (payment.is_external_order) return 0;
    if (!code) return 0;
    const allocations = Array.isArray(payment.allocations) ? payment.allocations : [];
    if (allocations.length > 0) {
        const splits = allocations.filter(split => split?.refCode === code);
        if (!splits.length) return 0;
        return splits.reduce((sum, split) => sum + allocationCents(split?.amount || 0), 0);
    }
    return payment.reference_code === code ? allocationCents(payment.amount || 0) : 0;
}

export function getOrderAllocatedAmount(payment: Partial<Transaction>, code: string): number {
    return getOrderAllocatedCents(payment, code) / 100;
}

export function isOrderRefundTransaction(payment: Partial<Transaction>): boolean {
    return payment.type === 'EXPENSE' && String(payment.reference_type || '').toUpperCase() === 'SALES_REFUND';
}

/** Signed cash movement for one order. Period reports must keep negative totals. */
export function orderPaymentCents(payment: Partial<Transaction>, code: string): number {
    if (payment.status && payment.status !== 'COMPLETED') return 0;
    if (isNonSalesIncome(payment)) return 0;
    if (!payment.type || payment.type === 'INCOME') return getOrderAllocatedCents(payment, code);
    if (isOrderRefundTransaction(payment) || (payment.type === 'EXPENSE' &&
        String(payment.reference_type || '').trim().toUpperCase() === 'SALES_RETURN_REFUND')) {
        return -getOrderAllocatedCents(payment, code);
    }
    return 0;
}

export function summarizeOrderPayments(payments: Partial<Transaction>[], code: string) {
    let paidCents = 0;
    let deposit_date: string | null = null;
    for (const payment of payments) {
        const cents = orderPaymentCents(payment, code);
        paidCents += cents;
        if (cents > 0) deposit_date ??= payment.date ?? null;
    }
    return { paid_amount: Math.max(0, paidCents) / 100, deposit_date };
}

export function paymentStatus(paid: number, total: number, basePaid = paid) {
    const paidCents = allocationCents(paid);
    const totalCents = allocationCents(total);
    // A fully returned order stays settled if it was paid before the return.
    if (totalCents <= 0 && allocationCents(basePaid) > 0) return PaymentStatus.PAID;
    if (paidCents <= 0) return PaymentStatus.UNPAID;
    return paidCents >= totalCents ? PaymentStatus.PAID : PaymentStatus.PARTIAL_PAID;
}

export function matchOrderAllocation(codes: string[]) {
    return Raw(
        column => "jsonb_path_query_array(" + column + ", '$[*].refCode') ?| CAST(:orderCodes AS text[])",
        { orderCodes: codes },
    );
}

export function isReturnedDraftPayment(payment: Partial<Transaction> | null | undefined): boolean {
    if (!payment || payment.status !== 'DRAFT') return false;
    const reason = payment.payment_return_reason;
    return typeof reason === 'string' ? reason.trim().length > 0 : Boolean(reason);
}

export function findPortalOrderPayments(repo: Repository<Transaction>, code: string) {
    const reference_type = In([
        'SALES', 'SALES_REFUND', 'SALES_RETURN_REFUND',
        'CUSTOMER_CREDIT_OFFSET', 'CUSTOMER_CREDIT_OFFSET_REVERSAL',
    ]);
    return repo.find({
        where: [
            { reference_type, reference_code: code },
            { reference_type, allocations: matchOrderAllocation([code]) },
        ],
        order: { date: 'DESC', id: 'DESC' },
    }).then(rows => rows.filter(row => !row.is_external_order && !isReturnedDraftPayment(row)));
}

export async function findOrderPayments(
    repo: Repository<Transaction>,
    codes: string[],
    includeReturnRefunds = false,
    dateRange?: { start: string; end: string },
) {
    const allocationsMatch = matchOrderAllocation(codes);
    const refundTypes = includeReturnRefunds ? In(['SALES_REFUND', 'SALES_RETURN_REFUND']) : 'SALES_REFUND';
    const dateFilter = dateRange ? { date: Between(dateRange.start, dateRange.end) } : {};
    const rows = await repo.find({
        where: [
            { ...dateFilter, type: 'INCOME', status: 'COMPLETED', reference_code: In(codes) },
            { ...dateFilter, type: 'INCOME', status: 'COMPLETED', allocations: allocationsMatch },
            { ...dateFilter, type: 'EXPENSE', status: 'COMPLETED', reference_type: refundTypes, reference_code: In(codes) },
            { ...dateFilter, type: 'EXPENSE', status: 'COMPLETED', reference_type: refundTypes, allocations: allocationsMatch },
        ],
        order: { date: 'ASC', id: 'ASC' },
    });
    return rows.filter(row => !isNonSalesIncome(row));
}

export async function loadOrderPaymentSummaryMap(
    repo: Repository<Transaction>,
    codes: string[],
): Promise<Map<string, { paid_amount: number; deposit_date: string | null }>> {
    const cleanCodes = [...new Set(codes.filter(Boolean))];
    const map = new Map<string, { paid_amount: number; deposit_date: string | null }>();
    if (cleanCodes.length === 0) return map;

    const receipts = await findOrderPayments(repo, cleanCodes, true);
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
