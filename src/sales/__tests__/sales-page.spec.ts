import { BadRequestException } from '@nestjs/common';
import { SalesController } from '../sales.controller';
import { orderDayVN, parseSalesPageQuery } from '../sales-page';
import { SalesService } from '../sales.service';
import { SalesOwnerScopeService } from '../../system/sales-owner-scope.service';
import { salesPageFrontend } from './sales-page-frontend';

describe('GET /sales paging', () => {
    const user = { id: 1, groupId: 7 };
    it('preserves all legacy calls without page', () => {
        const service = { findAll: jest.fn().mockReturnValue([]), findPage: jest.fn() };
        const controller = new SalesController(service as any);
        expect(controller.findAll({ user }, undefined, undefined, { q: 'demo', sort: 'invalid' })).toEqual([]);
        controller.findAll({ user }, '1', 'QUOTATION, SO_PENDING');
        controller.findAll({ user }, undefined, 'SO_CONFIRMED');
        expect(service.findAll.mock.calls).toEqual([
            [user],
            [user, { lite: true, status: ['QUOTATION', 'SO_PENDING'] }],
            [user, { lite: false, status: ['SO_CONFIRMED'] }],
        ]);
        expect(service.findPage).not.toHaveBeenCalled();
    });

    it('passes actor, defaults and validated parameters to findPage', () => {
        const service = { findPage: jest.fn() };
        const controller = new SalesController(service as any);
        controller.findAll({ user }, undefined, undefined, { page: '2', q: ' A ' });
        expect(service.findPage).toHaveBeenCalledWith({
            page: 2, pageSize: 20, q: ' A ', group: 'ALL', status: [], source: 'ALL', sort: 'order_date:desc', withKpi: true,
        }, user);
        expect(parseSalesPageQuery({ page: '1', page_size: '100', sort: 'id:asc',
            status: 'MANUFACTURING_COMPLETED, PLANNED' })).toMatchObject({
            pageSize: 100, sort: 'id:asc', status: ['MANUFACTURING_COMPLETED', 'PLANNED'],
        });
    });

    it('accepts 100 reference codes and rejects 101', () => {
        const codes = Array.from({ length: 100 }, (_, i) => 'DEMO-' + i);
        const parse = () => parseSalesPageQuery({ page: '1', codes: JSON.stringify(codes) });
        expect(parse()?.codes).toEqual(codes);
        codes.push('DEMO-100');
        expect(parse).toThrow(BadRequestException);
    });

    it.each([
        ...['', '0', '-1', '2.5', '1e2', ['1'], '9007199254740992'].map(customer_id => ({ customer_id })),
        { exclude_id: '0' }, { codes: '[]' }, { codes: '[1]' }, { codes: 'bad' },
        { page: '' }, { page: '0' }, { page: '-1' }, { page: '1.5' }, { page: ['1', '2'] },
        { page: '9007199254740991' }, { page_size: '0' }, { page_size: '101' }, { page_size: '1e2' },
        { q: ['abc'] }, { q: 'a'.repeat(201) }, { from: '2026-02-29' }, { to: '2026-01-01T10:00' },
        { from: '2026-02-02', to: '2026-02-01' }, { group: 'CANCELLED' }, { source: 'ERP' },
        { status: 'LEAD' }, { status: 'QUOTATION,' }, { status: ['SO_PENDING'] }, { lite: '1' },
        { sort: 'id' }, { sort: 'order_date:asc,other' }, { with_kpi: 'false' }, { with_kpi: ['0'] },
        { with_kpi: 'ONLY' }, { with_kpi: ['only'] }, { with_kpi: '2' },
    ])('rejects %j with HTTP 400', raw => {
        expect(() => parseSalesPageQuery({ page: '1', ...raw })).toThrow(BadRequestException);
    });
});

