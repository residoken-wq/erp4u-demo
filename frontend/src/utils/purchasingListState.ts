import dayjs from 'dayjs';

export type PurchasingTab =
    | 'ALL'
    | 'MATERIAL'
    | 'OUTSOURCING'
    | 'POOLED'
    | 'REQ_NPL'
    | 'REQ_GC'
    | 'PURCHASE_RETURNS';

export type PurchasingListTab = 'ALL' | 'MATERIAL' | 'OUTSOURCING' | 'POOLED';

export type PurchasingSort =
    | 'created_at:desc'
    | 'created_at:asc'
    | 'po_code:desc'
    | 'po_code:asc'
    | 'total_amount:desc'
    | 'total_amount:asc';

export type SupplierFilter = 'ALL' | 'NONE' | number;

export interface PurchasingListState {
    activeTab: PurchasingTab;
    searchText: string;
    dateRange: [dayjs.Dayjs | null, dayjs.Dayjs | null];
    hideDelivered: boolean;
    supplierFilter: SupplierFilter;
    sort: PurchasingSort;
    page: number;
    pageSize: 20 | 50 | 100;
}

const VALID_TABS = new Set<string>([
    'ALL',
    'MATERIAL',
    'OUTSOURCING',
    'POOLED',
    'REQ_NPL',
    'REQ_GC',
    'PURCHASE_RETURNS',
]);

const VALID_SORTS = new Set<string>([
    'created_at:desc',
    'created_at:asc',
    'po_code:desc',
    'po_code:asc',
    'total_amount:desc',
    'total_amount:asc',
]);

const VALID_PAGE_SIZES = new Set<number>([20, 50, 100]);
const DATE_FORMAT = 'YYYY-MM-DD';

export function serializePurchasingListState(state: PurchasingListState): string {
    return JSON.stringify({
        ...state,
        dateRange: state.dateRange.map(date => date?.format(DATE_FORMAT) ?? null),
    });
}

function isDateString(value: unknown): value is string | null {
    return (
        value === null ||
        (typeof value === 'string' &&
            /^\d{4}-\d{2}-\d{2}$/.test(value) &&
            dayjs(value).format(DATE_FORMAT) === value)
    );
}

const MAX_PG_INT = 2147483647;
export const MAX_PO_SEARCH = 200;

function isValidSupplierFilter(value: unknown): value is SupplierFilter {
    return (
        value === 'ALL' ||
        value === 'NONE' ||
        (typeof value === 'number' && Number.isSafeInteger(value) && value > 0)
    );
}

export function parsePurchasingListState(raw: string | null): PurchasingListState | null {
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
        const {
            activeTab,
            searchText,
            dateRange,
            hideDelivered,
            supplierFilter,
            sort,
            page,
            pageSize,
        } = parsed;

        if (
            !VALID_TABS.has(activeTab) ||
            typeof searchText !== 'string' ||
            !Array.isArray(dateRange) ||
            dateRange.length !== 2 ||
            !dateRange.every(isDateString) ||
            typeof hideDelivered !== 'boolean' ||
            !isValidSupplierFilter(supplierFilter) ||
            !VALID_SORTS.has(sort) ||
            !Number.isSafeInteger(page) ||
            page < 1 ||
            !VALID_PAGE_SIZES.has(pageSize)
        ) {
            return null;
        }

        const [start, end] = dateRange;
        if (start && end && start > end) return null;

        return {
            activeTab,
            searchText: searchText.length <= MAX_PO_SEARCH ? searchText : '',
            dateRange: [start ? dayjs(start) : null, end ? dayjs(end) : null],
            hideDelivered,
            supplierFilter: typeof supplierFilter === 'number' && supplierFilter > MAX_PG_INT ? 'ALL' : supplierFilter,
            sort,
            page: page > MAX_PG_INT ? 1 : page,
            pageSize,
        };
    } catch {
        return null;
    }
}
