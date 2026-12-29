import { calculateAvailableStock } from './salesPayStockHelpers.ts';

export type ProductViewMode = 'ALL' | 'MAIN' | 'SEMI' | 'FLAGGED' | 'ROOT';
export type ProductKindFilter = 'ALL' | 'STANDARD' | 'COMBO';
export type ProductSortField = 'sku' | 'name' | 'id' | 'base_price' | 'quantity_in_stock' | 'cost_price';
export type ProductSortOrder = 'ascend' | 'descend' | null;
export type ProductPrintPriceMode = 'full' | 'hide_prices';

export const MAX_PRODUCT_CATEGORY_FILTER_IDS = 50;

const ALLOWED_PRODUCT_SORT_FIELDS = new Set<ProductSortField>([
    'sku',
    'name',
    'id',
    'base_price',
    'quantity_in_stock',
    'cost_price',
]);

/**
 * Cờ năng lực backend trang Sản phẩm:
 * - printExportApi: GET /products/export?format=print&price_mode=full|hide_prices (#733)
 * - columnCategoryIds: GET /products?page= nhận category_ids=1,2,3 (≤50) (#737)
 */
export const PRODUCTS_API_CAPABILITIES = {
    printExportApi: true,
    columnCategoryIds: true,
} as const;

export interface ProductsQueryState {
    page: number;
    pageSize: number;
    viewMode: ProductViewMode;
    categoryId: number | null;
    columnCategoryIds: number[];
    kind: ProductKindFilter;
    month?: string | null;
    duplicates: boolean;
    threshold: number;
    sameCategoryOnly: boolean;
    includeInactive: boolean;
    q: string;
    sortField: ProductSortField | null;
    sortOrder: ProductSortOrder;
}

export interface ProductSimilarParamsInput {
    name: string;
    excludeId?: number;
    threshold?: number;
    sameCategoryOnly?: boolean;
    categoryId?: number;
    limit?: number;
    page?: number;
    includeInactive?: boolean;
}

export function createDefaultProductsQueryState(): ProductsQueryState {
    return {
        page: 1,
        pageSize: 20,
        viewMode: 'MAIN',
        categoryId: null,
        columnCategoryIds: [],
        kind: 'ALL',
        month: null,
        duplicates: false,
        threshold: 50,
        sameCategoryOnly: false,
        includeInactive: false,
        q: '',
        sortField: null,
        sortOrder: null,
    };
}

export function isRestrictedProductMode(state: Pick<ProductsQueryState, 'viewMode' | 'duplicates'>): boolean {
    return state.viewMode === 'ROOT' || state.duplicates;
}

export function exceedsProductCategoryLimit(categoryId: number | null, rawIds: unknown[]): boolean {
    const ids = new Set(rawIds.map(Number).filter(id => Number.isInteger(id) && id > 0));
    if (categoryId != null) ids.add(categoryId);
    return ids.size > MAX_PRODUCT_CATEGORY_FILTER_IDS;
}

export function normalizeCategoryIdsFilter(rawIds: unknown[]): number[] {
    const seen = new Set<number>();
    const result: number[] = [];
    for (const raw of rawIds) {
        const n = Number(raw);
        if (!Number.isInteger(n) || n <= 0 || seen.has(n)) continue;
        seen.add(n);
        result.push(n);
        if (result.length >= MAX_PRODUCT_CATEGORY_FILTER_IDS) break;
    }
    return result;
}

export function sanitizeProductSortField(
    rawField: unknown,
    canViewCost = true,
    restricted = false,
): ProductSortField | null {
    if (typeof rawField !== 'string') return null;
    const field = rawField as ProductSortField;
    if (!ALLOWED_PRODUCT_SORT_FIELDS.has(field)) return null;
    if (restricted && field !== 'sku' && field !== 'name' && field !== 'id') return null;
    if (field === 'cost_price' && !canViewCost) return null;
    return field;
}

export function formatProductSortParam(
    sortField: ProductSortField | null,
    sortOrder: ProductSortOrder,
    canViewCost = true,
): string | undefined {
    const safeField = sanitizeProductSortField(sortField, canViewCost);
    if (!safeField || !sortOrder) return undefined;
    return `${safeField}:${sortOrder === 'ascend' ? 'asc' : 'desc'}`;
}

