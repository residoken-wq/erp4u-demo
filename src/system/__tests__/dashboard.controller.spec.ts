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
    const getNetSalesRevenue = jest.fn().mockResolvedValue(100000);
    const orderRepo = { count: jest.fn().mockResolvedValue(3) };
    const stockRepo: any = { count: jest.fn().mockResolvedValue(0) };
    const receiptRepo: any = { count: jest.fn().mockResolvedValue(0) };
    const poRepo: any = { count: jest.fn().mockResolvedValue(0) };

    const controller = new DashboardController(orderRepo as any, stockRepo, receiptRepo, poRepo, { getNetSalesRevenue } as any);
    return { controller, orderRepo, getNetSalesRevenue };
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
      expect(morning.getNetSalesRevenue).toHaveBeenCalledWith(
        new Date('2026-11-30T17:00:00.000Z'), new Date('2026-12-01T16:59:59.999Z'), undefined,
      );

      // 23:30 VN on 2026-12-31 (16:30 UTC on 2026-12-31)
      jest.useFakeTimers().setSystemTime(new Date('2026-12-31T16:30:00.000Z'));
      const lateNight = createHarness();
      await lateNight.controller.getStats();

      const lateOrderDateFilter = lateNight.orderRepo.count.mock.calls[0][0].where.order_date;
      expect(lateOrderDateFilter.value).toEqual([
        new Date('2026-12-30T17:00:00.000Z'),
        new Date('2026-12-31T16:59:59.999Z'),
      ]);
      expect(lateNight.getNetSalesRevenue).toHaveBeenCalledWith(
        new Date('2026-11-30T17:00:00.000Z'), new Date('2026-12-31T16:59:59.999Z'), undefined,
      );
    },
  );

  it('excludes quotations and cancelled orders from the count and uses scoped net revenue', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-10T05:00:00.000Z'));

    const sampleOrders = [
      { id: 1, status: SalesOrderStatus.QUOTATION, total_amount: 500000 },
      { id: 2, status: SalesOrderStatus.CANCELLED, total_amount: 300000 },
      { id: 3, status: SalesOrderStatus.SO_PENDING, total_amount: 200000 },
      { id: 4, status: SalesOrderStatus.COMPLETED, total_amount: 450000 },
    ];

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
    };
    const stockRepo: any = { count: jest.fn().mockResolvedValue(0) };
    const receiptRepo: any = { count: jest.fn().mockResolvedValue(0) };
    const poRepo: any = { count: jest.fn().mockResolvedValue(0) };

    const getNetSalesRevenue = jest.fn().mockResolvedValue(550000);
    const ownerScope = { predicate: jest.fn().mockResolvedValue({ parameters: { salesOwnerScopeActorId: 7 } }) };
    const controller = new DashboardController(
      orderRepo, stockRepo, receiptRepo, poRepo, { getNetSalesRevenue } as any, ownerScope as any,
    );
    const result = await controller.getStats({ user: { id: 7 } });

    expect(result.sales.ordersToday).toBe(2);
    expect(result.sales.revenueMonth).toBe(550000);
    expect(getNetSalesRevenue).toHaveBeenCalledWith(expect.any(Date), expect.any(Date), 7);
  });
});
