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
}

export function salesPageFallback(page: number, pageSize: number, { items, total }: SalesPageResponse) {
    if (items.length || page <= 1) return page;
    return Math.max(1, Math.min(page - 1, Math.ceil(total / pageSize)));
}

type PageParams = ReturnType<typeof salesPageParams>;
export type SalesKpiState = 'loading' | 'error' | SalesKpiMetrics;

export function createSalesPageGate(
    getKpi: (params: PageParams & { with_kpi: 'only' }) => Promise<SalesKpiMetrics>,
    publish: (state: SalesKpiState) => void,
) {
    let latest = 0;
    // Các trang cùng bộ lọc dùng chung cả yêu cầu KPI đang chạy.
    let active: { key: string; params: PageParams; state: 'idle' | 'pending' | 'ready' | 'error' } | undefined;

    async function loadKpi() {
        const batch = active;
        if (!batch || (batch.state !== 'idle' && batch.state !== 'error')) return;
        batch.state = 'pending';
        publish('loading');
        try {
            const kpi = await getKpi({ ...batch.params, with_kpi: 'only' });
            if (batch !== active) return;
            if (![kpi?.totalRevenue, kpi?.totalPaid, kpi?.totalRemaining, kpi?.count, kpi?.processingCount]
                .every(Number.isFinite)) throw new Error('KPI không hợp lệ');
            batch.state = 'ready';
            publish(kpi);
        } catch {
            if (batch !== active) return;
            batch.state = 'error';
            publish('error');
        }
    }

    return {
        reset() {
            ++latest;
            active = undefined;
        },
        retry: loadKpi,
        begin(params: PageParams) {
            const turn = ++latest;
            const { page, page_size, ...filters } = params;
            const key = JSON.stringify(filters);
            if (active?.key !== key) {
                active = { key, params, state: 'idle' };
                publish('loading');
            }
            return {
                params: { ...params, with_kpi: 0 },
                current: () => turn === latest,
                cancel() { if (turn === latest) ++latest; },
                accept(data: SalesPageResponse) {
                    if (turn !== latest) return;
                    if (!Array.isArray(data?.items) || !Array.isArray(data.groups)
                        || !Number.isSafeInteger(data.total) || data.total < 0) {
                        throw new Error('Dữ liệu trang đơn hàng không hợp lệ');
                    }
                    return data;
                },
                loadKpi() {
                    if (turn === latest && active?.state === 'idle') return loadKpi();
                },
            };
        },
    };
}
