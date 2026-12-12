import { SalesOrderStatus } from '../../sales/sales-order.entity';
import { DashboardController } from '../dashboard.controller';

describe('DashboardController — VN Date Boundaries (FIX-RPT1)', () => {
  const originalTz = process.env.TZ;

  afterEach(() => {
    jest.useRealTimers();
    if (originalTz === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = originalTz;
    }
  });

  function createHarness() {
    const qb: any = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue({ total: 100000 }),
    };
    const orderRepo: any = {
      count: jest.fn().mockResolvedValue(3),
      createQueryBuilder: jest.fn(() => qb),
    };
    const stockRepo: any = { count: jest.fn().mockResolvedValue(0) };
    const receiptRepo: any = { count: jest.fn().mockResolvedValue(0) };
    const poRepo: any = { count: jest.fn().mockResolvedValue(0) };

    const controller = new DashboardController(orderRepo, stockRepo, receiptRepo, poRepo);
    return { controller, orderRepo, qb };
  }

  it.each(['UTC', 'Asia/Ho_Chi_Minh'])(
    'uses VN day and month boundaries at 00:30 VN and 23:30 VN when TZ=%s',
    async (tz) => {
      process.env.TZ = tz;

      // 00:30 VN on 2026-12-01 (17:30 UTC on 2026-11-30)
      jest.useFakeTimers().setSystemTime(new Date('2026-11-30T17:30:00.000Z'));
      const morning = createHarness();
      await morning.controller.getStats();

      const morningOrderDateFilter = morning.orderRepo.count.mock.calls[0][0].where.order_date;
      expect(morningOrderDateFilter.value).toEqual([
        new Date('2026-11-30T17:00:00.000Z'),
        new Date('2026-12-01T16:59:59.999Z'),
      ]);
      expect(morning.qb.where).toHaveBeenCalledWith('order.order_date >= :start', {
        start: new Date('2026-11-30T17:00:00.000Z'),
      });

      // 23:30 VN on 2026-12-31 (16:30 UTC on 2026-12-31)
      jest.useFakeTimers().setSystemTime(new Date('2026-12-31T16:30:00.000Z'));
      const lateNight = createHarness();
      await lateNight.controller.getStats();

      const lateOrderDateFilter = lateNight.orderRepo.count.mock.calls[0][0].where.order_date;
      expect(lateOrderDateFilter.value).toEqual([
        new Date('2026-12-30T17:00:00.000Z'),
        new Date('2026-12-31T16:59:59.999Z'),
      ]);
      expect(lateNight.qb.where).toHaveBeenCalledWith('order.order_date >= :start', {
        start: new Date('2026-11-30T17:00:00.000Z'),
      });
    },
  );

  it('excludes QUOTATION and CANCELLED from ordersToday and revenueMonth', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-10T05:00:00.000Z'));

    const sampleOrders = [
      { id: 1, status: SalesOrderStatus.QUOTATION, total_amount: 500000 },
      { id: 2, status: SalesOrderStatus.CANCELLED, total_amount: 300000 },
      { id: 3, status: SalesOrderStatus.SO_PENDING, total_amount: 200000 },
      { id: 4, status: SalesOrderStatus.COMPLETED, total_amount: 450000 },
    ];

    const qbState: { excludedStatuses?: SalesOrderStatus[] } = {};
    const qb: any = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn((clause: string, params: Record<string, any>) => {
        if (clause.includes('NOT IN') && Array.isArray(params?.excludedStatuses)) {
          qbState.excludedStatuses = params.excludedStatuses;
        }
        return qb;
      }),
      getRawOne: jest.fn(async () => {
        const excluded = new Set(qbState.excludedStatuses ?? []);
        const total = sampleOrders
          .filter((o) => !excluded.has(o.status))
          .reduce((sum, o) => sum + o.total_amount, 0);
        return { total };
      }),
    };

    const orderRepo: any = {
      count: jest.fn(async (opts?: any) => {
        if (!opts?.where?.order_date) return 0;
        const statusOp = opts.where.status;
        // TypeORM Not(In([...])) produces FindOperator(type='not', child=FindOperator(type='in', value=[...]))
        const inner = statusOp?.type === 'not' ? statusOp.child : undefined;
        const excluded = new Set<SalesOrderStatus>(
          inner?.type === 'in' && Array.isArray(inner.value) ? inner.value : [],
        );
        return sampleOrders.filter((o) => !excluded.has(o.status)).length;
      }),
      createQueryBuilder: jest.fn(() => qb),
    };
    const stockRepo: any = { count: jest.fn().mockResolvedValue(0) };
    const receiptRepo: any = { count: jest.fn().mockResolvedValue(0) };
    const poRepo: any = { count: jest.fn().mockResolvedValue(0) };

    const controller = new DashboardController(orderRepo, stockRepo, receiptRepo, poRepo);
    const result = await controller.getStats();

    expect(result.sales.ordersToday).toBe(2);
    expect(result.sales.revenueMonth).toBe(650000);
    expect(qb.andWhere).toHaveBeenCalledWith(
      'order.status NOT IN (:...excludedStatuses)',
      { excludedStatuses: [SalesOrderStatus.QUOTATION, SalesOrderStatus.CANCELLED] },
    );
  });
});