describe('SalesService.findPage vs SalesPage', () => {
    const actor = { id: 1, groupId: 7 };
    const customer = { id: 3, name: 'Khách hàng Demo 01', assigned_to_id: 2, phone: '0900000001' };
    const order = (id: number, status: string, source = 'WEBSITE', owner = 1) => ({
        id, order_code: `DEMO-${id}`, customer_id: 3, customer, assigned_to_id: owner, status,
        order_date: new Date('2026-01-31T17:00:00Z'), order_source: source, total_amount: 100, paid_amount: 5,
    });
    const all = [
        order(1, 'SO_PENDING'), order(2, 'DEPOSITED'), order(3, 'PLANNED', 'ERP'),
        order(4, 'QUOTATION'), order(5, 'CANCELLED'), order(6, 'PARTIAL_DELIVERY'),
        order(7, 'COMPLETED'), order(8, 'SO_PENDING', 'WEBSITE', 2),
        { ...order(9, 'SO_PENDING'), order_date: new Date('2026-02-01T17:00:00Z') },
        { ...order(10, 'MANUFACTURING_COMPLETED'), customer: null, customer_id: null },
    ];

    // Mô phỏng các tham số truy vấn trên dữ liệu giả. SQL thật được kiểm ở int-spec.
    function make(data = all) {
        const detailIds: number[][] = [];
        const pageRead = jest.fn();
        class Query {
            rows = data;
            grouped = false;
            offsetN = 0;
            limitN = Infinity;
            clone() { return Object.assign(new Query(), this); }
            select() { return this; }
            addSelect() { return this; }
            leftJoin() { return this; }
            groupBy() { this.grouped = true; return this; }
            setFindOptions() { return this; }
            dayDirection?: string;
            orderBy(field: string, dir: string) {
                if (field === 'owner.id') return this.addOrderBy(field, dir); // KPI batch
                expect(field).toBe(orderDayVN('owner'));
                this.dayDirection = dir;
                return this;
            }
            addOrderBy(field: string, dir: string) {
                expect(field).toBe('owner.id');
                if (this.dayDirection) expect(dir).toBe(this.dayDirection);
                this.rows = [...this.rows].sort((a, b) => {
                    const day = this.dayDirection ? a.order_date.toISOString().slice(0, 10)
                        .localeCompare(b.order_date.toISOString().slice(0, 10)) : 0;
                    return (day || a.id - b.id) * (dir === 'DESC' ? -1 : 1);
                });
                return this;
            }
            offset(n: number) { pageRead(); this.offsetN = n; return this; }
            limit(n: number) { this.limitN = n; return this; }
            andWhere(sql: string, p: any = {}) {
                if (p.ids) detailIds.push(p.ids);
                this.rows = this.rows.filter(o => {
                    if (sql === '1 = 0') return false;
                    if (p.salesOwnerScopeActorId) return p.salesOwnerScopeActorId === o.assigned_to_id;
                    if (p.customerId) return o.customer_id === p.customerId;
                    if (p.excludeId) return o.id !== p.excludeId;
                    if (p.codes) return p.codes.includes(o.order_code.toLowerCase());
                    if (p.q) return [o.order_code, o.customer?.name].some(s => s?.toLowerCase().includes(p.q));
                    if (p.start) return o.order_date >= p.start && o.order_date < p.nextStart;
                    if (p.statuses || p.groupStatuses) return (p.statuses ?? p.groupStatuses).includes(o.status);
                    if (p.source) return o.order_source === p.source;
                    if (p.ids) return p.ids.includes(o.id);
                    if (p.lastId !== undefined) return o.id > p.lastId;
                    if (sql.includes('status NOT IN')) return !['QUOTATION', 'CANCELLED'].includes(o.status);
                    throw new Error(sql);
                });
                return this;
            }
            getRawMany() {
                if (!this.grouped) return this.rows.slice(this.offsetN, this.offsetN + this.limitN);
                const counts = new Map<string, number>();
                for (const o of this.rows) counts.set(o.status, (counts.get(o.status) ?? 0) + 1);
                return Array.from(counts, ([status, n]) => ({ status, n: String(n) }));
            }
            getMany() { return this.rows.slice(0, this.limitN); }
            getCount() { return this.rows.length; }
        }
        const progress = jest.fn().mockResolvedValue(new Map());
        const service: SalesService = Object.assign(Object.create(SalesService.prototype), {
            orderRepo: { createQueryBuilder: () => new Query() },
            ownerScope: new SalesOwnerScopeService({ getValue: async () => 'true' } as any,
                { hasAny: async () => false } as any),
            transRepo: { find: async () => [
                { type: 'INCOME', reference_code: 'DEMO-1', amount: 60, date: '2026-01-01' },
                { type: 'INCOME', reference_code: 'DEMO-1', amount: 15, date: '2026-01-02' },
            ] },
            salesReturnService: { getOrderReturnFinancialSummaryWithLinksMap: async () =>
                new Map([[1, { returned_amount: 20, refunded_amount: 10, credited_amount: 0 }]]) },
            salesReturnSourceService: { getOrderReturnProgressMap: progress },
        });
        return { service, progress, detailIds, pageRead };
    }

    it('scopes customer search and exact references before counting and paging', async () => {
        const { service } = make();
        const lookup = (params: Record<string, string>) => service.findPage(
            parseSalesPageQuery({ page: '1', with_kpi: '0', ...params }), actor);
        const copy = await lookup({ customer_id: '3', exclude_id: '9', q: 'demo', page_size: '1' });
        expect(copy.total).toBe(7);
        expect(copy.items.map(o => o.id)).toEqual([7]);
        const refs = await lookup({ codes: '["demo-1","DEMO-8"]' });
        expect(refs.total).toBe(1);
        expect(refs.items[0]).toMatchObject({ id: 1, remaining_amount: expect.any(Number) });
    });

    it('orders by calendar day then id before pagination, ignoring POS time', async () => {
        const { service } = make([
            { ...order(2, 'DEPOSITED'), order_date: new Date('2026-02-01T00:00:00Z') },
            { ...order(1, 'DEPOSITED'), order_date: new Date('2026-02-01T15:00:00Z') },
            { ...order(3, 'DEPOSITED'), order_date: new Date('2026-01-31T12:00:00Z') },
        ]);
        expect((await service.findAll(actor)).map(o => o.id)).toEqual([2, 1, 3]);
        for (const [sort, ids] of [['order_date:desc', [2, 1]], ['order_date:asc', [3, 1]]] as const) {
            const page = await service.findPage(parseSalesPageQuery({ page: '1', page_size: '2', sort, with_kpi: '0' }), actor);
            expect(page.items.map(o => o.id)).toEqual(ids);
        }
    });

    it.each([
        {}, { page: '3' }, { page: '99' }, { group: 'DELIVERED' }, { group: 'PROCESSING', source: 'WEBSITE' },
        { status: 'CANCELLED,QUOTATION' }, { group: 'PROCESSING', status: 'COMPLETED' },
        { q: 'khách', from: '2026-02-01', to: '2026-02-01', status: 'SO_PENDING,DEPOSITED', source: 'WEBSITE' },
        { q: 'demo-10', group: 'PROCESSING' }, { q: 'không có' },
    ])('matches FE after ownership, including off-page receivables %j', async raw => {
        const { service, detailIds, progress } = make();
        const filter = parseSalesPageQuery({ page: '1', page_size: '2', sort: 'id:desc', ...raw });
        const legacy = await service.findAll(actor);
        const expected = salesPageFrontend([...legacy].sort((a, b) => b.id - a.id), filter);
        const ids = expected.ids.slice((filter.page - 1) * 2, filter.page * 2);
        progress.mockClear();
        const only = make();
        const metrics = await only.service.findPage({ ...filter, withKpi: 'only' }, actor);
        expect(only.pageRead).not.toHaveBeenCalled();
        expect(only.detailIds).toEqual([]);
        expect(only.progress).not.toHaveBeenCalled();
        const { items, ...summary } = await service.findPage({ ...filter, withKpi: true }, actor);
        expect(metrics).toEqual({ kpi: summary.kpi });
        expect(summary).toEqual({ total: expected.total, kpi: expected.kpi, groups: expected.groups });
        expect(items).toEqual(ids.map(id => legacy.find(o => o.id === id)));
        expect(detailIds).toEqual(ids.length ? [ids] : []);
        expect(progress.mock.calls).toEqual(ids.length ? [[ids]] : []);
        for (const item of items) {
            if (item.customer) {
                expect(item.customer).toEqual({ name: customer.name });
                expect(item.customer_id).toBeUndefined();
            }
        }
    });

    it('skips the KPI scan only for with_kpi=0 and preserves page data and group counts', async () => {
        const { service } = make();
        const scan = jest.spyOn(service as any, 'salesPageKpi');
        const query = { page: '2', page_size: '2', sort: 'id:desc' };
        const result = await service.findPage(parseSalesPageQuery({ ...query, with_kpi: '0' }), actor);
        expect(scan).not.toHaveBeenCalled();
        expect(result).not.toHaveProperty('kpi');
        const { kpi, ...page } = await service.findPage(parseSalesPageQuery({ ...query, with_kpi: '1' }), actor);
        expect(scan).toHaveBeenCalledTimes(1);
        expect(kpi).toBeDefined();
        expect(result).toEqual(page);
    });

    it('denies every aggregate when the actor has no scope', async () => {
        const { service, detailIds } = make();
        const result = await service.findPage(parseSalesPageQuery({ page: '1' }), null);
        expect(result.items).toEqual([]);
        expect(result.total).toBe(0);
        expect(result.groups.every(g => g.count === 0)).toBe(true);
        expect(result.kpi).toEqual({ count: 0, processingCount: 0, totalPaid: 0, totalRevenue: 0, totalRemaining: 0 });
        expect(await service.findPage(parseSalesPageQuery({ page: '1', with_kpi: 'only' }), null))
            .toEqual({ kpi: result.kpi });
        expect(detailIds).toEqual([]);
    });

    it('continues past the first receivables batch without counting the current page twice', async () => {
        const rows = Array.from({ length: 1003 }, (_, i) => order(i + 20, 'COMPLETED'));
        const { service, detailIds } = make(rows);
        const filter = parseSalesPageQuery({ page: '1', page_size: '4', sort: 'id:desc' });
        const result = await service.findPage(filter, actor);
        expect(detailIds).toEqual([[1022, 1021, 1020, 1019]]);
        expect(result.kpi).toEqual(salesPageFrontend(rows, filter).kpi);
    });
});

describe('orderDayVN', () => {
    it.each([[0, 420], [420, 0]])('tiến trình lệch UTC %i phút thì cộng %i phút để ra ngày Việt Nam', (offset, added) => {
        expect(orderDayVN('owner', offset)).toBe(`CAST(owner.order_date + INTERVAL '${added} minutes' AS date)`);
    });
});