export function resolveProductPrintPriceMode(
    option: 1 | 2,
    canViewCost: boolean,
): ProductPrintPriceMode {
    return option === 1 && canViewCost ? 'full' : 'hide_prices';
}

function appendCommonProductFilterParams(
    params: Record<string, string | number>,
    state: ProductsQueryState,
    capabilities: {
        columnCategoryIds?: boolean;
    } = PRODUCTS_API_CAPABILITIES,
): void {
    params.mode = state.viewMode;
    params.include_inactive = state.includeInactive ? 1 : 0;
    if (state.month) params.month = state.month;

    if (state.categoryId != null) {
        params.category_id = state.categoryId;
    }
    if (!isRestrictedProductMode(state) && capabilities.columnCategoryIds && state.columnCategoryIds.length > 0) {
        if (exceedsProductCategoryLimit(state.categoryId, state.columnCategoryIds)) {
            throw new RangeError('Bộ lọc vượt quá 50 danh mục.');
        }
        const safeCategoryIds = normalizeCategoryIdsFilter(state.columnCategoryIds);
        if (safeCategoryIds.length > 0) {
            params.category_ids = safeCategoryIds.join(',');
        }
    }
    if (state.kind && state.kind !== 'ALL') {
        params.kind = state.kind;
    }
    if (state.q !== '') {
        params.q = state.q;
    }
}

export function buildProductsListParams(
    state: ProductsQueryState,
    capabilities: {
        columnCategoryIds?: boolean;
    } = PRODUCTS_API_CAPABILITIES,
    options?: { canViewCost?: boolean },
): Record<string, string | number> {
    const params: Record<string, string | number> = {
        page: state.page,
        page_size: state.pageSize,
    };
    appendCommonProductFilterParams(params, state, capabilities);
    params.roots_only = state.viewMode === 'ROOT' ? 1 : 0;
    params.duplicates = state.duplicates ? 1 : 0;
    if (state.duplicates) {
        params.threshold = state.threshold;
        params.same_category_only = state.sameCategoryOnly ? 1 : 0;
    }
    const field = sanitizeProductSortField(state.sortField, options?.canViewCost, isRestrictedProductMode(state));
    const sort = formatProductSortParam(field, state.sortOrder);
    if (sort) {
        params.sort = sort;
    }
    return params;
}

export function buildProductsSummaryParams(
    state: ProductsQueryState,
): Record<string, string | number> {
    const params: Record<string, string | number> = {
        mode: state.viewMode,
        roots_only: state.viewMode === 'ROOT' ? 1 : 0,
        include_inactive: state.includeInactive ? 1 : 0,
        duplicates: state.duplicates ? 1 : 0,
    };
    if (state.duplicates) {
        params.threshold = state.threshold;
        params.same_category_only = state.sameCategoryOnly ? 1 : 0;
    }
    return params;
}

export function buildProductPrintParams(
    state: ProductsQueryState,
    priceMode: ProductPrintPriceMode,
    capabilities: {
        columnCategoryIds?: boolean;
    } = PRODUCTS_API_CAPABILITIES,
    options?: { canViewCost?: boolean },
): Record<string, string | number> {
    const params: Record<string, string | number> = {
        format: 'print',
        price_mode: priceMode,
    };
    if (isRestrictedProductMode(state)) throw new Error('Không hỗ trợ in danh sách gốc hoặc lọc trùng.');
    appendCommonProductFilterParams(params, state, capabilities);
    const sort = formatProductSortParam(state.sortField, state.sortOrder, options?.canViewCost ?? true);
    if (sort) {
        params.sort = sort;
    }
    return params;
}

export const MAX_SIMILAR_PAGE = 500;

export function parseProductExportRows(data: unknown): any[] | null {
    if (Array.isArray(data)) return data;
    if (data && typeof data === 'object' && 'items' in data && Array.isArray(data.items)) {
        return data.items;
    }
    return null;
}

