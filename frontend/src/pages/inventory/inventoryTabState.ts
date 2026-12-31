export type BadgeKey =
    | 'RECEIPTS'
    | 'EXPORT_REQUESTS'
    | 'GOODS_ISSUE'
    | 'SALES_RETURNS'
    | 'PURCHASE_RETURNS'
    | 'ADJUSTMENT_REQUESTS';

export type PanelKey = 'SALES_RETURNS' | 'PURCHASE_RETURNS' | 'ADJUSTMENT_REQUESTS';

export type ResourceKey =
    | 'shared'
    | 'history'
    | 'pendingReceipts'
    | 'pendingDeliveries'
    | 'completedDeliveries'
    | 'shippingCarriers'
    | 'goodsIssues'
    | 'suppliers'
    | 'purchaseOrders'
    | 'purchaseReferences'
    | 'productionPlans';

export interface ResourceStatus {
    loaded: boolean;
    loading: boolean;
    stale: boolean;
    error: string | null;
}

export type ResourceStatusMap = Record<ResourceKey, ResourceStatus>;
export type BadgeCountMap = Record<BadgeKey, number | null>;
export type BadgeErrorMap = Record<BadgeKey, boolean>;
export type PanelFlagMap = Record<PanelKey, boolean>;
export type PanelSignalMap = Record<PanelKey, number>;

export interface InventoryTabPermissions {
    canViewPurchasing: boolean;
    canViewPlanning: boolean;
    isProductionEnabled?: boolean;
}

export const ALL_BADGE_KEYS: BadgeKey[] = [
    'RECEIPTS',
    'EXPORT_REQUESTS',
    'GOODS_ISSUE',
    'SALES_RETURNS',
    'PURCHASE_RETURNS',
    'ADJUSTMENT_REQUESTS',
];

export const ALL_PANEL_KEYS: PanelKey[] = [
    'SALES_RETURNS',
    'PURCHASE_RETURNS',
    'ADJUSTMENT_REQUESTS',
];

export const ALL_RESOURCE_KEYS: ResourceKey[] = [
    'shared',
    'history',
    'pendingReceipts',
    'pendingDeliveries',
    'completedDeliveries',
    'shippingCarriers',
    'goodsIssues',
    'suppliers',
    'purchaseOrders',
    'purchaseReferences',
    'productionPlans',
];

export function createInitialResourceStatus(): ResourceStatus {
    return { loaded: false, loading: false, stale: false, error: null };
}

export function createInitialResourceStatusMap(): ResourceStatusMap {
    return ALL_RESOURCE_KEYS.reduce((acc, key) => {
        acc[key] = createInitialResourceStatus();
        return acc;
    }, {} as ResourceStatusMap);
}

export function createInitialBadgeCounts(): BadgeCountMap {
    return {
        RECEIPTS: null,
        EXPORT_REQUESTS: null,
        GOODS_ISSUE: null,
        SALES_RETURNS: null,
        PURCHASE_RETURNS: null,
        ADJUSTMENT_REQUESTS: null,
    };
}

export function createInitialBadgeErrors(): BadgeErrorMap {
    return {
        RECEIPTS: false,
        EXPORT_REQUESTS: false,
        GOODS_ISSUE: false,
        SALES_RETURNS: false,
        PURCHASE_RETURNS: false,
        ADJUSTMENT_REQUESTS: false,
    };
}

export function createInitialPanelFlags(): PanelFlagMap {
    return {
        SALES_RETURNS: false,
        PURCHASE_RETURNS: false,
        ADJUSTMENT_REQUESTS: false,
    };
}

export function createInitialPanelSignals(): PanelSignalMap {
    return {
        SALES_RETURNS: 0,
        PURCHASE_RETURNS: 0,
        ADJUSTMENT_REQUESTS: 0,
    };
}

export function isPanelTab(tab: string): tab is PanelKey {
    return tab === 'SALES_RETURNS' || tab === 'PURCHASE_RETURNS' || tab === 'ADJUSTMENT_REQUESTS';
}

