import { vnCalendarDay } from './dateUtils.ts';
import { salesOrderStatus, salesOrderStatusOptions } from './salesOrderStatus.ts';
import dayjs from 'dayjs';
import isBetween from 'dayjs/plugin/isBetween.js';

dayjs.extend(isBetween);

export const salesGroups = [
    { value: 'ALL', label: 'Tất cả' },
    { value: 'QUOTATION', label: salesOrderStatus('QUOTATION').label },
    { value: 'PROCESSING', label: 'Đang xử lý' },
    { value: 'DELIVERED', label: salesOrderStatus('DELIVERED').label },
    { value: 'COMPLETED', label: salesOrderStatus('COMPLETED').label },
] as const;

// Nhãn và màu trạng thái lấy từ một nguồn chung (salesOrderStatus.ts) cho mọi màn hình.
export function getSalesOrderStatusMeta(status: string | null | undefined): { label: string; color: string } {
    const key = String(status || '').trim();
    if (!key) return { label: '-', color: 'default' };
    return salesOrderStatus(key);
}

export type SalesGroup = typeof salesGroups[number]['value'];

const groupStatuses: Record<Exclude<SalesGroup, 'ALL'>, ReadonlySet<string>> = {
    QUOTATION: new Set(['QUOTATION']),
    PROCESSING: new Set(['SO_PENDING', 'SO_CONFIRMED', 'DEPOSITED', 'SAMPLE_APPROVED', 'IN_PRODUCTION', 'PLANNED', 'MANUFACTURING_COMPLETED']),
    DELIVERED: new Set(['DELIVERED', 'PARTIAL_DELIVERY']),
    COMPLETED: new Set(['COMPLETED']),
};

function inGroup(status: string | null | undefined, group: SalesGroup) {
    return group === 'ALL' || groupStatuses[group].has(status ?? '');
}

export function statusOptions(group: SalesGroup) {
    return salesOrderStatusOptions()
        .filter(option => option.value !== 'LEAD' && inGroup(option.value, group)) // LEAD là trạng thái khách, không phải đơn
        .map(option => option.value === 'IN_PRODUCTION' ? { ...option, label: 'Đang sản xuất' } : option);
}

export function countGroup(orders: readonly { status?: string | null }[], group: SalesGroup) {
    return orders.reduce((count, order) => count + Number(inGroup(order.status, group)), 0);
}

interface SalesOrder {
    status: string;
    order_source?: string;
    order_code?: string;
    customer_name?: string;
    customer?: { name?: string };
    order_date?: string;
}

export function searchOrders<T extends SalesOrder>(orders: T[], search: string,
    [start, end]: [dayjs.Dayjs | null, dayjs.Dayjs | null]) {
    const query = search.toLowerCase();
    return orders.filter(order =>
        (!query || [order.order_code, order.customer_name, order.customer?.name]
            .some(value => value?.toLowerCase().includes(query))) &&
        (!start || !end || vnCalendarDay(order.order_date).isBetween(start, end, 'day', '[]'))
    );
}

export function filterOrders<T extends SalesOrder>(orders: T[], group: SalesGroup,
    selected: string[], source: 'ALL' | 'WEBSITE') {
    return orders.filter(order =>
        (source === 'ALL' || order.order_source === 'WEBSITE') &&
        inGroup(order.status, group) && (!selected.length || selected.includes(order.status))
    );
}

export function countGroups(orders: SalesOrder[]) {
    return salesGroups.map(({ value, label }) => ({
        value, label, count: countGroup(orders, value),
    }));
}
