import { createLatestGate, pageToRetreatTo } from './customerPaging.ts';

export const LOG_PAGE_SIZE = 20;

export interface ActivityLogPageResult<T = any> {
    items: T[];
    total: number;
}

export function activityLogPageParams(page: number, limit: number): Record<string, string> {
    return {
        page: String(page),
        limit: String(limit),
    };
}

/** Tải một trang nhật ký hoạt động; trả null nếu lượt gọi đã bị lượt mới hơn thay thế. */
export async function loadActivityLogsPage<T = any>(
    get: (params: Record<string, string>, signal: AbortSignal) => Promise<ActivityLogPageResult<T>>,
    page: number,
    limit: number,
    gate: ReturnType<typeof createLatestGate>,
): Promise<{ items: T[]; total: number; page: number } | null> {
    const t = gate.begin();
    const res = await get(activityLogPageParams(page, limit), t.signal);
    if (!t.isCurrent()) return null;
    const items = Array.isArray(res?.items) ? res.items : [];
    const total = Number(res?.total ?? 0);
    const back = pageToRetreatTo(page, total, items.length, limit);
    return { items, total, page: back ?? page };
}
