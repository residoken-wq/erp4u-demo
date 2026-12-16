// Helper thuần cho cảnh báo đơn lỗi hiệu ứng sau tạo đơn (checklist, nhật ký, thông báo người phụ trách).

export type PostCreateAttentionItem = {
    id: number;
    order_code: string;
    status: string;
    post_create_status: string;
    post_create_attempts: number;
    post_create_last_attempt_at: string | null;
    post_create_error: string | null;
    order_date: string | null;
};

export type PostCreateAttentionResponse = {
    total: number;
    items: PostCreateAttentionItem[];
};

export const POST_CREATE_RETRYABLE_STATUSES = ['FAILED', 'NEEDS_ATTENTION'];

export function isPostCreateRetryable(status: string | null | undefined): boolean {
    return POST_CREATE_RETRYABLE_STATUSES.includes(String(status || ''));
}

export function postCreateStatusLabel(status: string | null | undefined): { label: string; color: string } {
    switch (status) {
        case 'FAILED':
            return { label: 'Lỗi, đang chờ tự thử lại', color: 'orange' };
        case 'NEEDS_ATTENTION':
            return { label: 'Cần xử lý', color: 'red' };
        case 'RUNNING':
            return { label: 'Đang chạy', color: 'blue' };
        case 'PENDING':
            return { label: 'Chờ chạy', color: 'default' };
        case 'COMPLETED':
            return { label: 'Hoàn tất', color: 'green' };
        default:
            return { label: String(status || '-'), color: 'default' };
    }
}

/** Chuẩn hoá phản hồi API; dữ liệu lạ coi như không có đơn nào. */
export function normalizeAttentionResponse(data: unknown): PostCreateAttentionResponse {
    const raw = (data && typeof data === 'object' ? data : {}) as Partial<PostCreateAttentionResponse>;
    const items = Array.isArray(raw.items) ? raw.items : [];
    const total = Number.isFinite(Number(raw.total)) ? Math.max(Number(raw.total), items.length) : items.length;
    return { total, items };
}

/** Ẩn cảnh báo khi không có đơn lỗi hoặc người dùng không có quyền (403) / gọi lỗi. */
export function shouldShowAttentionAlert(total: number, errorStatus?: number | null): boolean {
    if (errorStatus != null) return false;
    return Number(total) > 0;
}

/** Tóm tắt lỗi ngắn gọn cho bảng; đầy đủ hiển thị trong tooltip. */
export function shortenPostCreateError(err: string | null | undefined, max = 80): string {
    const text = String(err || '').trim();
    if (!text) return '-';
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
