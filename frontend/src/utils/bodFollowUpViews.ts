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
