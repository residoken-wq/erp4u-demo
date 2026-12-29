import { catalogListParams } from './catalogLifecycle.ts';

export const CUSTOMER_PAGE_SIZE = 10;
export const CUSTOMER_SEARCH_DEBOUNCE_MS = 300;

export interface CustomerPageState {
    page: number;
    pageSize: number;
    q: string;
    sortOrder: 'ascend' | 'descend';
    showInactive: boolean;
}

export function customerPageParams(s: CustomerPageState): Record<string, string> {
    const params: Record<string, string> = {
        ...catalogListParams(s.showInactive),
        page: String(s.page),
        page_size: String(s.pageSize),
        sort: s.sortOrder === 'ascend' ? 'id:asc' : 'id:desc',
    };
    if (s.q) params.q = s.q;
    return params;
}

/** Trang cuối hợp lệ cho total hiện tại (tối thiểu 1). */
export function lastValidPage(total: number, pageSize: number): number {
    return Math.max(1, Math.ceil(Math.max(0, total) / Math.max(1, pageSize)));
}

/** Trang rỗng vượt quá trang cuối (kể cả total = 0): trả trang cần lùi về, ngược lại null. */
export function pageToRetreatTo(page: number, total: number, itemCount: number, pageSize: number): number | null {
    if (itemCount > 0) return null;
    const last = lastValidPage(total, pageSize);
    return page > last ? last : null;
}

/** Tạo bộ đánh số lượt: chỉ lượt mới nhất được áp dụng; có AbortController cho lượt trước. */
export function createLatestGate() {
    let turn = 0;
    let ctrl: AbortController | null = null;
    return {
        cancel() {
            ++turn;
            ctrl?.abort();
            ctrl = null;
        },
        begin() {
            ctrl?.abort();
            ctrl = new AbortController();
            const mine = ++turn;
            return { signal: ctrl.signal, isCurrent: () => mine === turn };
        },
    };
}

export type CustomerPageResult = { items: any[]; total: number };

/** Tải một trang; báo trang cần lùi để effect tải đúng một lần. Trả null nếu phản hồi đã cũ. */
export async function loadCustomerPage(
    get: (params: Record<string, string>, signal: AbortSignal) => Promise<CustomerPageResult>,
    state: CustomerPageState,
    gate: ReturnType<typeof createLatestGate>,
): Promise<{ items: any[]; total: number; page: number } | null> {
    const t = gate.begin();
    const res = await get(customerPageParams(state), t.signal);
    if (!t.isCurrent()) return null;
    const back = pageToRetreatTo(state.page, res.total, res.items.length, state.pageSize);
    return { ...res, page: back ?? state.page };
}

/** Tham số lookup công ty mẹ theo q, tách khỏi trạng thái bảng. */
export function parentLookupParams(q: string, showInactive: boolean): Record<string, string> {
    return customerPageParams({ page: 1, pageSize: 20, q: q.trim() ? q : '', sortOrder: 'descend', showInactive });
}
