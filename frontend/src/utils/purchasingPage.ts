import type dayjs from 'dayjs';
import type {
    PurchasingListTab,
    PurchasingSort,
    PurchasingTab,
    SupplierFilter,
} from './purchasingListState.ts';

export interface PurchasingSupplierGroup {
    supplier_id: number | null;
    name: string;
    count: number;
}

export interface PurchasingPageFilters {
    tab: PurchasingListTab;
    searchText: string;
    dateRange: [dayjs.Dayjs | null, dayjs.Dayjs | null];
    hideDelivered: boolean;
    supplierFilter: SupplierFilter;
    sort: PurchasingSort;
}

export interface PurchasingPageResponse {
    items: any[];
    total: number;
    supplier_groups?: PurchasingSupplierGroup[];
}

export function isPagedPurchasingTab(tab: PurchasingTab): tab is PurchasingListTab {
    return tab === 'ALL' || tab === 'MATERIAL' || tab === 'OUTSOURCING' || tab === 'POOLED';
}

export function supportsSupplierAndHideDelivered(tab: PurchasingTab): tab is 'MATERIAL' | 'OUTSOURCING' {
    return tab === 'MATERIAL' || tab === 'OUTSOURCING';
}

export function purchasingPageParams(
    { tab, searchText, dateRange: [from, to], hideDelivered, supplierFilter, sort }: PurchasingPageFilters,
    page: number,
    pageSize: number,
) {
    const withSupplierScope = supportsSupplierAndHideDelivered(tab);
    return {
        page,
        page_size: pageSize,
        sort,
        ...(tab !== 'ALL' ? { type: tab } : {}),
        ...(searchText.trim() ? { q: searchText } : {}),
        ...(from && to ? { date_from: from.format('YYYY-MM-DD'), date_to: to.format('YYYY-MM-DD') } : {}),
        ...(withSupplierScope
            ? {
                  hide_delivered: hideDelivered ? '1' : '0',
                  supplier_groups: '1',
                  ...(supplierFilter === 'NONE'
                      ? { supplier_id: 'none' }
                      : typeof supplierFilter === 'number'
                        ? { supplier_id: supplierFilter }
                        : {}),
              }
            : {}),
    };
}

export function purchasingPageFallback(
    page: number,
    pageSize: number,
    { items, total }: { items: unknown[]; total: number },
): number {
    if (items.length || page <= 1) return page;
    return Math.max(1, Math.min(page - 1, Math.ceil(total / pageSize)));
}

export function createPurchasingPageGate() {
    let latest = 0;
    return {
        reset() {
            ++latest;
        },
        begin() {
            const turn = ++latest;
            return {
                current: () => turn === latest,
                cancel() {
                    if (turn === latest) ++latest;
                },
                accept(data: PurchasingPageResponse): PurchasingPageResponse | undefined {
                    if (turn !== latest) return undefined;
                    if (
                        !data ||
                        !Array.isArray(data.items) ||
                        !Number.isSafeInteger(data.total) ||
                        data.total < 0 ||
                        (data.supplier_groups !== undefined && !Array.isArray(data.supplier_groups))
                    ) {
                        throw new Error('Dữ liệu trang đơn mua hàng không hợp lệ');
                    }
                    return data;
                },
            };
        },
    };
}

export type PurchasingSortField = 'created_at' | 'po_code' | 'total_amount';

export function sortToAntdOrder(
    sort: PurchasingSort,
    field: PurchasingSortField,
): 'ascend' | 'descend' | undefined {
    const [activeField, dir] = sort.split(':');
    if (activeField !== field) return undefined;
    return dir === 'asc' ? 'ascend' : 'descend';
}

export function antdSorterToPurchasingSort(sorter: unknown): PurchasingSort {
    const candidate = Array.isArray(sorter) ? sorter[0] : sorter;
    if (!candidate || typeof candidate !== 'object') return 'created_at:desc';
    const { field, columnKey, order } = candidate as {
        field?: unknown;
        columnKey?: unknown;
        order?: 'ascend' | 'descend' | null;
    };
    if (order !== 'ascend' && order !== 'descend') return 'created_at:desc';
    const key = typeof field === 'string' ? field : typeof columnKey === 'string' ? columnKey : '';
    if (key !== 'created_at' && key !== 'po_code' && key !== 'total_amount') {
        return 'created_at:desc';
    }
    return `${key}:${order === 'ascend' ? 'asc' : 'desc'}` as PurchasingSort;
}

export function buildSupplierFilterOptions(
    groups: PurchasingSupplierGroup[],
    currentFilter: SupplierFilter,
): Array<{ value: SupplierFilter; label: string }> {
    const totalCount = groups.reduce((sum, g) => sum + Number(g.count || 0), 0);
    const options: Array<{ value: SupplierFilter; label: string }> = [
        {
            value: 'ALL',
            label: groups.length > 0 ? `Tất cả NCC (${totalCount})` : 'Tất cả NCC',
        },
    ];

    let noneGroup: PurchasingSupplierGroup | undefined;
    const seenIds = new Set<number>();

    for (const g of groups) {
        if (g.supplier_id === null) {
            noneGroup = g;
            continue;
        }
        seenIds.add(g.supplier_id);
        options.push({
            value: g.supplier_id,
            label: `${g.name} (${Number(g.count || 0)})`,
        });
    }

    options.push({
        value: 'NONE',
        label: noneGroup ? `Chưa chỉ định NCC (${Number(noneGroup.count || 0)})` : 'Chưa chỉ định NCC (0)',
    });

    if (typeof currentFilter === 'number' && !seenIds.has(currentFilter)) {
        options.push({
            value: currentFilter,
            label: `NCC #${currentFilter} (0)`,
        });
    }

    return options;
}

export function mergePageSelection<T extends { id: number }>(
    existingSelected: T[],
    pageRows: T[],
    nextPageSelectedKeys: ReadonlyArray<string | number | bigint>,
): T[] {
    const pageRowIds = new Set(pageRows.map((r) => r.id));
    const selectedKeySet = new Set(nextPageSelectedKeys.map((k) => Number(k)));
    const keptFromOtherPages = existingSelected.filter((r) => !pageRowIds.has(r.id));
    const selectedOnPage = pageRows.filter((r) => selectedKeySet.has(r.id));

    const result: T[] = [];
    const seen = new Set<number>();
    for (const row of [...keptFromOtherPages, ...selectedOnPage]) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        result.push(row);
    }
    return result;
}

type SelectablePO = { id: number; po_code?: string; status: string; type: string; parent_po_id?: number | null };

export function reconcilePurchasingSelection<T extends SelectablePO>(selected: T[], rows: T[], complete = false) {
    const fresh = new Map(rows.map(row => [row.id, row]));
    const kept: T[] = [];
    const removed: string[] = [];
    for (const old of selected) {
        const row = fresh.get(old.id);
        if (!row && !complete) kept.push(old);
        else if (row && row.status === 'DRAFT' && row.type === old.type && row.type !== 'POOLED' && row.parent_po_id == null) kept.push(row);
        else removed.push(row?.po_code || old.po_code || '#' + old.id);
    }
    return { kept, removed };
}

export function batchDeleteWarning(count: number, deleted: number, skipped: { id: number; po_code?: string; reason: string }[] = []) {
    if (deleted >= count && !skipped.length) return '';
    const details = skipped.map(row => (row.po_code || '#' + row.id) + ': ' + row.reason);
    return 'Không xóa được ' + Math.max(count - deleted, skipped.length) + ' PO. ' +
        (details.join('; ') || 'Máy chủ không trả lý do.');
}
