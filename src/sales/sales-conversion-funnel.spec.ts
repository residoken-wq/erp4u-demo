import { SalesService } from './sales.service';

function query(rows: object[] = []) {
    return {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        innerJoin: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue(rows),
        getRawOne: jest.fn().mockResolvedValue({ total: '0' }),
        getCount: jest.fn().mockResolvedValue(0),
    };
}

describe('Sales conversion by lead source', () => {
    const start = new Date('2026-01-31T17:00:00Z');
    const end = new Date('2026-02-28T16:59:59.999Z');
    const leads = query([
        { source: 'WEBSITE', total: '3', qualified: '2', won: '2' },
        { source: 'OTHER', total: '1', qualified: '0', won: '0' },
        { source: 'FACEBOOK', total: '0', qualified: '0', won: '0' },
    ]);
    const orders = query([{ source: 'WEBSITE', avg: '120.6' }]);
    const service: SalesService = Object.assign(Object.create(SalesService.prototype), {
        customerRepo: { createQueryBuilder: () => leads },
        orderRepo: { createQueryBuilder: () => orders },
    });

    beforeEach(() => jest.clearAllMocks());

    it('keeps unassigned leads in the team cohort', () => {
        service['leadCohort'](start, end);
        expect(leads.where).toHaveBeenCalledWith("(c.type = 'LEAD' OR c.lead_status IS NOT NULL)");
        expect(leads.andWhere.mock.calls).toEqual([['c.created_at BETWEEN :start AND :end', { start, end }]]);
    });

    it('counts distinct buyers for the lead owner even if another salesperson took the order', () => {
        service['leadConversionQuery'](start, end, 7);
        expect(leads.andWhere).toHaveBeenCalledWith('c.assigned_to_id = :uid', { uid: 7 });
        const join = leads.leftJoin.mock.calls[0][2];
        expect(join).toContain('o.order_date BETWEEN :start AND :end');
        expect(join).toContain("o.status NOT IN ('QUOTATION', 'CANCELLED')");
        expect(join).not.toContain('o.assigned_to_id');
        expect(leads.select).toHaveBeenCalledWith('COUNT(DISTINCT c.id)', 'total');
        expect(leads.addSelect).toHaveBeenCalledWith('COUNT(DISTINCT o.customer_id)', 'won');
    });

    it('omits empty sources, rounds rates and defaults a missing order average to zero', async () => {
        const result = await service['calculateFunnelData'](start, end, 7);
        expect(result).toEqual([
            expect.objectContaining({ source: 'WEBSITE', leads: 3, qualified: 2, unqualified: 1,
                won: 2, winRate: 67, avgOrderValue: 121 }),
            expect.objectContaining({ source: 'OTHER', leads: 1, won: 0, winRate: 0, avgOrderValue: 0 }),
        ]);
        expect(leads.groupBy).toHaveBeenCalledWith('c.lead_source');
        expect(orders.groupBy).toHaveBeenCalledWith('c.lead_source');
        expect(orders.andWhere).toHaveBeenCalledWith('o.assigned_to_id = :uid', { uid: 7 });
        expect(orders.andWhere).toHaveBeenCalledWith('o.order_date BETWEEN :start AND :end', { start, end });
    });

    it('distinguishes growth from zero and two empty periods', async () => {
        leads.getRawOne.mockResolvedValueOnce({ total: '3', won: '1' });
        const scoped = Object.assign(Object.create(service), {
            getNetSalesRevenue: jest.fn().mockResolvedValueOnce(100).mockResolvedValueOnce(0),
            sumOrderPaidRevenueInRange: jest.fn().mockResolvedValue(0),
        });
        const result = await scoped.calculateKPIs(start, end,
            new Date('2026-01-03T17:00:00Z'), new Date('2026-01-31T16:59:59.999Z'), 7);
        expect(result.conversionRate).toBe(33);
        expect(result.trends).toEqual({
            leadsTrend: 100, actualTrend: 100, expectedTrend: 0, paidTrend: 0, pipelineTrend: 0,
        });
    });
});
