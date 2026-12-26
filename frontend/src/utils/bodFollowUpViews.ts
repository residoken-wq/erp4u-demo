import dayjs from 'dayjs';
import { formatVnDate, toVnDateString } from './dateUtils.ts';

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

export type BodPeriodMode = 'all' | 'year' | 'month' | 'custom';

export interface BodPeriodState {
    mode: BodPeriodMode;
    year: number;
    month: number | null;
    range: [dayjs.Dayjs | null, dayjs.Dayjs | null];
}

export const BOD_ALL_TIME_LABEL = 'Mọi thời gian';
export const BOD_ALL_TIME_TOOLTIP = 'Hiển thị toàn bộ dữ liệu, không lọc theo ngày';

export function bodYearPeriodLabel(year: number): string {
    return `Năm ${year}`;
}

export function bodYearPeriodTooltip(year: number): string {
    return `Lọc dữ liệu trong cả năm ${year} (01/01/${year} – 31/12/${year})`;
}

export function createInitialBodPeriod(year: number = dayjs().year()): BodPeriodState {
    return { mode: 'all', year, month: null, range: [null, null] };
}

export function selectBodMonth(state: BodPeriodState, month: number): BodPeriodState {
    const start = dayjs().year(state.year).month(month - 1).startOf('month');
    const end = dayjs().year(state.year).month(month - 1).endOf('month');
    return { mode: 'month', year: state.year, month, range: [start, end] };
}

export function selectBodYearScope(state: BodPeriodState, year: number = state.year): BodPeriodState {
    const start = dayjs().year(year).startOf('year');
    const end = dayjs().year(year).endOf('year');
    return { mode: 'year', year, month: null, range: [start, end] };
}

export function selectBodAllTime(state: BodPeriodState): BodPeriodState {
    return { mode: 'all', year: state.year, month: null, range: [null, null] };
}

export function changeBodYear(state: BodPeriodState, year: number): BodPeriodState {
    if (state.mode === 'month' && state.month != null) {
        return selectBodMonth({ ...state, year }, state.month);
    }
    return selectBodYearScope(state, year);
}

export function setBodCustomRange(
    state: BodPeriodState,
    dates: [dayjs.Dayjs | null, dayjs.Dayjs | null] | null,
): BodPeriodState {
    if (!dates || (!dates[0] && !dates[1])) {
        return selectBodAllTime(state);
    }
    return { mode: 'custom', year: state.year, month: null, range: dates };
}

/**
 * Check whether an order timestamp or YYYY-MM-DD date string falls inside the selected
 * inclusive calendar range [start, end] using Asia/Ho_Chi_Minh calendar dates.
 */
export function isWithinBodDateRange(
    value: unknown,
    range: [dayjs.Dayjs | null, dayjs.Dayjs | null],
): boolean {
    if (!range[0] || !range[1]) return true;
    const vnDate = toVnDateString(value);
    if (!vnDate) return false;
    const start = range[0].format('YYYY-MM-DD');
    const end = range[1].format('YYYY-MM-DD');
    return vnDate >= start && vnDate <= end;
}

export type FollowUpColumnKey =
    | 'care'
    | 'design'
    | 'npl'
    | 'production'
    | 'debt'
    | 'photo'
    | 'delivery'
    | 'other'
    | 'other2';

const FOLLOW_UP_COLUMN_FIELDS: Record<FollowUpColumnKey, readonly string[]> = {
    care: ['care_note', 'next_action', 'due_date', 'blocker'],
    design: ['design_note', 'design_checkboxes'],
    npl: ['npl_note', 'npl_checkboxes'],
    production: ['prod_note', 'prod_checkboxes'],
    debt: ['debt_note'],
    photo: ['photo_note'],
    delivery: ['delivery_note'],
    other: ['other_note'],
    other2: ['other2_note'],
};

/**
 * Parses a stored BOD due_date value into a valid Dayjs instance or null.
 */
export function parseValidBodDueDate(value: unknown): dayjs.Dayjs | null {
    if (!value) return null;
    if (dayjs.isDayjs(value)) {
        return value.isValid() ? value : null;
    }
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (!trimmed) return null;
        if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(trimmed)) {
            const validDate = toVnDateString(trimmed);
            if (!validDate) return null;
            const parsed = dayjs(validDate);
            return parsed.isValid() ? parsed : null;
        }
    }
    const parsed = dayjs(value as dayjs.ConfigType);
    return parsed.isValid() ? parsed : null;
}

/**
 * Formats a stored BOD due_date value to DD/MM/YYYY only when valid.
 */
export function formatBodDueDate(value: unknown, fallback = '—'): string {
    if (!value) return fallback;
    if (dayjs.isDayjs(value)) {
        return value.isValid() ? formatVnDate(value.toDate(), fallback) : fallback;
    }
    const parsed = dayjs(value as dayjs.ConfigType);
    if (!parsed.isValid()) return fallback;
    return formatVnDate(value, fallback);
}

/**
 * Builds a minimal bod_follow_up patch containing only fields belonging to the edited column.
 */
export function buildBodFollowUpPatch(
    column: FollowUpColumnKey | null,
    values: Record<string, any> | null | undefined,
): Record<string, any> {
    if (!column || !values || typeof values !== 'object') return {};
    const allowedFields = FOLLOW_UP_COLUMN_FIELDS[column] || [];
    const patch: Record<string, any> = {};

    for (const key of allowedFields) {
        if (values[key] !== undefined) {
            patch[key] = values[key];
        }
    }

    if (column === 'care') {
        const parsedDue = parseValidBodDueDate(values.due_date);
        patch.due_date = parsedDue ? parsedDue.format('YYYY-MM-DD') : null;
        patch.next_action = typeof values.next_action === 'string' ? values.next_action.trim() : '';
        patch.blocker = typeof values.blocker === 'string' ? values.blocker.trim() : '';
    }

    return patch;
}