export function getTabRequiredResources(tab: string, perms: InventoryTabPermissions): ResourceKey[] {
    const poKey: ResourceKey = perms.canViewPurchasing ? 'purchaseOrders' : 'purchaseReferences';
    switch (tab) {
        case 'HISTORY':
            return ['history'];
        case 'EXPORT_REQUESTS':
            return ['pendingDeliveries'];
        case 'COMPLETED_EXPORTS':
            return ['completedDeliveries'];
        case 'CARRIERS':
            return ['shippingCarriers'];
        case 'RECEIPTS':
            return ['pendingReceipts', poKey];
        case 'GOODS_ISSUE':
            return perms.canViewPlanning && perms.isProductionEnabled !== false
                ? ['goodsIssues', 'suppliers', poKey, 'productionPlans']
                : ['goodsIssues', 'suppliers', poKey];
        default:
            return [];
    }
}

/**
 * Khi tab đang mở tải nguồn dữ liệu có sẵn tổng toàn cục (danh sách đầy đủ hoặc draft_count),
 * bỏ GET count_only=1 trùng cho chính badge đó để tránh gọi 2 lần cùng dữ liệu.
 */
export function getBadgesToFetchForTab(activeTab: string): BadgeKey[] {
    return ALL_BADGE_KEYS.filter((badge) => {
        if (badge === 'RECEIPTS' && activeTab === 'RECEIPTS') return false;
        if (badge === 'EXPORT_REQUESTS' && activeTab === 'EXPORT_REQUESTS') return false;
        if (badge === 'GOODS_ISSUE' && activeTab === 'GOODS_ISSUE') return false;
        return true;
    });
}

export function shouldFetchResource(status: ResourceStatus, force = false): boolean {
    if (force) return true;
    if (status.loading) return false;
    return !status.loaded || status.stale || Boolean(status.error);
}

export function parseCountResponse(data: unknown): number | null {
    if (!data || typeof data !== 'object') return null;
    const count = (data as { count?: unknown }).count;
    if (typeof count === 'number' && Number.isFinite(count) && count >= 0) {
        return count;
    }
    return null;
}

export function getResourceErrorMessage(statusMap: ResourceStatusMap, keys: ResourceKey[]): string | null {
    for (const key of keys) {
        if (statusMap[key]?.error) return statusMap[key].error;
    }
    return null;
}

export const PENDING_PAGE_SIZE = 20;

export interface PendingPageQuery {
    page: number;
    limit: number;
    q: string;
}

export function pendingPageParams(query: PendingPageQuery): Record<string, string> {
    const params: Record<string, string> = {
        page: String(query.page),
        limit: String(query.limit),
    };
    const q = query.q.trim();
    if (q) params.q = q;
    return params;
}

export type HistoryTransactionType = 'IMPORT' | 'EXPORT' | 'OPENING';

export interface HistoryPageQuery extends PendingPageQuery {
    type?: HistoryTransactionType;
    warehouse?: string;
    from?: string;
    to?: string;
}

export function historyPageParams(query: HistoryPageQuery): Record<string, string> {
    const params = pendingPageParams(query);
    if (query.type) params.type = query.type;
    if (query.warehouse) params.warehouse = query.warehouse;
    if (query.from) params.from = query.from;
    if (query.to) params.to = query.to;
    return params;
}

export function hasActiveHistoryFilter(
    query: Pick<HistoryPageQuery, 'q' | 'type' | 'warehouse' | 'from' | 'to'>,
): boolean {
    return Boolean(query.q.trim() || query.type || query.warehouse || query.from || query.to);
}

export function readPendingPageResponse(data: unknown): { items: any[]; total: number } {
    if (Array.isArray(data)) {
        return { items: data, total: data.length };
    }
    if (data && typeof data === 'object') {
        const obj = data as { items?: unknown; total?: unknown };
        const items = Array.isArray(obj.items) ? obj.items : [];
        const rawTotal = Number(obj.total);
        const total = Number.isFinite(rawTotal) && rawTotal >= 0 ? rawTotal : items.length;
        return { items, total };
    }
    return { items: [], total: 0 };
}
