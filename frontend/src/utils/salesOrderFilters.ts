import dayjs from 'dayjs';
import isBetween from 'dayjs/plugin/isBetween.js';

dayjs.extend(isBetween);

// Keep the combined status choices from the original production and delivery tabs.
const details = [
    { group: 'QUOTATION', label: 'Báo Giá', statuses: ['QUOTATION'] },
    { group: 'PROCESSING', label: 'Chờ Duyệt', statuses: ['SO_PENDING'] },
    { group: 'PROCESSING', label: 'Đã Đặt Cọc', statuses: ['DEPOSITED'] },
    { group: 'PROCESSING', label: 'Đã Duyệt Mẫu SX', statuses: ['SAMPLE_APPROVED'] },
    { group: 'PROCESSING', label: 'Đang Sản Xuất', statuses: ['IN_PRODUCTION', 'PLANNED'] },
    { group: 'PROCESSING', label: 'Hoàn Thành SX', statuses: ['MANUFACTURING_COMPLETED'] },
    { group: 'DELIVERED', label: 'Đã Giao', statuses: ['DELIVERED', 'PARTIAL_DELIVERY'] },
    { group: 'COMPLETED', label: 'Hoàn Thành', statuses: ['COMPLETED'] },
    { group: 'ALL', label: 'Đã Hủy', statuses: ['CANCELLED'] },
];

export const salesGroups = [
    { value: 'ALL', label: 'Tất cả' },
    { value: 'QUOTATION', label: 'Báo giá' },
    { value: 'PROCESSING', label: 'Đang xử lý' },
    { value: 'DELIVERED', label: 'Đã giao' },
    { value: 'COMPLETED', label: 'Hoàn thành' },
] as const;

const STATUS_TAG_COLORS: Record<string, string> = {
    QUOTATION: 'orange',
    SO_PENDING: 'processing',
    DEPOSITED: 'purple',
    SAMPLE_APPROVED: 'cyan',
    IN_PRODUCTION: 'blue',
    PLANNED: 'geekblue',
    MANUFACTURING_COMPLETED: 'gold',
    DELIVERED: 'geekblue',
    PARTIAL_DELIVERY: 'cyan',
    COMPLETED: 'success',
    CANCELLED: 'error',
};

const SUB_STATUS_LABELS: Record<string, string> = {
    PLANNED: 'Kế hoạch SX',
    PARTIAL_DELIVERY: 'Giao 1 phần',
};

export function getSalesOrderStatusMeta(status: string | null | undefined): { label: string; color: string } {
    const key = String(status || '').trim();
    if (!key) return { label: '-', color: 'default' };
    const found = details.find((d) => d.statuses.includes(key));
    return {
        label: SUB_STATUS_LABELS[key] ?? found?.label ?? key,
        color: STATUS_TAG_COLORS[key] || 'default',
    };
}

export type SalesGroup = typeof salesGroups[number]['value'];

export function statusOptions(group: SalesGroup) {
    return details.filter(d => group === 'ALL' || d.group === group)
        .map(d => ({ ...d, value: d.statuses[0] }));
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
        (!start || !end || dayjs(order.order_date).isBetween(start, end, 'day', '[]'))
    );
}

export function filterOrders<T extends SalesOrder>(orders: T[], group: SalesGroup,
    selected: string[], source: 'ALL' | 'WEBSITE') {
    const statuses = new Set(statusOptions(group)
        .filter(d => !selected.length || selected.includes(d.value))
        .flatMap(d => d.statuses));
    return orders.filter(order =>
        (source === 'ALL' || order.order_source === 'WEBSITE') &&
        ((group === 'ALL' && !selected.length) || statuses.has(order.status))
    );
}

export function countGroups(orders: SalesOrder[]) {
    return salesGroups.map(({ value, label }) => ({
        value, label, count: filterOrders(orders, value, [], 'ALL').length,
    }));
}
