import { SalesService } from '../sales.service';

function makeQb(rows: any[] = [], countFn?: (params: any) => number) {
  const state: { whereSql: string[]; andWhereCalls: Array<[string, any]> } = {
    whereSql: [],
    andWhereCalls: [],
  };
  const qb: any = {
    state,
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    innerJoin: jest.fn().mockReturnThis(),
    leftJoin: jest.fn().mockReturnThis(),
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    where: jest.fn((sql: string) => {
      state.whereSql.push(sql);
      return qb;
    }),
    andWhere: jest.fn((sql: string, params?: any) => {
      state.andWhereCalls.push([sql, params]);
      return qb;
    }),
    groupBy: jest.fn().mockReturnThis(),
    addGroupBy: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    getRawOne: jest.fn().mockResolvedValue({ total: '0', won: '0' }),
    getRawMany: jest.fn().mockResolvedValue(rows),
    getMany: jest.fn().mockResolvedValue([]),
    getCount: jest.fn(async () => {
      if (countFn) return countFn(state);
      return 0;
    }),
  };
  return qb;
}

describe('BOD Dashboard audit fixes', () => {
  it('calculateKPIs funnelStages dùng leadCohort (giữ cả khách đã chuyển đổi type=CUSTOMER) và pipeline giữ lead_status IS NULL', async () => {
    const qbs: any[] = [];
    const customers = [
      { id: 1, type: 'CUSTOMER', lead_status: 'WON' },
      { id: 2, type: 'LEAD', lead_status: 'CONTACTED' },
    ];
    const customerRepo = {
      createQueryBuilder: jest.fn(() => {
        const qb = makeQb([], (state) => {
          const statusCall = state.andWhereCalls.find(([s]) => s.includes('c.lead_status IN'));
          if (!statusCall) return customers.length;
          const allowed: string[] = statusCall[1].s;
          // Chỉ đếm đúng khi query cho phép type=CUSTOMER (lead_status IS NOT NULL)
          const keepsConverted = state.whereSql.some((w) => w.includes('c.lead_status IS NOT NULL'));
          return customers.filter(
            (c) => (keepsConverted || c.type === 'LEAD') && allowed.includes(c.lead_status),
          ).length;
        });
        // Funnel giờ là 1 câu COUNT(*) FILTER: mô phỏng từng cột FILTER trên cùng dữ liệu.
        const defaultRaw = qb.getRawOne.getMockImplementation();
        qb.getRawOne = jest.fn(async () => {
          const filters = qb.addSelect.mock.calls.filter(([e]: [string]) => e.includes('FILTER'));
          if (!filters.length) return defaultRaw ? defaultRaw() : { total: '0', won: '0' };
          const keepsConverted = qb.state.whereSql.some((w: string) => w.includes('c.lead_status IS NOT NULL'));
          const row: any = {};
          for (const [expr, alias] of filters) {
            const allowed = [...expr.matchAll(/'([A-Z_]+)'/g)].map((m: any) => m[1]);
            row[alias] = String(customers.filter(
              (c) => (keepsConverted || c.type === 'LEAD') && allowed.includes(c.lead_status),
            ).length);
          }
          return row;
        });
        qbs.push(qb);
        return qb;
      }),
    };
    const orderQb = makeQb();
    const service: any = Object.assign(Object.create(SalesService.prototype), {
      customerRepo,
      orderRepo: { createQueryBuilder: () => orderQb },
      getNetSalesRevenue: jest.fn().mockResolvedValue(0),
      sumOrderPaidRevenueInRange: jest.fn().mockResolvedValue(0),
    });

    const start = new Date('2026-12-01T00:00:00Z');
    const end = new Date('2026-12-31T23:59:59Z');
    const kpi = await service.calculateKPIs(start, end, start, end);

    expect(kpi.funnelStages.contacted).toBe(2);
    expect(kpi.funnelStages.qualified).toBe(1);
    expect(kpi.funnelStages.sample_approved).toBe(1);
    expect(kpi.funnelStages.negotiation).toBe(1);

    const pipelineQbs = qbs.filter((qb) =>
      qb.state.andWhereCalls.some(([sql]: [string]) => sql.includes('c.lead_status IS NULL')),
    );
    expect(pipelineQbs.length).toBe(2);
  });

  it('calculateScorecardData newLeads dùng leadCohort để không bỏ sót lead đã chuyển thành khách trong kỳ', async () => {
    const custQb = makeQb([{ uid: 5, count: '3' }]);
    const orderQb = makeQb([]);
    const service: any = Object.assign(Object.create(SalesService.prototype), {
      userRepo: { find: jest.fn().mockResolvedValue([{ id: 5, full_name: 'Nhân viên Demo 05' }]) },
      targetRepo: { find: jest.fn().mockResolvedValue([]) },
      customerRepo: {
        createQueryBuilder: () => custQb,
        find: jest.fn().mockResolvedValue([]),
      },
      orderRepo: { createQueryBuilder: () => orderQb },
      addNetSalesRevenue: jest.fn().mockReturnValue('TRUE'),
    });

    const rows = await service.calculateScorecardData(new Date('2026-12-01'), new Date('2026-12-31'));

    expect(custQb.state.whereSql).toContain("(c.type = 'LEAD' OR c.lead_status IS NOT NULL)");
    expect(rows).toEqual([
      expect.objectContaining({ userId: 5, newLeads: 3 }),
    ]);
  });

  it('calculateHighValueLeadsData giữ lead có lead_status IS NULL', async () => {
    const qb = makeQb();
    const service: any = Object.assign(Object.create(SalesService.prototype), {
      customerRepo: { createQueryBuilder: () => qb },
    });

    await service.calculateHighValueLeadsData();

    expect(qb.state.andWhereCalls).toContainEqual([
      '(c.lead_status IS NULL OR c.lead_status NOT IN (:...closed))',
      { closed: ['WON', 'LOST'] },
    ]);
  });

  it('calculateRegionData chuẩn hoá chuỗi rỗng/khoảng trắng của province và district cùng biểu thức SELECT và GROUP BY', async () => {
    const qb = makeQb([
      { province: 'Chưa cập nhật', district: 'Chưa cập nhật', totalRevenue: '500000', customerCount: '1', orderCount: '1' },
    ]);
    const service: any = Object.assign(Object.create(SalesService.prototype), {
      orderRepo: { createQueryBuilder: () => qb },
      addNetSalesRevenue: jest.fn().mockReturnValue('TRUE'),
    });

    const rows = await service.calculateRegionData(new Date('2026-12-01'), new Date('2026-12-31'));

    expect(qb.select).toHaveBeenCalledWith("COALESCE(NULLIF(TRIM(c.province), ''), 'Chưa cập nhật')", 'province');
    expect(qb.addSelect).toHaveBeenCalledWith("COALESCE(NULLIF(TRIM(c.district), ''), 'Chưa cập nhật')", 'district');
    expect(qb.groupBy).toHaveBeenCalledWith("COALESCE(NULLIF(TRIM(c.province), ''), 'Chưa cập nhật')");
    expect(qb.addGroupBy).toHaveBeenCalledWith("COALESCE(NULLIF(TRIM(c.district), ''), 'Chưa cập nhật')");
    expect(rows).toEqual([
      { province: 'Chưa cập nhật', district: 'Chưa cập nhật', totalRevenue: 500000, customerCount: 1, orderCount: 1 },
    ]);
  });
});
