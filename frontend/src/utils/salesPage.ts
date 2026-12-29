import type { SalesKpiMetrics } from './salesKpi.ts';
import type { SalesListState } from './salesListState.ts';
import type { SalesGroup } from './salesOrderFilters.ts';

export type SalesPageFilters = Pick<SalesListState, 'searchText' | 'dateRange' | 'group' | 'statuses' | 'source'>;

export function salesPageParams({ searchText, dateRange: [from, to], group, statuses, source }: SalesPageFilters,
    page: number, pageSize: number) {
    return {
        page, page_size: pageSize, group, source,
        ...(searchText && { q: searchText }),
        ...(from && to && { from: from.format('YYYY-MM-DD'), to: to.format('YYYY-MM-DD') }),
        ...(statuses.length > 0 && { status: statuses.join(',') }),
    };
}

export interface SalesPageResponse {
    items: any[];
    total: number;
    groups: { value: SalesGroup; label: string; count: number }[];
    kpi?: SalesKpiMetrics;
}

export function salesPageFallback(page: number, pageSize: number, { items, total }: SalesPageResponse) {
    if (items.length || page <= 1) return page;
    return Math.max(1, Math.min(page - 1, Math.ceil(total / pageSize)));
}

// Chỉ dùng lại KPI của phản hồi đã nhận, cùng bộ lọc và kích thước trang.
export function createSalesPageGate() {
    let latest = 0;
    let last: { key: string; page: number; kpi: SalesKpiMetrics } | undefined;
    return {
        reset() {
            ++latest;
            last = undefined;
        },
        begin(params: ReturnType<typeof salesPageParams>) {
            const turn = ++latest;
            const { page, ...filters } = params;
            const key = JSON.stringify(filters);
            const cached = last?.key === key && last.page !== page ? last.kpi : undefined;
            if (!cached) last = undefined;
            return {
                params: cached ? { ...params, with_kpi: 0 } : params,
                current: () => turn === latest,
                cancel() { if (turn === latest) ++latest; },
                accept(data: SalesPageResponse) {
                    if (turn !== latest) return;
                    const kpi = data?.kpi ?? cached;
                    if (!kpi || !Array.isArray(data.items) || !Array.isArray(data.groups)
                        || !Number.isSafeInteger(data.total) || data.total < 0) {
                        throw new Error('Dữ liệu trang đơn hàng không hợp lệ');
                    }
                    last = { key, page, kpi };
                    return { ...data, kpi };
                },
            };
        },
    };
}
