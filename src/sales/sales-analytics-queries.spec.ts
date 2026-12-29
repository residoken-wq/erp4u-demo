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

/**
 * Fake query builders: record the SQL text/params the service asked for. The inner builders (sales / returns branch)
 * hand back a token from getQuery(); the outer builder (manager) evaluates both branches from the real params like
 * `SELECT month, SUM(amount) FROM (<sales> UNION ALL <returns>) GROUP BY month`.
 */
function fakeRepo(counter: { executed: number; built: number }, rowsOverride?: any[]) {
    const inner: Array<{ joinsReturn: boolean; params: Record<string, any>; sql: string[]; keys: string[] }> = [];
    const outerLog: { sql: string[]; params: Record<string, any> } = { sql: [], params: {} };
    const repo = {
        createQueryBuilder: () => {
            counter.built++;
            const st = { joinsReturn: false, params: {} as Record<string, any>, sql: [] as string[], keys: [] as string[] };
            const id = inner.push(st) - 1;
            const rec = (name: string) => (...a: any[]) => {
                st.sql.push(`${name} ${a.filter(x => typeof x === 'string').join(' ')}`);
                if (a[1] && typeof a[1] === 'object') Object.assign(st.params, a[1]);
                return b;
            };
            const b: any = {
                select: (expr: string, alias: string) => {
                    st.keys = [...String(expr).matchAll(/THEN '(\d{4}-\d{2})'/g)].map(m => m[1]);
                    st.sql.push(`select ${expr} ${alias}`);
                    return b;
                },
                addSelect: rec('addSelect'), groupBy: rec('groupBy'), where: rec('where'), andWhere: rec('andWhere'),
                innerJoin: (...a: any[]) => { st.joinsReturn = true; return rec('innerJoin')(...a); },
                getQuery: () => `__BRANCH${id}__`,
                getRawMany: async () => { counter.executed++; throw new Error('inner branch must not execute on its own'); },
            };
            return b;
        },
        manager: {
            createQueryBuilder: () => {
                const o: any = {
                    select: () => o, addSelect: () => o, groupBy: () => o,
                    from: (text: string, alias: string) => { outerLog.sql.push(`from ${text} ${alias}`); return o; },
                    setParameters: (p: object) => { Object.assign(outerLog.params, p); return o; },
                    getRawMany: async () => {
                        counter.executed++;
                        if (rowsOverride) return rowsOverride;
                        const ids = [...outerLog.sql.join(' ').matchAll(/__BRANCH(\d+)__/g)].map(m => Number(m[1]));
                        const P: Record<string, any> = { ...outerLog.params };
                        const sums = new Map<string, number>();
                        for (const id of ids) {
                            const st = inner[id];
                            const monthOf = (d: Date | null) => {
                                if (!d) return null;
                                for (let i = 0; P[`nsMonthStart${i}`]; i++) if (d >= P[`nsMonthStart${i}`] && d <= P[`nsMonthEnd${i}`]) return st.keys[i];
                                return null;
                            };
                            const sign = st.joinsReturn ? -1 : 1;
                            const add = (k: string | null, amount: number) => { if (k) sums.set(k, (sums.get(k) ?? 0) + sign * amount); };
                            const valid = (x: Order) => !P.revenueExcludedStatuses.includes(x.status)
                                && x.customer_name !== P[INTERNAL_PRODUCTION_CUSTOMER_PARAM]
                                && (P.revenueOwnerId === undefined || x.assigned_to_id === P.revenueOwnerId);
                            if (st.joinsReturn) {
                                for (const r of returns) {
                                    const x = orders.find(y => y.id === r.sales_order_id)!;
                                    if (valid(x) && P.revenueReturnStatuses.includes(r.status)) add(monthOf(r.received_at ?? r.completed_at), r.total_received_amount);
                                }
                            } else {
                                for (const x of orders) if (valid(x)) add(monthOf(x.order_date), x.total_amount);
                            }
                        }
                        return [...sums].map(([ns_month, amount]) => ({ ns_month, amount: String(amount) }));
                    },
                };
                return o;
            },
        },
    };
    return { repo, inner, outerLog };
}

