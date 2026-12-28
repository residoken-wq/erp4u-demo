import { SalesService } from './sales.service';

describe('Sales Strategy lead conversion', () => {
    it.each([
        ['2', '1', 50],
        ['2', '0', 0],
        ['0', '0', null],
    ] as const)('counts %s leads and %s buyers', async (total, won, rate) => {
        const query = {
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            leftJoin: jest.fn().mockReturnThis(),
            select: jest.fn().mockReturnThis(),
            addSelect: jest.fn().mockReturnThis(),
            getRawOne: jest.fn().mockResolvedValueOnce({ total, won }).mockResolvedValue({ total: '0' }),
            getCount: jest.fn().mockResolvedValue(0),
        };
        const repo = { createQueryBuilder: () => query };
        const service = Object.assign(Object.create(SalesService.prototype), {
            customerRepo: repo, orderRepo: repo,
            getNetSalesRevenue: async () => 0,
            sumOrderPaidRevenueInRange: async () => 0,
        });
        const start = new Date('2026-02-01'), end = new Date('2026-02-28');
        const prevStart = new Date('2026-01-01'), prevEnd = new Date('2026-01-31');
        const kpi = await service.calculateKPIs(start, end, prevStart, prevEnd, 7);
        expect(kpi.totalLeads).toBe(Number(total));
        expect(kpi.funnelStages.won).toBe(Number(won));
        expect(kpi.conversionRate).toBe(rate);
        // leadConversion x2 + 1 funnel query (was 4 separate stage counts -> 6 total)
        const cohort = "(c.type = 'LEAD' OR c.lead_status IS NOT NULL)";
        expect(query.where.mock.calls.filter(([sql]) => sql === cohort)).toHaveLength(3);
        expect(query.andWhere).toHaveBeenCalledWith('(c.lead_status IS NULL OR c.lead_status NOT IN (:...closed))', { closed: ['WON', 'LOST'] });
        expect(query.andWhere).toHaveBeenCalledWith('c.created_at BETWEEN :start AND :end', { start, end });
        expect(query.andWhere).toHaveBeenCalledWith('c.created_at BETWEEN :start AND :end', { start: prevStart, end: prevEnd });
        expect(query.andWhere).toHaveBeenCalledWith('c.assigned_to_id = :uid', { uid: 7 });
        expect(query.leftJoin).toHaveBeenCalledWith(expect.anything(), 'o',
            'o.customer_id = c.id AND o.order_date BETWEEN :start AND :end'
            + " AND o.status NOT IN ('QUOTATION', 'CANCELLED')");
        // Lead of A (7), order owned by B still counts: the join has no order-owner condition.
        expect(query.leftJoin.mock.calls.every(([, , on]) => !String(on).includes('o.assigned_to_id'))).toBe(true);
        expect(query.select).toHaveBeenCalledWith('COUNT(DISTINCT c.id)', 'total');
        expect(query.addSelect).toHaveBeenCalledWith('COUNT(DISTINCT o.customer_id)', 'won');
    });
});
