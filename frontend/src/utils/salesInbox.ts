import { isQuoteRow } from './quoteViews.ts';

export type SalesInboxScope = 'MINE' | 'TEAM';

export const DEFAULT_LEAD_IDLE_DAYS = 3;
export const SALES_INBOX_PREVIEW_LIMIT = 5;

const MS_PER_DAY = 86_400_000;
const CLOSED_LEAD_STATUSES = new Set(['WON', 'LOST']);
const EXCLUDED_DELIVERY_STATUSES = new Set([
    'QUOTATION',
    'DELIVERED',
    'COMPLETED',
    'CANCELLED',
]);

const vnDateKeyFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
});

export interface InboxOwnerRef {
    id?: number | null;
    full_name?: string | null;
    username?: string | null;
}

export interface InboxLeadHistoryEntry {
    date?: string | Date | null;
    timestamp?: string | Date | null;
    note?: string | null;
    action?: string | null;
}

export interface InboxLeadRecord {
    id: number;
    code?: string | null;
    name?: string | null;
    phone?: string | null;
    type?: string | null;
    lead_status?: string | null;
    potential_value?: number | string | null;
    assigned_to_id?: number | null;
    assigned_to?: InboxOwnerRef | null;
    history?: InboxLeadHistoryEntry[] | null;
    updated_at?: string | Date | null;
    created_at?: string | Date | null;
    is_active?: boolean | null;
}

export interface InboxOrderRecord {
    id: number;
    order_code?: string | null;
    status?: string | null;
    order_date?: string | Date | null;
    created_at?: string | Date | null;
    delivery_date?: string | Date | null;
    total_amount?: number | string | null;
    customer_name?: string | null;
    customer?: { id?: number | null; name?: string | null } | null;
    assigned_to_id?: number | null;
    assigned_to?: InboxOwnerRef | null;
}

export function readSalesInboxOrders(data: unknown): InboxOrderRecord[] {
    if (!data || typeof data !== 'object') return [];
    const { quotations, overdue } = data as { quotations?: unknown; overdue?: unknown };
    return [
        ...(Array.isArray(quotations) ? quotations : []),
        ...(Array.isArray(overdue) ? overdue : []),
    ];
}

export interface IdleLeadItem {
    lead: InboxLeadRecord;
    idleDays: number;
    lastActivityAt: string;
    ownerName: string;
}

export interface OpenQuotationItem {
    order: InboxOrderRecord;
    createdAtMs: number;
    createdAtRaw: string | Date | null;
    totalAmount: number;
    customerName: string;
    ownerName: string;
}

export interface OverdueDeliveryItem {
    order: InboxOrderRecord;
    deliveryDateKey: string;
    overdueDays: number;
    customerName: string;
    ownerName: string;
}

function parseTimestampMs(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const ms = value instanceof Date ? value.getTime() : Date.parse(String(value));
    return Number.isFinite(ms) ? ms : null;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;
    const dt = new Date(Date.UTC(year, month - 1, day));
    return (
        dt.getUTCFullYear() === year &&
        dt.getUTCMonth() === month - 1 &&
        dt.getUTCDate() === day
    );
}

/**
 * Normalizes a date value to calendar YYYY-MM-DD in Asia/Ho_Chi_Minh timezone.
 * Preserves bare YYYY-MM-DD date strings without shifting across timezones.
 */
export function toVnDateKey(value: unknown): string | null {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (!trimmed) return null;
        const bare = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
        if (bare) {
            const year = Number(bare[1]);
            const month = Number(bare[2]);
            const day = Number(bare[3]);
            if (!isValidCalendarDate(year, month, day)) return null;
            return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        }
    }
    const ms = parseTimestampMs(value);
    if (ms === null) return null;
    return vnDateKeyFormatter.format(new Date(ms));
}

function diffCalendarDays(fromKey: string, toKey: string): number {
    const [y1, m1, d1] = fromKey.split('-').map(Number);
    const [y2, m2, d2] = toKey.split('-').map(Number);
    const t1 = Date.UTC(y1, m1 - 1, d1);
    const t2 = Date.UTC(y2, m2 - 1, d2);
    return Math.round((t2 - t1) / MS_PER_DAY);
}

