jest.mock('sanitize-html', () => jest.fn((s: string) => s));

import { SalesService } from './sales.service';
import { monthBoundsVN } from '../common/business-date';
import { INTERNAL_PRODUCTION_CUSTOMER_NAME, INTERNAL_PRODUCTION_CUSTOMER_PARAM } from './internal-production-order';

type Order = { id: number; status: string; customer_name: string; assigned_to_id: number; order_date: Date; total_amount: number };
type Ret = { sales_order_id: number; status: string; received_at: Date | null; completed_at: Date | null; total_received_amount: number };

// Last VN day of Jan 2026 at 23:30 (+07) = 16:30Z; first VN minute of Feb = 17:00Z.
const orders: Order[] = [
    { id: 1, status: 'CONFIRMED', customer_name: 'Khách hàng Demo 01', assigned_to_id: 7, order_date: new Date('2026-01-31T16:30:00Z'), total_amount: 1000 },
    { id: 2, status: 'CONFIRMED', customer_name: 'Khách hàng Demo 02', assigned_to_id: 7, order_date: new Date('2026-01-31T17:00:00Z'), total_amount: 200.5 },
    { id: 3, status: 'CANCELLED', customer_name: 'Khách hàng Demo 01', assigned_to_id: 7, order_date: new Date('2026-02-10T03:00:00Z'), total_amount: 999 },
    { id: 4, status: 'CONFIRMED', customer_name: INTERNAL_PRODUCTION_CUSTOMER_NAME, assigned_to_id: 7, order_date: new Date('2026-02-11T03:00:00Z'), total_amount: 777 },
    { id: 5, status: 'QUOTATION', customer_name: 'Khách hàng Demo 01', assigned_to_id: 7, order_date: new Date('2026-02-12T03:00:00Z'), total_amount: 555 },
    { id: 6, status: 'COMPLETED', customer_name: 'Khách hàng Demo 03', assigned_to_id: 8, order_date: new Date('2026-02-15T03:00:00Z'), total_amount: 300 },
    { id: 7, status: 'COMPLETED', customer_name: 'Khách hàng Demo 03', assigned_to_id: 7, order_date: new Date('2025-12-05T03:00:00Z'), total_amount: 400 },
];
const returns: Ret[] = [
    // sold in Dec, returned in Feb (other month than sale)
    { sales_order_id: 7, status: 'COMPLETED', received_at: new Date('2026-02-03T03:00:00Z'), completed_at: null, total_received_amount: 100 },
    // received_at null -> falls back to completed_at, VN boundary (16:59Z Jan 31 is still Jan)
    { sales_order_id: 1, status: 'RECEIVED', received_at: null, completed_at: new Date('2026-01-31T16:59:59.999Z'), total_received_amount: 50 },
    { sales_order_id: 1, status: 'RECEIVED', received_at: new Date('2026-02-20T03:00:00Z'), completed_at: null, total_received_amount: 25 },
    // not counted: wrong status, cancelled/internal order
    { sales_order_id: 6, status: 'DRAFT', received_at: new Date('2026-02-20T03:00:00Z'), completed_at: null, total_received_amount: 90 },
    { sales_order_id: 3, status: 'COMPLETED', received_at: new Date('2026-02-20T03:00:00Z'), completed_at: null, total_received_amount: 11 },
    { sales_order_id: 4, status: 'COMPLETED', received_at: new Date('2026-02-20T03:00:00Z'), completed_at: null, total_received_amount: 13 },
];

/** Rule of the OLD per-month query (addNetSalesRevenue), evaluated by hand on the mock data. */
function legacyNet(start: Date, end: Date, owner?: number): number {
    const inRange = (d: Date | null) => !!d && d >= start && d <= end;
    let total = 0;
    for (const o of orders) {
        if (['QUOTATION', 'CANCELLED'].includes(o.status) || o.customer_name === INTERNAL_PRODUCTION_CUSTOMER_NAME) continue;
        if (owner !== undefined && o.assigned_to_id !== owner) continue;
        const sold = inRange(o.order_date) ? o.total_amount : 0;
        const rets = returns.filter(r => r.sales_order_id === o.id && ['RECEIVED', 'COMPLETED'].includes(r.status)
            && inRange(r.received_at ?? r.completed_at));
        if (!sold && !rets.length) continue;
        total += sold - rets.reduce((s, r) => s + r.total_received_amount, 0);
    }
    return total;
}

