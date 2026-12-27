import { isCurrentRequest } from './requestGuard.ts';

export type TopProductRow = {
    sku?: string | null;
    productName?: string | null;
    category?: string | null;
};

export type AnalyticsLoadState<TData = unknown, TUser = unknown> = {
    loading: boolean;
    data: TData | null;
    users: TUser[];
    loadError: boolean;
};

/** Return true only when requestSeq matches the latest initiated request. */
export function isLatestRequest(requestSeq: number, latestSeq: number): boolean {
    return isCurrentRequest(requestSeq, latestSeq);
}

/** Create initial loading state for SalesStrategyDashboard. */
export function createInitialAnalyticsLoadState<TData = unknown, TUser = unknown>(): AnalyticsLoadState<TData, TUser> {
    return {
        loading: true,
        data: null,
        users: [],
        loadError: false,
    };
}

/** Apply analytics and users data only when the response belongs to the latest request. */
export function resolveAnalyticsSuccess<TData, TUser>(
    state: AnalyticsLoadState<TData, TUser>,
    requestSeq: number,
    latestSeq: number,
    data: TData,
    users: TUser[],
): AnalyticsLoadState<TData, TUser> {
    if (!isLatestRequest(requestSeq, latestSeq)) return state;
    return {
        ...state,
        data,
        users,
        loadError: false,
    };
}

/** Clear stale data and mark error only when the failed request is still the latest. */
export function resolveAnalyticsFailure<TData, TUser>(
    state: AnalyticsLoadState<TData, TUser>,
    requestSeq: number,
    latestSeq: number,
): AnalyticsLoadState<TData, TUser> {
    if (!isLatestRequest(requestSeq, latestSeq)) return state;
    return {
        ...state,
        data: null,
        loadError: true,
    };
}

/** Turn off loading only when the finished request is still the latest. */
export function finishAnalyticsLoad<TData, TUser>(
    state: AnalyticsLoadState<TData, TUser>,
    requestSeq: number,
    latestSeq: number,
): AnalyticsLoadState<TData, TUser> {
    if (!isLatestRequest(requestSeq, latestSeq)) return state;
    return {
        ...state,
        loading: false,
    };
}

/** Build a stable, collision-free rowKey for Top Products rows (even with duplicate SKUs). */
export function topProductRowKey(record: TopProductRow, index?: number): string {
    return `${record.sku ?? ''}|${record.productName ?? ''}|${record.category ?? ''}|${index ?? 0}`;
}
