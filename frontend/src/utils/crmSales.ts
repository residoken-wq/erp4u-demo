import { isQuoteRow } from './quoteViews.ts';

export interface CrmSalesState {
    salesLoaded: boolean;
    customerIdsWithSales: Set<number>;
    quotes: any[];
    orders: any[];
}

export function parseCrmSalesResponse(data: unknown): CrmSalesState {
    const payload = data as { quotes?: unknown; orders?: unknown } | null | undefined;
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.quotes) || !Array.isArray(payload.orders)) {
        return {
            salesLoaded: false,
            customerIdsWithSales: new Set<number>(),
            quotes: [],
            orders: [],
        };
    }

    const quotes = payload.quotes.filter((row: any) => isQuoteRow(row));
    const orders = payload.orders.filter((row: any) => !['QUOTATION', 'CANCELLED'].includes(row?.status));
    const customerIdsWithSales = new Set<number>(
        [...payload.quotes, ...payload.orders]
            .map((row: any) => Number(row?.customer?.id ?? row?.customer_id))
            .filter((id: number) => Number.isInteger(id) && id > 0),
    );

    return {
        salesLoaded: true,
        customerIdsWithSales,
        quotes,
        orders,
    };
}