/** Fake query builder: records what the service asked and evaluates it like the SQL would, from the real params. */
function fakeOrderRepo(counter: { queries: number }) {
    return {
        createQueryBuilder: () => {
            counter.queries++;
            const st: { joinsReturn: boolean; params: Record<string, any> } = { joinsReturn: false, params: {} };
            const b: any = {
                select: () => b, addSelect: () => b, groupBy: () => b,
                innerJoin: () => { st.joinsReturn = true; return b; },
                where: (_s: string, p?: object) => { Object.assign(st.params, p); return b; },
                andWhere: (_s: string, p?: object) => { Object.assign(st.params, p); return b; },
                setParameters: (p: object) => { Object.assign(st.params, p); return b; },
                getRawMany: async () => {
                    const P = st.params;
                    const monthOf = (d: Date | null) => {
                        if (!d) return null;
                        for (let i = 0; P[`nsMonthStart${i}`]; i++) {
                            if (d >= P[`nsMonthStart${i}`] && d <= P[`nsMonthEnd${i}`]) return i;
                        }
                        return null;
                    };
                    const keys: string[] = P.__keys;
                    const sums = new Map<string, number>();
                    const valid = (o: Order) => !P.revenueExcludedStatuses.includes(o.status)
                        && o.customer_name !== P[INTERNAL_PRODUCTION_CUSTOMER_PARAM]
                        && (P.revenueOwnerId === undefined || o.assigned_to_id === P.revenueOwnerId);
                    const add = (i: number | null, amount: number) => {
                        if (i === null) return;
                        sums.set(keys[i], (sums.get(keys[i]) ?? 0) + amount);
                    };
                    if (st.joinsReturn) {
                        for (const r of returns) {
                            const o = orders.find(x => x.id === r.sales_order_id)!;
                            if (valid(o) && P.revenueReturnStatuses.includes(r.status)) add(monthOf(r.received_at ?? r.completed_at), r.total_received_amount);
                        }
                    } else {
                        for (const o of orders) if (valid(o)) add(monthOf(o.order_date), o.total_amount);
                    }
                    return [...sums].map(([ns_month, amount]) => ({ ns_month, amount: String(amount) }));
                },
            };
            return b;
        },
    };
}

