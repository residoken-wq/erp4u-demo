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
});