describe('Sales analytics: batched queries are equivalent to the old per-month / per-stage queries', () => {
    const monthKeys = ['2025-12', '2026-01', '2026-02', '2026-03'];

    function build(counter = { executed: 0, built: 0 }, rowsOverride?: any[]) {
        const fake = fakeRepo(counter, rowsOverride);
        const service = Object.assign(Object.create(SalesService.prototype), { orderRepo: fake.repo }) as any;
        return { service, ...fake, counter };
    }

    it.each([undefined, 7, 8])('monthly net revenue matches the legacy rule (owner=%s) in 1 executed query', async owner => {
        const { service, counter } = build();
        const result: Map<string, number> = await service.getNetSalesRevenueByMonth(monthKeys, owner);
        expect(counter.executed).toBe(1); // was one query per month (4 here, 12 in production)
        for (const key of monthKeys) {
            const { start, end } = monthBoundsVN(key);
            expect(result.get(key)).toBeCloseTo(legacyNet(start, end, owner), 6);
        }
    });

    it('covers VN boundary, cross-month returns and exclusions with exact figures (all sellers)', async () => {
        const { service } = build();
        const result: Map<string, number> = await service.getNetSalesRevenueByMonth(monthKeys);
        expect(result.get('2025-12')).toBe(400);                 // order 7
        expect(result.get('2026-01')).toBe(1000 - 50);           // order 1 (23:30 VN Jan 31) minus return completed 16:59Z
        expect(result.get('2026-02')).toBeCloseTo(200.5 + 300 - 100 - 25, 6); // order 2 starts Feb VN; cross-month returns
        expect(result.get('2026-03')).toBe(0);
    });

    it('keeps numeric exact: 0.30 - 0.20 = 0.10 (netted in SQL, Number() only at the end)', async () => {
        const { service } = build(undefined, [{ ns_month: '2026-01', amount: '0.10' }, { ns_month: '2026-02', amount: '-0.05' }]);
        const result: Map<string, number> = await service.getNetSalesRevenueByMonth(['2026-01', '2026-02']);
        expect(result.get('2026-01')).toBe(0.1);
        expect(0.3 - 0.2).not.toBe(0.1); // the old per-branch Number() subtraction would have produced 0.09999999999999998
        expect(result.get('2026-02')).toBe(-0.05);
    });

    it('is ONE statement: sales (+amount) UNION ALL returns (-amount), SUM grouped by month, with all filters', async () => {
        const { service, inner, outerLog } = build();
        await service.getNetSalesRevenueByMonth(['2026-01', '2026-02'], 7);
        expect(inner).toHaveLength(2);
        const outer = outerLog.sql.join('\n');
        expect(outer).toMatch(/from \(__BRANCH0__ UNION ALL __BRANCH1__\) u/);
        const sales = inner[0].sql.join('\n');
        const rets = inner[1].sql.join('\n');
        for (const text of [sales, rets]) {
            expect(text).toContain('o.status NOT IN (:...revenueExcludedStatuses)');
            expect(text).toContain('o.assigned_to_id = :revenueOwnerId');
            expect(text).toContain(INTERNAL_PRODUCTION_CUSTOMER_PARAM); // internal-production exclusion
        }
        expect(sales).toContain('SUM(o.total_amount)');
        expect(sales).not.toContain('-COALESCE');
        expect(rets).toContain('-COALESCE(SUM(sr.total_received_amount), 0)');
        expect(rets).toContain('sr.status IN (:...revenueReturnStatuses)');
        expect(rets).toContain('COALESCE(sr.received_at, sr.completed_at)');
        expect(rets).toContain('sr.sales_order_id = o.id');
        const p = outerLog.params;
        expect(p.revenueExcludedStatuses).toEqual(['QUOTATION', 'CANCELLED']);
        expect(p.revenueReturnStatuses).toEqual(['RECEIVED', 'COMPLETED']);
        expect(p[INTERNAL_PRODUCTION_CUSTOMER_PARAM]).toBe(INTERNAL_PRODUCTION_CUSTOMER_NAME);
        expect(p.revenueOwnerId).toBe(7);
    });

    it('omits the seller filter when no owner is given', async () => {
        const { service, inner, outerLog } = build();
        await service.getNetSalesRevenueByMonth(['2026-01']);
        expect(inner.map(i => i.sql.join('\n')).join('\n')).not.toContain('assigned_to_id');
        expect(outerLog.params.revenueOwnerId).toBeUndefined();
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

    it('analytics runs ONE monthly-revenue query for forecast + trend, both receive owner 7, all from one clock', async () => {
        jest.useFakeTimers();
        try {
            // 17:00Z on the last VN... day of Jan = already Feb 1 in VN. Clock crosses the boundary mid-call.
            jest.setSystemTime(new Date('2026-01-31T16:59:59.000Z'));
            const seen: Array<{ keys: string[]; owner?: number }> = [];
            const service: any = Object.assign(Object.create(SalesService.prototype), {
                FORECAST_WEIGHTS: {},
                ownerScope: undefined,
                getNetSalesRevenueByMonth: jest.fn(async (keys: string[], owner?: number) => {
                    seen.push({ keys, owner });
                    jest.setSystemTime(new Date('2026-01-31T17:00:01.000Z')); // clock passes the VN month boundary
                    return new Map(keys.map((k, i) => [k, i + 1]));
                }),
                getNetSalesRevenue: jest.fn().mockResolvedValue(0),
                loadPaidRevenueCentsByMonth: jest.fn().mockResolvedValue(new Map()),
                customerRepo: { find: jest.fn().mockResolvedValue([]) },
                orderRepo: { createQueryBuilder: () => { const q: any = { select: () => q, addSelect: () => q, where: () => q, andWhere: () => q, getRawMany: async () => [] }; return q; } },
            });
            for (const m of ['calculateKPIs', 'calculateFunnelData', 'calculateVelocityData', 'calculateScorecardData', 'calculateTopProductsData',
                'calculateLostReasonData', 'calculateAccountsReceivableData', 'calculateTopCustomersData', 'calculateHighValueLeadsData',
                'calculateTopCategoriesData', 'calculateRegionData']) service[m] = jest.fn().mockResolvedValue([]);
            const nowOf = jest.spyOn(service, 'trailingMonthKeys');
            const out = await service.getAnalyticsDashboard({ assignedToId: 7 });
            expect(service.getNetSalesRevenueByMonth).toHaveBeenCalledTimes(1);
            expect(seen[0].owner).toBe(7);
            expect(nowOf.mock.calls.length).toBeGreaterThan(0);
            // keys were fixed at the pre-boundary clock (…2026-01 last), and trend/forecast use that same clock, so no month is missing from the map
            expect(seen[0].keys[11]).toBe('2026-01');
            expect(out.monthlyTrend.map((m: any) => m.month ?? m.key).slice(-1)[0]).toBeDefined();
            expect(out.monthlyTrend.every((m: any) => m.actualRevenue > 0)).toBe(true);
            expect(out.forecastData[2].month).toBe('2025-12');
        } finally {
            jest.useRealTimers();
        }
    });

    it('forecast and trend share one batched result when it is passed in, and use the passed clock', async () => {
        const byMonth = jest.fn().mockResolvedValue(new Map());
        const service: any = Object.assign(Object.create(SalesService.prototype), {
            FORECAST_WEIGHTS: {}, getNetSalesRevenueByMonth: byMonth, getNetSalesRevenue: jest.fn().mockResolvedValue(0),
            customerRepo: { find: jest.fn().mockResolvedValue([]) },
            orderRepo: { createQueryBuilder: () => ({ select: () => ({}) }) },
        });
        const now = new Date('2026-01-31T16:59:59.000Z');
        const shared = Promise.resolve(new Map([[service.trailingMonthKeys(now)[9], 42]]));
        const forecast = await service.calculateForecastData(undefined, shared, now);
        expect(forecast[1].actualRevenue).toBe(42);
        expect(byMonth).not.toHaveBeenCalled();
        expect(service.getNetSalesRevenue).toHaveBeenCalledTimes(1); // only the partial current month remains
    });
});