export function buildProductSimilarParams(
    input: ProductSimilarParamsInput,
): Record<string, string | number> {
    const params: Record<string, string | number> = {
        name: input.name,
        threshold: input.threshold ?? 50,
        limit: Math.min(20, Math.max(1, Math.trunc(input.limit ?? 20))),
    };
    if (input.page != null) {
        params.page = Math.min(MAX_SIMILAR_PAGE, Math.max(1, Math.trunc(input.page)));
    }
    if (input.excludeId != null) {
        params.exclude_id = input.excludeId;
    }
    if (input.sameCategoryOnly) {
        params.same_category_only = 1;
    }
    if (input.categoryId != null) {
        params.category_id = input.categoryId;
    }
    if (input.includeInactive) {
        params.include_inactive = 1;
    }
    return params;
}

export function mergeSimilarModalItems<T extends { product?: { id?: number; sku?: string } }>(
    existing: T[],
    incoming: T[],
): { items: T[]; addedCount: number } {
    const seen = new Set<string>();
    for (const item of existing) {
        const key = item.product?.id != null ? `id:${item.product.id}` : `sku:${item.product?.sku ?? ''}`;
        seen.add(key);
    }
    const items = [...existing];
    let addedCount = 0;
    for (const item of incoming) {
        const key = item.product?.id != null ? `id:${item.product.id}` : `sku:${item.product?.sku ?? ''}`;
        if (!seen.has(key)) {
            seen.add(key);
            items.push(item);
            addedCount += 1;
        }
    }
    return { items, addedCount };
}

/**
 * Xác định trang hợp lệ sau khi tải dữ liệu:
 * - Nếu total === 0 và đang ở trang > 1: lùi về trang 1.
 * - Nếu trang hiện tại rỗng nhưng total > 0: lùi về trang cuối hợp lệ ceil(total / pageSize).
 * - Trả null nếu trang hiện tại đã hợp lệ.
 */
export function resolveValidPageAfterLoad(
    requestedPage: number,
    pageSize: number,
    itemsCount: number,
    total: number,
): number | null {
    const safePage = Math.max(1, Math.trunc(requestedPage));
    const safePageSize = Math.max(1, Math.trunc(pageSize));
    const safeTotal = Math.max(0, Math.trunc(total));

    if (safeTotal === 0) {
        return safePage > 1 ? 1 : null;
    }
    if (itemsCount === 0) {
        const lastValidPage = Math.max(1, Math.ceil(safeTotal / safePageSize));
        if (lastValidPage < safePage) {
            return lastValidPage;
        }
    }
    return null;
}

export function isRequestAbortedError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;
    const err = error as { name?: string; code?: string };
    return err.name === 'AbortError' || err.name === 'CanceledError' || err.code === 'ERR_CANCELED';
}

export class LatestRequestTracker {
    private seq = 0;
    private controller: AbortController | null = null;

    next(): { seq: number; signal: AbortSignal } {
        if (this.controller) {
            this.controller.abort();
        }
        this.controller = new AbortController();
        this.seq += 1;
        return { seq: this.seq, signal: this.controller.signal };
    }

    isCurrent(seq: number): boolean {
        return seq === this.seq;
    }

    isActive(): boolean {
        return this.controller !== null;
    }

    complete(seq: number): void {
        if (seq === this.seq) {
            this.controller = null;
        }
    }

    abort(): void {
        this.seq += 1;
        if (this.controller) {
            this.controller.abort();
            this.controller = null;
        }
    }
}

export function shouldShowBookingColumns({
    hasProduction,
    canViewProduction,
}: {
    hasProduction: boolean;
    canViewProduction: boolean;
}): boolean {
    return Boolean(hasProduction && canViewProduction);
}

export function resolveRefreshQueryState(
    currentQuery: ProductsQueryState,
    _startedQuery?: ProductsQueryState,
): ProductsQueryState {
    return currentQuery;
}

export function areProductsQueriesEqual(a: ProductsQueryState, b: ProductsQueryState): boolean {
    if (a === b) return true;
    return (
        a.page === b.page &&
        a.pageSize === b.pageSize &&
        a.viewMode === b.viewMode &&
        a.categoryId === b.categoryId &&
        a.kind === b.kind &&
        a.month === b.month &&
        a.duplicates === b.duplicates &&
        a.threshold === b.threshold &&
        a.sameCategoryOnly === b.sameCategoryOnly &&
        a.includeInactive === b.includeInactive &&
        a.q === b.q &&
        a.sortField === b.sortField &&
        a.sortOrder === b.sortOrder &&
        a.columnCategoryIds.length === b.columnCategoryIds.length &&
        a.columnCategoryIds.every((id, idx) => id === b.columnCategoryIds[idx])
    );
}

