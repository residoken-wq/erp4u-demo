// Helper thuần cho deep link nội bộ (không phụ thuộc React/import.meta).

/** Chỉ cho phép đường dẫn nội bộ dạng "/abc"; chặn "//host", "http:", "javascript:". */
export function safeInternalPath(url: unknown): string | null {
    if (typeof url !== 'string') return null;
    const v = url.trim();
    if (!v.startsWith('/') || v.startsWith('//') || v.includes('\\')) return null;
    if (/[\u0000-\u001f]/.test(v)) return null;
    return v;
}

/** API_URL có thể là "/api" hoặc "https://host/api" -> trả về gốc không có hậu tố /api. */
export function apiOrigin(apiUrl: string): string {
    return apiUrl.replace(/\/+$/, '').replace(/\/api$/, '');
}

/** Link chi tiết đơn ở trang /orders, giữ tab/highlight. */
export function ordersLink(orderId: unknown, tab?: string | null, highlight?: string | null): string | null {
    if (orderId === null || orderId === undefined || orderId === '') return null;
    const p = new URLSearchParams();
    p.set('order', String(orderId));
    if (tab) p.set('tab', tab);
    if (highlight) p.set('highlight', highlight);
    return `/orders?${p.toString()}`;
}

/** Link tới khách ở /sales (CrmPage đọc ?customer=). Thiếu id -> null. */
export function salesCustomerLink(customerId: unknown): string | null {
    const n = Number(customerId);
    return Number.isInteger(n) && n > 0 ? `/sales?customer=${n}` : null;
}

/** Link portal; thiếu uuid/token -> null. */
export function portalLink(origin: string, kind: 'po' | 'recruitment', id: unknown): string | null {
    if (typeof id !== 'string' || !id.trim()) return null;
    return `${origin}/portal/${kind}/${encodeURIComponent(id.trim())}`;
}