describe('Sales analytics: batched queries are equivalent to the old per-month / per-stage queries', () => {
    const monthKeys = ['2025-12', '2026-01', '2026-02', '2026-03'];

    function build(counter: { queries: number }) {
        const repo = fakeOrderRepo(counter);
        const create = repo.createQueryBuilder;
        // The simulator needs the month keys the service resolved; read them back from the CASE text via setParameters call order.
        repo.createQueryBuilder = () => {
            const b = create();
            const select = b.select;
            b.select = (expr: string, alias: string) => {
                const keys = [...String(expr).matchAll(/THEN '(\d{4}-\d{2})'/g)].map(m => m[1]);
                const sp = b.setParameters;
                b.setParameters = (p: object) => sp({ ...p, __keys: keys });
                return select(expr, alias);
            };
            return b;
        };
        return Object.assign(Object.create(SalesService.prototype), { orderRepo: repo }) as any;
    }

    it.each([undefined, 7, 8])('monthly net revenue matches the legacy rule (owner=%s) in 2 queries', async owner => {
        const counter = { queries: 0 };
        const service = build(counter);
        const result: Map<string, number> = await service.getNetSalesRevenueByMonth(monthKeys, owner);
        expect(counter.queries).toBe(2); // was one query per month (4 here, 12 in production)
        for (const key of monthKeys) {
            const { start, end } = monthBoundsVN(key);
            expect(result.get(key)).toBeCloseTo(legacyNet(start, end, owner), 6);
        }
    });

    it('covers VN boundary, cross-month returns and exclusions with exact figures (all sellers)', async () => {
        const service = build({ queries: 0 });
        const result: Map<string, number> = await service.getNetSalesRevenueByMonth(monthKeys);
        expect(result.get('2025-12')).toBe(400);                 // order 7
        expect(result.get('2026-01')).toBe(1000 - 50);           // order 1 (23:30 VN Jan 31) minus return completed 16:59Z
        expect(result.get('2026-02')).toBeCloseTo(200.5 + 300 - 100 - 25, 6); // order 2 starts Feb VN; cross-month returns
        expect(result.get('2026-03')).toBe(0);
    });

    it('emits the same filters as the old query', async () => {
        const sqls: string[] = [];
        const b: any = {};
        for (const m of ['select', 'addSelect', 'where', 'andWhere', 'innerJoin', 'groupBy', 'setParameters']) {
            b[m] = (...a: any[]) => { sqls.push(a.map(String).join(' ')); return b; };
        }
        b.getRawMany = async () => [];
        const service = Object.assign(Object.create(SalesService.prototype), { orderRepo: { createQueryBuilder: () => b } }) as any;
        await service.getNetSalesRevenueByMonth(['2026-01', '2026-02'], 7);
        const text = sqls.join('\n');
        expect(text).toContain('o.status NOT IN (:...revenueExcludedStatuses)');
        expect(text).toContain('sr.status IN (:...revenueReturnStatuses)');
        expect(text).toContain('COALESCE(sr.received_at, sr.completed_at)');
        expect(text).toContain('o.assigned_to_id = :revenueOwnerId');
        expect(text).toContain('sr.sales_order_id = o.id');
    });

    it('funnel stages come from one COUNT(*) FILTER query instead of four', async () => {
        const raw = { contacted: '5', qualified: '4', sample_approved: '2', negotiation: '1' };
        const selects: string[] = [];
        const cohort: any = { select: () => cohort, addSelect: (s: string) => { selects.push(s); return cohort; }, getRawOne: jest.fn().mockResolvedValue(raw), getCount: jest.fn() };
        const lead: any = { getRawOne: jest.fn().mockResolvedValue({ total: '9', won: '1' }) };
        const service: any = Object.assign(Object.create(SalesService.prototype), {
            leadConversionQuery: () => lead,
            leadCohort: jest.fn(() => cohort),
            orderRepo: { createQueryBuilder: () => ({ leftJoin: () => ({}) }) },
        });
        const kpi = await (async () => {
            const scoped = Object.assign(Object.create(service), {
                getNetSalesRevenue: async () => 0, sumOrderPaidRevenueInRange: async () => 0,
                orderRepo: { createQueryBuilder: () => { const q: any = { leftJoin: () => q, select: () => q, where: () => q, andWhere: () => q, getRawOne: async () => ({ count: '0', total: '0' }) }; return q; } },
                customerRepo: { createQueryBuilder: () => { const q: any = { select: () => q, where: () => q, andWhere: () => q, getRawOne: async () => ({ total: '0' }) }; return q; } },
            });
            return scoped.calculateKPIs(new Date('2026-01-31T17:00:00Z'), new Date('2026-02-28T16:59:59.999Z'),
                new Date('2025-12-31T17:00:00Z'), new Date('2026-01-31T16:59:59.999Z'), 7);
        })();
        expect(kpi.funnelStages).toEqual({ new: 9, contacted: 5, qualified: 4, sample_approved: 2, negotiation: 1, won: 1 });
        expect(cohort.getRawOne).toHaveBeenCalledTimes(1);
        expect(cohort.getCount).not.toHaveBeenCalled();
        expect(service.leadCohort).toHaveBeenCalledWith(expect.any(Date), expect.any(Date), 7);
        expect(selects).toHaveLength(4);
        expect(selects[0]).toContain("FILTER (WHERE c.lead_status IN ('CONTACTED', 'QUALIFIED', 'SAMPLE_APPROVED', 'NEGOTIATION', 'WON'))");
        expect(selects[3]).toContain("IN ('NEGOTIATION', 'WON')");
    });

    it('forecast and trend share one batched result when it is passed in', async () => {
        const byMonth = jest.fn().mockResolvedValue(new Map());
        const service: any = Object.assign(Object.create(SalesService.prototype), {
            FORECAST_WEIGHTS: {}, getNetSalesRevenueByMonth: byMonth, getNetSalesRevenue: jest.fn().mockResolvedValue(0),
            customerRepo: { find: jest.fn().mockResolvedValue([]) },
            orderRepo: { createQueryBuilder: () => ({ select: () => ({}) }) },
        });
        const shared = Promise.resolve(new Map([[service.trailingMonthKeys()[9], 42]]));
        const forecast = await service.calculateForecastData(undefined, shared);
        expect(forecast[1].actualRevenue).toBe(42);
        expect(byMonth).not.toHaveBeenCalled();
        expect(service.getNetSalesRevenue).toHaveBeenCalledTimes(1); // only the partial current month remains
    });
});
