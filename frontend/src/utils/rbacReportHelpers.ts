export interface NormalizedRbacReport<T> {
    items: T[];
    truncated: boolean;
}

export const RBAC_REPORT_TRUNCATED_VIEW_WARNING =
    'Dữ liệu báo cáo chỉ gồm 1.000 nhóm đầu. Hãy thu hẹp bộ lọc để xem đầy đủ.';

export const RBAC_REPORT_TRUNCATED_EXPORT_WARNING =
    'Dữ liệu xuất Excel chỉ gồm 1.000 nhóm đầu. Hãy thu hẹp bộ lọc để xuất đầy đủ.';

export function normalizeRbacReportPayload<T>(payload: unknown): NormalizedRbacReport<T> {
    if (Array.isArray(payload)) {
        return { items: payload as T[], truncated: false };
    }
    if (payload && typeof payload === 'object') {
        const record = payload as { items?: unknown; truncated?: unknown };
        const items = Array.isArray(record.items) ? (record.items as T[]) : [];
        return { items, truncated: Boolean(record.truncated) };
    }
    return { items: [], truncated: false };
}
