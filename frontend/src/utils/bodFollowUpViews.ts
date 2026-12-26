export const bodViews = {
    attention: 'Cần chú ý',
    all: 'Tất cả',
    overdue: 'Quá hạn',
    missing: 'Chưa có hành động',
    done: 'Đã xong',
};

export type BodView = keyof typeof bodViews;

type FollowUpRow = {
    status?: string;
    bod_follow_up?: {
        next_action?: string | null;
        due_date?: string | null;
        blocker?: string | null;
    } | null;
};

// Calendar dates are stored without time. UTC arithmetic avoids clock changes.
function calendarDay(value?: string | null) {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
    return date.getTime() / 86400000;
}

export function classifyFollowUp(row: FollowUpRow, today: string) {
    const follow = row.bod_follow_up;
    const done = row.status === 'COMPLETED';
    const due = calendarDay(follow?.due_date);
    const now = calendarDay(today);
    const days = due === null || now === null || done ? null : due - now;
    const overdue = days !== null && days < 0;
    const soon = days !== null && days >= 0 && days <= 3;
    const missing = !done && !follow?.next_action?.trim();
    const blocked = !done && !!follow?.blocker?.trim();
    return { all: true, attention: overdue || missing || blocked, overdue, missing, done, soon };
}

type FollowUpOwner = {
    id?: number | null;
    full_name?: string | null;
    username?: string | null;
} | null;

type FollowUpOwnerRow = {
    assigned_to_id?: number | null;
    assigned_to?: FollowUpOwner;
    customer?: {
        assigned_to?: FollowUpOwner;
    } | null;
};

export function ownerName(row?: FollowUpOwnerRow | null): string {
    if (!row) return 'Chưa phân công';
    const owner = row.assigned_to || (!row.assigned_to_id ? row.customer?.assigned_to : null);
    return owner?.full_name?.trim() || owner?.username?.trim() || 'Chưa phân công';
}

const PURCHASE_ORDER_STATUS: Record<string, { color: string; label: string }> = {
    DRAFT: { color: 'default', label: 'Nháp' },
    SENT: { color: 'blue', label: 'Đã gửi' },
    CONFIRMED: { color: 'purple', label: 'Đã xác nhận' },
    ORDERED: { color: 'geekblue', label: 'Đã đặt' },
    PARTIAL_DELIVERED: { color: 'orange', label: 'Giao 1 phần' },
    DELIVERED: { color: 'cyan', label: 'Đã giao đủ' },
    COMPLETED: { color: 'green', label: 'Hoàn thành' },
    CANCELLED: { color: 'red', label: 'Đã hủy' },
};

export function purchaseOrderStatus(status?: string | null) {
    return PURCHASE_ORDER_STATUS[status || ''] ?? { color: 'default', label: 'Chưa xác định' };
}

const GOODS_ISSUE_STATUS: Record<string, { color: string; label: string }> = {
    DRAFT: { color: 'blue', label: 'Nháp' },
    CONFIRMED: { color: 'orange', label: 'Đã duyệt (Chờ giao)' },
    DELIVERED: { color: 'green', label: 'Đã nhận (NCC)' },
    COMPLETED: { color: 'green', label: 'Hoàn thành' },
    CANCELLED: { color: 'red', label: 'Đã hủy' },
};

export function goodsIssueStatus(status?: string | null) {
    return GOODS_ISSUE_STATUS[status || ''] ?? { color: 'default', label: 'Chưa xác định' };
}
