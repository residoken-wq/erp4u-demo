interface QuoteRow {
    status: string;
    order_code?: string;
    assigned_to_id?: number | null;
    assigned_to?: { id?: number } | null;
}

// transitionQuote keeps the original code. Only BG- identifies a quote after it leaves QUOTATION.
const convertedStatuses = new Set([
    'SO_PENDING', 'SO_CONFIRMED', 'SAMPLE_APPROVED', 'DEPOSITED', 'IN_PRODUCTION',
    'PLANNED', 'MANUFACTURING_COMPLETED', 'PARTIAL_DELIVERY', 'DELIVERED', 'COMPLETED',
]);

export function isQuoteRow(
    row: { status?: string | null; order_code?: string | null },
    scope: 'all' | 'open' = 'all',
) {
    if (row.status === 'QUOTATION') return true;
    if (scope === 'open' || !row.status) return false;
    return /^BG-/i.test(row.order_code ?? '') &&
        (row.status === 'CANCELLED' || convertedStatuses.has(row.status));
}

export const quoteLabels = {
    all: 'Tất cả', mine: 'Của tôi', won: 'Đã chốt', cancelled: 'Đã huỷ',
};

export function quoteViews<T extends QuoteRow>(rows: T[], userId: number) {
    return {
        all: rows,
        mine: rows.filter(row => userId > 0 && (row.assigned_to_id ?? row.assigned_to?.id) === userId),
        won: rows.filter(row => convertedStatuses.has(row.status)),
        cancelled: rows.filter(row => row.status === 'CANCELLED'),
    };
}
