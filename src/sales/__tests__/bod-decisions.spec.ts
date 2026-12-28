import { DataSource } from 'typeorm';
import {
  FORECAST_PIPELINE_ALLOCATION,
  SalesService,
  UNKNOWN_LEAD_SOURCE,
  UNKNOWN_LEAD_SOURCE_LABEL,
} from '../sales.service';
import { SalesOwnerScopeService } from '../../system/sales-owner-scope.service';

function makeQb(overrides: Partial<Record<string, any>> = {}) {
  const calls: {
    select: any[];
    addSelect: any[];
    where: any[];
    andWhere: any[];
    leftJoin: any[];
    groupBy: any[];
  } = {
    select: [],
    addSelect: [],
    where: [],
    andWhere: [],
    leftJoin: [],
    groupBy: [],
  };
  const qb: any = {
    calls,
    select: jest.fn((...args: any[]) => { calls.select.push(args); return qb; }),
    addSelect: jest.fn((...args: any[]) => { calls.addSelect.push(args); return qb; }),
    innerJoin: jest.fn().mockReturnThis(),
    leftJoin: jest.fn((...args: any[]) => { calls.leftJoin.push(args); return qb; }),
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    where: jest.fn((...args: any[]) => { calls.where.push(args); return qb; }),
    andWhere: jest.fn((...args: any[]) => { calls.andWhere.push(args); return qb; }),
    groupBy: jest.fn((...args: any[]) => { calls.groupBy.push(args); return qb; }),
    addGroupBy: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    getRawOne: jest.fn().mockResolvedValue(overrides.rawOne ?? { total: '0', won: '0' }),
    getRawMany: jest.fn().mockResolvedValue(overrides.rawMany ?? []),
    getMany: jest.fn().mockResolvedValue(overrides.many ?? []),
    getCount: jest.fn().mockResolvedValue(overrides.count ?? 0),
  };
  return qb;
}

