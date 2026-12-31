import { BadRequestException } from '@nestjs/common';
import { SelectQueryBuilder } from 'typeorm';
import { dateBoundsVN } from '../common/business-date';
import { parseOrderCodes } from '../common/order-codes';
import { SalesOrder, SalesOrderStatus } from './sales-order.entity';

// Giữ thứ tự, nhãn và thành viên nhóm như salesOrderFilters trên SalesPage.
const groups = [
    { value: 'ALL', label: 'Tất cả', statuses: [] },
    { value: 'QUOTATION', label: 'Báo giá', statuses: ['QUOTATION'] },
    { value: 'PROCESSING', label: 'Đang xử lý', statuses: [
        'SO_PENDING', 'SO_CONFIRMED', 'DEPOSITED', 'SAMPLE_APPROVED',
        'IN_PRODUCTION', 'PLANNED', 'MANUFACTURING_COMPLETED',
    ] },
    { value: 'DELIVERED', label: 'Đã giao', statuses: ['DELIVERED', 'PARTIAL_DELIVERY'] },
    { value: 'COMPLETED', label: 'Hoàn thành', statuses: ['COMPLETED'] },
] as const;
export const salesListStatuses = new Set<string>([...Object.values(SalesOrderStatus), 'MANUFACTURING_COMPLETED']);
const sorts = ['order_date:desc', 'order_date:asc', 'id:desc', 'id:asc'] as const;
// order_date là timestamp không múi giờ, ghi theo giờ của tiến trình (máy chủ thường là UTC).
// Quy về ngày Việt Nam để đơn lập tay (00:00 VN) nằm cùng ngày với đơn bán quầy.
export function orderDayVN(alias: string, processOffsetMinutes = -new Date().getTimezoneOffset()) {
    return `CAST(${alias}.order_date + INTERVAL '${7 * 60 - processOffsetMinutes} minutes' AS date)`;
}

type SalesGroup = typeof groups[number]['value'];

export interface SalesPageQuery {
    page: number;
    pageSize: number;
    q: string;
    customerId?: number;
    excludeId?: number;
    codes?: string[];
    from?: string;
    to?: string;
    group: SalesGroup;
    status: string[];
    source: 'ALL' | 'WEBSITE';
    sort: typeof sorts[number];
    withKpi: boolean | 'only';
}

export function parseSalesPageQuery(raw: Record<string, unknown>): SalesPageQuery | null {
    if (raw.page === undefined) return null;
    if (raw.lite !== undefined) throw new BadRequestException('page không dùng chung với lite');
    if (raw.view !== undefined) throw new BadRequestException('page không dùng chung với view');
    const param = (name: string, fallback?: string) => {
        const value = raw[name] === undefined ? fallback : raw[name];
        if (value !== undefined && typeof value !== 'string') throw new BadRequestException(`${name} không hợp lệ`);
        return value as string | undefined;
    };
    const positive = (name: string, value: string) => {
        const n = Number(value);
        if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < 1) {
            throw new BadRequestException(`${name} phải là số nguyên dương`);
        }
        return n;
    };
    const page = positive('page', param('page'));
    const customerId = raw.customer_id === undefined ? undefined : positive('customer_id', param('customer_id'));
    const excludeId = raw.exclude_id === undefined ? undefined : positive('exclude_id', param('exclude_id'));
    const codes = parseOrderCodes(raw.codes, 100);
    const pageSize = positive('page_size', param('page_size', '20'));
    if (pageSize > 100 || !Number.isSafeInteger((page - 1) * pageSize)) {
        throw new BadRequestException('page hoặc page_size vượt giới hạn');
    }
    const q = param('q', '');
    if (q.length > 200 || q.includes('\0')) throw new BadRequestException('q không hợp lệ');
    const from = param('from');
    const to = param('to');
    try {
        if (from !== undefined || to !== undefined) dateBoundsVN(from ?? to, to ?? from);
    } catch {
        throw new BadRequestException('Ngày phải có dạng YYYY-MM-DD và from <= to');
    }
    const groupName = param('group', 'ALL');
    const group = groups.find(g => g.value === groupName);
    if (!group) throw new BadRequestException('group không hợp lệ');
    const status = param('status')?.split(',').map(s => s.trim()) ?? [];
    if (status.some(s => !salesListStatuses.has(s))) throw new BadRequestException('status không hợp lệ');
    const source = param('source', 'ALL');
    if (source !== 'ALL' && source !== 'WEBSITE') throw new BadRequestException('source không hợp lệ');
    const sortName = param('sort', 'order_date:desc');
    const sort = sorts.find(s => s === sortName);
    if (!sort) throw new BadRequestException('sort không hợp lệ');
    const withKpi = param('with_kpi', '1');
    if (withKpi !== '0' && withKpi !== '1' && withKpi !== 'only') throw new BadRequestException('with_kpi không hợp lệ');
    return { page, pageSize, q, customerId, excludeId, codes, from, to, group: group.value, status, source, sort,
        withKpi: withKpi === 'only' ? 'only' : withKpi === '1' };
}

export function searchSalesOrders(qb: SelectQueryBuilder<SalesOrder>, filter: SalesPageQuery) {
    if (filter.customerId) qb.andWhere('owner.customer_id = :customerId', { customerId: filter.customerId });
    if (filter.excludeId) qb.andWhere('owner.id <> :excludeId', { excludeId: filter.excludeId });
    if (filter.codes) qb.andWhere('LOWER(TRIM(owner.order_code)) IN (:...codes)',
        { codes: filter.codes.map(code => code.trim().toLowerCase()) });
    if (filter.q) {
        // findAll ưu tiên tên khách hiện tại, chỉ dùng tên lưu trên đơn khi thiếu tên khách.
        qb.leftJoin('owner.customer', 'buyer')
            .andWhere(`(STRPOS(LOWER(owner.order_code), LOWER(:q)) > 0 OR
                STRPOS(LOWER(COALESCE(NULLIF(buyer.name, ''), owner.customer_name)), LOWER(:q)) > 0)`,
            { q: filter.q });
    }
    // searchOrders chỉ áp khoảng ngày khi có đủ hai mốc.
    if (filter.from && filter.to) {
        const { start, end } = dateBoundsVN(filter.from, filter.to);
        qb.andWhere('owner.order_date >= :start AND owner.order_date < :nextStart',
            { start, nextStart: new Date(end.getTime() + 1) });
    }
    return qb;
}

export async function countSalesGroups(qb: SelectQueryBuilder<SalesOrder>) {
    const rows = await qb.select('owner.status', 'status').addSelect('COUNT(*)', 'n')
        .groupBy('owner.status').getRawMany<{ status: string; n: string }>();
    return groups.map(({ value, label, statuses }) => ({
        value, label,
        count: rows.reduce((n, row) => n + (value === 'ALL' || statuses.some(s => s === row.status)
            ? Number(row.n) : 0), 0),
    }));
}

export function filterSalesOrders(qb: SelectQueryBuilder<SalesOrder>, filter: SalesPageQuery) {
    const group = groups.find(g => g.value === filter.group);
    // FE có MANUFACTURING_COMPLETED nhưng enum PostgreSQL có thể chưa có giá trị này.
    if (group.statuses.length) qb.andWhere('CAST(owner.status AS text) IN (:...groupStatuses)', { groupStatuses: group.statuses });
    if (filter.status.length) qb.andWhere('CAST(owner.status AS text) IN (:...statuses)', { statuses: filter.status });
    if (filter.source === 'WEBSITE') qb.andWhere('owner.order_source = :source', { source: filter.source });
    return qb;
}