export function getAssignedUserId(
    record: { assigned_to_id?: number | null; assigned_to?: { id?: number | null } | null } | null | undefined,
): number | null {
    const raw = record?.assigned_to_id ?? record?.assigned_to?.id;
    if (raw === null || raw === undefined || String(raw).trim() === '') return null;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function getOwnerDisplayName(
    record: { assigned_to?: InboxOwnerRef | null } | null | undefined,
): string {
    return record?.assigned_to?.full_name || record?.assigned_to?.username || 'Chưa gán';
}

export function matchesInboxScope(
    record: { assigned_to_id?: number | null; assigned_to?: { id?: number | null } | null } | null | undefined,
    scope: SalesInboxScope,
    currentUserId: number | null | undefined,
): boolean {
    if (scope === 'TEAM') return true;
    if (!currentUserId || !Number.isSafeInteger(currentUserId) || currentUserId <= 0) {
        return false;
    }
    return getAssignedUserId(record) === currentUserId;
}

/**
 * Resolves the latest recorded activity timestamp for a lead from its history entries,
 * falling back to `updated_at` or `created_at` when history is empty.
 */
export function getLeadLastActivityMs(lead: InboxLeadRecord | null | undefined): number | null {
    if (!lead) return null;
    let latestHistoryMs: number | null = null;
    if (Array.isArray(lead.history)) {
        for (const entry of lead.history) {
            const ms = parseTimestampMs(entry?.timestamp ?? entry?.date);
            if (ms !== null && (latestHistoryMs === null || ms > latestHistoryMs)) {
                latestHistoryMs = ms;
            }
        }
    }
    if (latestHistoryMs !== null) return latestHistoryMs;
    return parseTimestampMs(lead.updated_at) ?? parseTimestampMs(lead.created_at);
}

export interface InboxFilterOptions {
    scope: SalesInboxScope;
    currentUserId?: number | null;
    now?: Date | string | number;
    minIdleDays?: number;
}

/**
 * Filters active open leads (`type === 'LEAD'`, not `WON`/`LOST`) whose last recorded
 * activity is at least `minIdleDays` (default 3) days old, sorted most idle first.
 */
export function selectIdleLeads(
    leads: readonly InboxLeadRecord[] | null | undefined,
    options: InboxFilterOptions,
): IdleLeadItem[] {
    if (!Array.isArray(leads)) return [];
    const nowMs = parseTimestampMs(options.now ?? new Date()) ?? Date.now();
    const minIdleDays = Math.max(0, Math.trunc(options.minIdleDays ?? DEFAULT_LEAD_IDLE_DAYS));

    const result: Array<IdleLeadItem & { _lastMs: number }> = [];
    for (const lead of leads) {
        if (!lead || lead.type !== 'LEAD' || lead.is_active === false) continue;
        const status = String(lead.lead_status || 'NEW').toUpperCase();
        if (CLOSED_LEAD_STATUSES.has(status)) continue;
        if (!matchesInboxScope(lead, options.scope, options.currentUserId)) continue;

        const lastMs = getLeadLastActivityMs(lead);
        if (lastMs === null) continue;

        const idleDays = Math.max(0, Math.floor((nowMs - lastMs) / MS_PER_DAY));
        if (idleDays < minIdleDays) continue;

        result.push({
            lead,
            idleDays,
            lastActivityAt: new Date(lastMs).toISOString(),
            ownerName: getOwnerDisplayName(lead),
            _lastMs: lastMs,
        });
    }

    result.sort((a, b) => {
        if (b.idleDays !== a.idleDays) return b.idleDays - a.idleDays;
        if (a._lastMs !== b._lastMs) return a._lastMs - b._lastMs;
        return Number(a.lead.id) - Number(b.lead.id);
    });

    return result.map(({ _lastMs: _ignored, ...item }) => item);
}

/**
 * Filters open quotations (`status === 'QUOTATION'`), sorted oldest first.
 */
export function selectOpenQuotations(
    orders: readonly InboxOrderRecord[] | null | undefined,
    options: Pick<InboxFilterOptions, 'scope' | 'currentUserId'>,
): OpenQuotationItem[] {
    if (!Array.isArray(orders)) return [];

    const result: OpenQuotationItem[] = [];
    for (const order of orders) {
        if (!order || !isQuoteRow(order, 'open')) continue;
        if (!matchesInboxScope(order, options.scope, options.currentUserId)) continue;

        const rawDate = order.order_date ?? order.created_at ?? null;
        const createdAtMs = parseTimestampMs(rawDate) ?? Number.MAX_SAFE_INTEGER;
        const parsedTotal = Number(order.total_amount ?? 0);

        result.push({
            order,
            createdAtMs,
            createdAtRaw: rawDate,
            totalAmount: Number.isFinite(parsedTotal) ? parsedTotal : 0,
            customerName: order.customer?.name || order.customer_name || 'Khách lẻ',
            ownerName: getOwnerDisplayName(order),
        });
    }

    result.sort((a, b) => {
        if (a.createdAtMs !== b.createdAtMs) return a.createdAtMs - b.createdAtMs;
        return Number(a.order.id) - Number(b.order.id);
    });

    return result;
}

/**
 * Filters confirmed sales orders not yet fully delivered (`status` outside
 * QUOTATION/DELIVERED/COMPLETED/CANCELLED) that have a valid `delivery_date` strictly
 * earlier than today's VN calendar date, sorted most overdue first.
 */
export function selectOverdueDeliveryOrders(
    orders: readonly InboxOrderRecord[] | null | undefined,
    options: Pick<InboxFilterOptions, 'scope' | 'currentUserId' | 'now'>,
): OverdueDeliveryItem[] {
    if (!Array.isArray(orders)) return [];
    const todayKey = toVnDateKey(options.now ?? new Date());
    if (!todayKey) return [];

    const result: OverdueDeliveryItem[] = [];
    for (const order of orders) {
        if (!order || !order.status || EXCLUDED_DELIVERY_STATUSES.has(order.status)) continue;
        if (!matchesInboxScope(order, options.scope, options.currentUserId)) continue;

        const deliveryDateKey = toVnDateKey(order.delivery_date);
        if (!deliveryDateKey || deliveryDateKey >= todayKey) continue;

        const overdueDays = diffCalendarDays(deliveryDateKey, todayKey);
        if (overdueDays <= 0) continue;

        result.push({
            order,
            deliveryDateKey,
            overdueDays,
            customerName: order.customer?.name || order.customer_name || 'Khách lẻ',
            ownerName: getOwnerDisplayName(order),
        });
    }

    result.sort((a, b) => {
        if (b.overdueDays !== a.overdueDays) return b.overdueDays - a.overdueDays;
        return Number(a.order.id) - Number(b.order.id);
    });

    return result;
}

export function readCurrentUserId(): number | null {
    if (typeof localStorage === 'undefined') return null;
    try {
        const raw = localStorage.getItem('user');
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        const id = Number(parsed?.id);
        return Number.isSafeInteger(id) && id > 0 ? id : null;
    } catch {
        return null;
    }
}