export function areProductsSummaryQueriesEqual(a: ProductsQueryState, b: ProductsQueryState): boolean {
    if (a === b) return true;
    if (a.includeInactive !== b.includeInactive) return false;
    if (a.duplicates !== b.duplicates) return false;
    if (!a.duplicates && !b.duplicates) return true;
    return (
        a.viewMode === b.viewMode &&
        a.threshold === b.threshold &&
        a.sameCategoryOnly === b.sameCategoryOnly
    );
}

export function shouldRefetchProductsList(
    prev: ProductsQueryState | null | undefined,
    next: ProductsQueryState,
): boolean {
    if (!prev) return true;
    return !areProductsQueriesEqual(prev, next);
}

export function shouldRefetchProductsSummary(
    prev: ProductsQueryState | null | undefined,
    next: ProductsQueryState,
): boolean {
    if (!prev) return true;
    return !areProductsSummaryQueriesEqual(prev, next);
}

/** Khoá truy vấn danh sách (ổn định, dùng để gắn dữ liệu/lỗi với đúng truy vấn). */
export function productsQueryKey(state: ProductsQueryState): string {
    return JSON.stringify([
        state.page, state.pageSize, state.viewMode, state.categoryId, state.columnCategoryIds,
        state.kind, state.month ?? null, state.duplicates, state.threshold, state.sameCategoryOnly,
        state.includeInactive, state.q, state.sortField, state.sortOrder,
    ]);
}

/**
 * Quyết định bảng hiển thị dòng hay trạng thái lỗi.
 * - Truy vấn hiện hành đã lỗi: ẩn dòng cũ, hiện lỗi + Thử lại.
 * - Đang tải (kể cả cùng truy vấn): giữ dòng cũ, không nhấp nháy.
 * - Không tải và dữ liệu không thuộc truy vấn hiện hành: không hiện dòng.
 */
export function resolveProductsListView(input: {
    currentKey: string;
    loadedKey: string | null;
    errorKey: string | null;
    loading: boolean;
}): { showRows: boolean; showError: boolean } {
    const showError = input.errorKey !== null && input.errorKey === input.currentKey;
    if (showError) return { showRows: false, showError: true };
    const showRows = input.loadedKey === input.currentKey || input.loading;
    return { showRows, showError: false };
}

/** Chỉ lấy các trường mà người dùng chưa đụng tới để điền từ chi tiết về chậm. */
export function pickUntouchedFields<T extends Record<string, any>>(
    values: T,
    isTouched: (name: string) => boolean,
): Partial<T> {
    const result: Partial<T> = {};
    for (const key of Object.keys(values) as (keyof T & string)[]) {
        if (!isTouched(key)) result[key] = values[key];
    }
    return result;
}

export function buildDescendantsCacheKey(rootId: number, showInactive: boolean): string {
    return `${Number(rootId)}:${showInactive ? 1 : 0}`;
}

export async function loadPatternSources<T extends { id: number }>(
    categoryId: number,
    editingId: number,
    fetchPage: (params: { page: number; page_size: number; category_id: number }) => Promise<{ items: T[]; total: number }>,
): Promise<T[]> {
    const rows: T[] = [];
    for (let page = 1; ; page++) {
        const { items, total } = await fetchPage({ page, page_size: 100, category_id: categoryId });
        rows.push(...items);
        if (!items.length || rows.length >= total) break;
    }
    return rows.filter(row => row.id !== editingId);
}

/** Cùng công thức với #745: ưu tiên số máy chủ tính sẵn, nếu không thì tồn trừ max(booking, đã duyệt). */
export function availableProductStock(row: {
    available_stock?: number | null;
    quantity_in_stock?: number;
    booking_stock?: number;
    approved_booking_stock?: number;
    display_booking_stock?: number;
    display_approved_booking_stock?: number;
}): number {
    return calculateAvailableStock({
        availableStock: row.available_stock,
        totalStock: row.quantity_in_stock,
        bookingStock: row.display_booking_stock ?? row.booking_stock,
        approvedBookingStock: row.display_approved_booking_stock ?? row.approved_booking_stock,
    });
}