describe('BOD Dashboard 7 decisions (BOD-DECISIONS)', () => {
  it('Q2 Dự báo: phân bổ giá trị phễu có trọng số MỘT lần (50% hiện tại, 30% T+1, 20% T+2 = 100%)', async () => {
    expect(FORECAST_PIPELINE_ALLOCATION).toEqual({
      currentMonth: 0.5,
      nextMonth: 0.3,
      monthAfterNext: 0.2,
    });
    expect(
      FORECAST_PIPELINE_ALLOCATION.currentMonth +
      FORECAST_PIPELINE_ALLOCATION.nextMonth +
      FORECAST_PIPELINE_ALLOCATION.monthAfterNext,
    ).toBeCloseTo(1, 10);

    // Weighted pipeline = 10_000_000 * 0.8 (NEGOTIATION) + 4_000_000 * 0.5 (SAMPLE_APPROVED) = 10_000_000
    const openLeads = [
      { id: 1, lead_status: 'NEGOTIATION', potential_value: '10000000' },
      { id: 2, lead_status: 'SAMPLE_APPROVED', potential_value: '4000000' },
    ];
    const getNetSalesRevenue = jest.fn()
      .mockResolvedValueOnce(7000000); // current month actual (partial month, still its own query)
    const getNetSalesRevenueByMonth = jest.fn(async (keys: string[]) =>
      new Map(keys.map((k, i) => [k, [1000000, 2000000, 3000000][i - 9] ?? 0])));

    const service: any = Object.assign(Object.create(SalesService.prototype), {
      FORECAST_WEIGHTS: {
        NEW: 0.05,
        CONTACTED: 0.10,
        QUALIFIED: 0.20,
        SAMPLE_APPROVED: 0.50,
        NEGOTIATION: 0.80,
        WON: 1.0,
      },
      customerRepo: { find: jest.fn().mockResolvedValue(openLeads) },
      getNetSalesRevenue,
      getNetSalesRevenueByMonth,
    });

    const forecast = await service.calculateForecastData();
    expect(forecast).toHaveLength(6);
    expect(forecast[3]).toMatchObject({
      actualRevenue: 7000000,
      forecastRevenue: 7000000 + 5000000, // actual + 50% of 10M
    });
    expect(forecast[4]).toMatchObject({
      actualRevenue: 0,
      forecastRevenue: 3000000, // 30% of 10M
    });
    expect(forecast[5]).toMatchObject({
      actualRevenue: 0,
      forecastRevenue: 2000000, // 20% of 10M
    });
  });

  it('Q3 Bảng điểm (targets): cộng chỉ tiêu các tháng nằm trong kỳ lọc, không cộng trùng month=0', async () => {
    const custQb = makeQb({ rawMany: [] });
    const orderQb = makeQb({ rawMany: [], many: [] });
    const targets = [
      // User 1: có chỉ tiêu từng tháng 1, 2, 3 và có thêm bản ghi month=0 -> chỉ cộng tháng 1+2+3 (không cộng trùng month=0)
      { id: 1, user_id: 1, year: 2026, month: 0, target_revenue: '999000', target_leads: 99, target_activities: 99 },
      { id: 2, user_id: 1, year: 2026, month: 1, target_revenue: '1000', target_leads: 10, target_activities: 20 },
      { id: 3, user_id: 1, year: 2026, month: 2, target_revenue: '2000', target_leads: 15, target_activities: 25 },
      { id: 4, user_id: 1, year: 2026, month: 3, target_revenue: '3000', target_leads: 20, target_activities: 30 },
      // User 2: chỉ có month=0, lọc 3 tháng -> không áp nguyên năm cho 3 tháng
      { id: 5, user_id: 2, year: 2026, month: 0, target_revenue: '12000', target_leads: 120, target_activities: 240 },
    ];
    const service: any = Object.assign(Object.create(SalesService.prototype), {
      userRepo: {
        find: jest.fn().mockResolvedValue([
          { id: 1, full_name: 'Nhân viên Demo 01' },
          { id: 2, full_name: 'Nhân viên Demo 02' },
        ]),
      },
      targetRepo: { find: jest.fn().mockResolvedValue(targets) },
      customerRepo: { createQueryBuilder: () => custQb, find: jest.fn().mockResolvedValue([]) },
      orderRepo: { createQueryBuilder: () => orderQb },
      addNetSalesRevenue: jest.fn().mockReturnValue('TRUE'),
    });

    // Lọc 15/01 -> 05/03 (3 tháng có phần giao)
    const rowsPartial = await service.calculateScorecardData(
      new Date('2026-01-15T00:00:00Z'),
      new Date('2026-03-05T16:59:59Z'),
    );
    expect(rowsPartial).toEqual([
      expect.objectContaining({
        userId: 1,
        hasTarget: true,
        targetRevenue: 6000,
        targetLeads: 45,
        targetActivities: 75,
      }),
    ]);

    // Lọc đủ 12 tháng -> User 2 dùng month=0, User 1 vẫn dùng tổng tháng 1..12 (không cộng trùng)
    const rowsFullYear = await service.calculateScorecardData(
      new Date('2026-01-01T00:00:00Z'),
      new Date('2026-12-31T16:59:59Z'),
    );
    expect(rowsFullYear).toEqual([
      expect.objectContaining({ userId: 1, hasTarget: true, targetRevenue: 6000 }),
      expect.objectContaining({ userId: 2, hasTarget: true, targetRevenue: 12000, targetLeads: 120, targetActivities: 240 }),
    ]);
  });

  it('Q3 Bảng điểm (avgDaysToClose): ưu tiên ngày phiếu giao đã xuất, không có thì fallback updated_at và chặn âm', async () => {
    const custQb = makeQb({ rawMany: [] });
    const closedOrders = [
      // Có phiếu giao: 2026-12-01 -> 2026-12-05 = 4 ngày (bỏ qua updated_at xa hơn)
      { id: 101, assigned_to_id: 7, order_date: new Date('2026-12-01T03:00:00Z'), updated_at: new Date('2026-12-20T03:00:00Z') },
      // Có phiếu giao nhưng backdate trước ngày đơn -> chặn âm về 0 ngày
      { id: 102, assigned_to_id: 7, order_date: new Date('2026-12-10T03:00:00Z'), updated_at: new Date('2026-12-10T03:00:00Z') },
      // Không có phiếu giao: fallback updated_at = 2 ngày
      { id: 103, assigned_to_id: 8, order_date: new Date('2026-12-01T03:00:00Z'), updated_at: new Date('2026-12-03T03:00:00Z') },
    ];
    let orderQbIndex = 0;
    const orderRepo = {
      createQueryBuilder: jest.fn(() => {
        orderQbIndex += 1;
        return orderQbIndex === 1
          ? makeQb({ rawMany: [{ uid: 7, total: '100' }, { uid: 8, total: '100' }] })
          : makeQb({ many: closedOrders });
      }),
    };
    const deliveryQb = makeQb({
      rawMany: [
        { orderId: 101, deliveredAt: '2026-12-05' },
        { orderId: 102, deliveredAt: '2026-12-08' },
      ],
    });
    const service: any = Object.assign(Object.create(SalesService.prototype), {
      userRepo: {
        find: jest.fn().mockResolvedValue([
          { id: 7, full_name: 'Nhân viên Demo 07' },
          { id: 8, full_name: 'Nhân viên Demo 08' },
        ]),
      },
      targetRepo: { find: jest.fn().mockResolvedValue([]) },
      customerRepo: { createQueryBuilder: () => custQb, find: jest.fn().mockResolvedValue([]) },
      orderRepo,
      deliveryRepo: { createQueryBuilder: () => deliveryQb },
      addNetSalesRevenue: jest.fn().mockReturnValue('TRUE'),
    });

    const rows = await service.calculateScorecardData(new Date('2026-12-01'), new Date('2026-12-31'));
    expect(rows).toEqual([
      expect.objectContaining({ userId: 7, avgDaysToClose: 2 }), // (4 + 0) / 2 = 2
      expect.objectContaining({ userId: 8, avgDaysToClose: 2 }),
    ]);
  });

  it('Q5 Top Danh mục: gộp hạng 11 trở đi thành 1 dòng "Khác" với SL, doanh thu và số đơn distinct đúng', async () => {
    const allCategories = Array.from({ length: 12 }, (_, idx) => ({
      categoryId: idx + 1,
      category: `Danh mục ${idx + 1}`,
      totalQuantity: String(10 - (idx % 3)),
      totalRevenue: String((12 - idx) * 100000),
      orderCount: '2',
    }));
    let qbCall = 0;
    const dataSource = new DataSource({ type: 'postgres' });
    const buildQb = (rawMany: any[], rawOne?: any) => {
      const qb = dataSource.createQueryBuilder().from('sales_order_items', 'i');
      jest.spyOn(qb, 'leftJoin').mockImplementation(function (this: any, ...args: any[]) {
        if (typeof args[0] === 'string') return this;
        return DataSource.prototype.createQueryBuilder.call(dataSource).leftJoin.apply(this, args as any);
      });
      jest.spyOn(qb, 'innerJoin').mockReturnThis();
      jest.spyOn(qb, 'getRawMany').mockResolvedValue(rawMany);
      jest.spyOn(qb, 'getRawOne').mockResolvedValue(rawOne ?? { orderCount: '0' });
      return qb;
    };
    const tailQb = buildQb([], { orderCount: '3' }); // 2 danh mục cuối cùng chung 1 đơn nên distinct = 3 thay vì 2+2=4
    // Repo thật chọn mọi cột của alias i theo mặc định; truy vấn dòng Khác phải xoá chúng (chỉ hàm tổng hợp, không GROUP BY).
    const tailSelect = jest.spyOn(tailQb, 'select');
    const itemRepo = {
      createQueryBuilder: jest.fn(() => {
        qbCall += 1;
        return qbCall === 1 ? buildQb(allCategories) : tailQb;
      }),
    };
    const service: any = Object.assign(Object.create(SalesService.prototype), { itemRepo });

    const rows = await service.calculateTopCategoriesData(new Date('2026-12-01'), new Date('2026-12-31'));

    expect(rows).toHaveLength(11);
    expect(rows.slice(0, 10).map((r: any) => r.categoryId)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const other = rows[10];
    expect(other).toEqual({
      categoryId: null,
      category: 'Khác',
      isOther: true,
      totalQuantity: Number(allCategories[10].totalQuantity) + Number(allCategories[11].totalQuantity),
      totalRevenue: 200000 + 100000,
      orderCount: 3,
    });
    expect(tailQb.getQuery()).toContain('NOT IN');
    expect(tailSelect).toHaveBeenCalledWith([]);
  });

  it('Q4 Lọc nhân viên & Q7 Tốc độ: Forecast/MonthlyTrend/LostReasons nhận assignedToId; Scorecard giữ team; AR giữ spec; trả previousKpi', async () => {
    const getValue = jest.fn().mockResolvedValue('false');
    const ownerScope = new SalesOwnerScopeService(
      { getValue } as any,
      { hasAny: async () => true } as any,
    );
    const service: any = Object.assign(Object.create(SalesService.prototype), { ownerScope });

    const spies = {
      kpi: jest.spyOn(service, 'calculateKPIs').mockResolvedValue({
        totalLeads: 5,
        conversionRate: 40,
        convertedFromPriorLeads: 2,
        pipelineValue: 100,
        expectedRevenue: 200,
        actualRevenue: 300,
        paidRevenue: 250,
        funnelStages: { new: 5, contacted: 3, qualified: 2, sample_approved: 1, negotiation: 1, won: 2 },
        trends: { leadsTrend: 25, expectedTrend: 0, actualTrend: 50, paidTrend: 0, pipelineTrend: 0 },
        previousKpi: { totalLeads: 4, conversionRate: 25, pipelineValue: 100, expectedRevenue: 200, actualRevenue: 200, paidRevenue: 250 },
      }),
      funnel: jest.spyOn(service, 'calculateFunnelData').mockResolvedValue([]),
      velocity: jest.spyOn(service, 'calculateVelocityData').mockResolvedValue([]),
      scorecard: jest.spyOn(service, 'calculateScorecardData').mockResolvedValue([]),
      forecast: jest.spyOn(service, 'calculateForecastData').mockResolvedValue([]),
      topProducts: jest.spyOn(service, 'calculateTopProductsData').mockResolvedValue([]),
      lostReasons: jest.spyOn(service, 'calculateLostReasonData').mockResolvedValue([]),
      ar: jest.spyOn(service, 'calculateAccountsReceivableData').mockResolvedValue({ details: [], summary: {} }),
      monthlyTrend: jest.spyOn(service, 'calculateMonthlyTrendData').mockResolvedValue([]),
      topCustomers: jest.spyOn(service, 'calculateTopCustomersData').mockResolvedValue([]),
      highValue: jest.spyOn(service, 'calculateHighValueLeadsData').mockResolvedValue([]),
      topCategories: jest.spyOn(service, 'calculateTopCategoriesData').mockResolvedValue([]),
      region: jest.spyOn(service, 'calculateRegionData').mockResolvedValue([]),
    };

    // Owner scope tắt, quản lý chọn nhân viên 12
    const res = await service.getAnalyticsDashboard(
      { startDate: '2026-12-01', endDate: '2026-12-31', assignedToId: 12 },
      { id: 1, groupId: 1 },
    );

    expect(spies.forecast).toHaveBeenCalledWith(12, expect.any(Promise), expect.any(Date));
    expect(spies.monthlyTrend).toHaveBeenCalledWith(12, expect.any(Promise), expect.any(Date));
    expect(spies.lostReasons).toHaveBeenCalledWith(expect.any(Date), expect.any(Date), 12);
    expect(spies.scorecard).toHaveBeenCalledWith(expect.any(Date), expect.any(Date), undefined);
    expect(spies.ar).toHaveBeenCalledWith(undefined);
    expect(res.previousKpi).toEqual({
      totalLeads: 4,
      conversionRate: 25,
      pipelineValue: 100,
      expectedRevenue: 200,
      actualRevenue: 200,
      paidRevenue: 250,
    });
    expect(res.kpi).not.toHaveProperty('previousKpi');
    expect(res.kpi.convertedFromPriorLeads).toBe(2);

    // Owner scope bật, nhân viên bị giới hạn (id=12) cố chọn 23 -> tất cả bị chặn về -1
    getValue.mockResolvedValue('true');
    jest.spyOn(ownerScope, 'predicate').mockResolvedValue({
      parameters: { salesOwnerScopeActorId: 12 },
    } as any);
    await service.getAnalyticsDashboard(
      { startDate: '2026-12-01', endDate: '2026-12-31', assignedToId: 23 },
      { id: 12, groupId: 2 },
    );
    expect(spies.forecast).toHaveBeenLastCalledWith(-1, expect.any(Promise), expect.any(Date));
    expect(spies.monthlyTrend).toHaveBeenLastCalledWith(-1, expect.any(Promise), expect.any(Date));
    expect(spies.lostReasons).toHaveBeenLastCalledWith(expect.any(Date), expect.any(Date), -1);
    expect(spies.scorecard).toHaveBeenLastCalledWith(expect.any(Date), expect.any(Date), -1);
    expect(spies.ar).toHaveBeenLastCalledWith(-1);
  });

  it('Q1 Tỷ lệ chốt: calculateKPIs tính convertedFromPriorLeads (lead tạo trước kỳ, đơn hợp lệ đầu tiên trong kỳ, loại báo giá/huỷ/nội bộ)', async () => {
    const custQb = makeQb({ rawOne: { total: '3', won: '1' }, count: 1 });
    let orderCall = 0;
    const priorOrderQb = makeQb({ rawOne: { count: '4' } });
    const otherOrderQb = makeQb({ rawOne: { total: '0' } });
    const service: any = Object.assign(Object.create(SalesService.prototype), {
      customerRepo: { createQueryBuilder: () => custQb },
      orderRepo: {
        createQueryBuilder: jest.fn(() => {
          orderCall += 1;
          return orderCall === 1 ? priorOrderQb : otherOrderQb;
        }),
      },
      getNetSalesRevenue: jest.fn().mockResolvedValueOnce(500000).mockResolvedValueOnce(250000),
      sumOrderPaidRevenueInRange: jest.fn().mockResolvedValueOnce(400000).mockResolvedValueOnce(200000),
    });

    const start = new Date('2026-12-01T00:00:00Z');
    const end = new Date('2026-12-31T23:59:59Z');
    const kpi = await service.calculateKPIs(start, end, new Date('2026-11-01T00:00:00Z'), new Date('2026-11-30T23:59:59Z'), 7);

    expect(kpi.convertedFromPriorLeads).toBe(4);
    expect(kpi.previousKpi).toEqual({
      totalLeads: 3,
      conversionRate: 33,
      pipelineValue: 3,
      expectedRevenue: 0,
      actualRevenue: 250000,
      paidRevenue: 200000,
    });
    expect(priorOrderQb.calls.andWhere).toContainEqual(['c.created_at < :priorLeadStart', { priorLeadStart: start }]);
    expect(priorOrderQb.calls.andWhere).toContainEqual(['prior_o.id IS NULL']);
    expect(priorOrderQb.calls.andWhere).toContainEqual(['c.assigned_to_id = :uid', { uid: 7 }]);
    expect(priorOrderQb.calls.where[0][0]).toContain('o.status NOT IN');
  });

  it('Q6 Nguồn lead: gom NULL/rỗng/ngoài danh sách thành "Chưa rõ nguồn" trong Funnel và Lost Reasons', async () => {
    const leadQb = makeQb({
      rawMany: [
        { source: 'WEBSITE', total: '2', qualified: '1', won: '1' },
        { source: null, total: '2', qualified: '1', won: '0' },
        { source: '', total: '1', qualified: '0', won: '1' },
        { source: 'ZALO_OA', total: '1', qualified: '1', won: '0' },
      ],
    });
    const orderQb = makeQb({
      rawMany: [
        { source: 'WEBSITE', avg: '1000', sum: '1000', cnt: '1' },
        { source: null, avg: '2000', sum: '2000', cnt: '1' },
        { source: 'ZALO_OA', avg: '4000', sum: '8000', cnt: '2' },
      ],
    });
    const lostQb = makeQb({
      rawMany: [
        { source: 'FACEBOOK', lostCount: '1', lostValue: '100000', totalCount: '2' },
        { source: null, lostCount: '2', lostValue: '300000', totalCount: '3' },
        { source: 'UNKNOWN_SRC', lostCount: '1', lostValue: '200000', totalCount: '1' },
      ],
    });

    const service: any = Object.assign(Object.create(SalesService.prototype), {
      customerRepo: {
        createQueryBuilder: jest.fn()
          .mockReturnValueOnce(leadQb)
          .mockReturnValueOnce(lostQb),
      },
      orderRepo: { createQueryBuilder: () => orderQb },
    });

    const start = new Date('2026-12-01T00:00:00Z');
    const end = new Date('2026-12-31T23:59:59Z');
    const funnel = await service.calculateFunnelData(start, end);
    const totalFunnelLeads = funnel.reduce((s: number, r: any) => s + r.leads, 0);
    expect(totalFunnelLeads).toBe(6); // 2 + (2+1+1) khớp kpi.totalLeads
    expect(funnel).toContainEqual({
      source: UNKNOWN_LEAD_SOURCE,
      sourceLabel: UNKNOWN_LEAD_SOURCE_LABEL,
      leads: 4,
      qualified: 2,
      unqualified: 2,
      won: 1,
      winRate: 25,
      avgOrderValue: 3333, // (2000 + 8000) / (1 + 2) = 3333.33 -> 3333
    });

    const lost = await service.calculateLostReasonData(start, end);
    expect(lost).toContainEqual({
      source: UNKNOWN_LEAD_SOURCE,
      sourceLabel: UNKNOWN_LEAD_SOURCE_LABEL,
      lostCount: 3,
      lostValue: 500000,
      totalLeads: 4,
      lostRate: 75,
    });
  });
});
