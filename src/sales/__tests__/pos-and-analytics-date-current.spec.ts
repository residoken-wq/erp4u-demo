jest.mock('sanitize-html', () => jest.fn((s: string) => s));

import { SalesService } from '../sales.service';
import { Customer } from '../../customers/customer.entity';
import { InventoryStock } from '../../inventory/inventory-stock.entity';
import { SalesOrder } from '../sales-order.entity';
import { SalesOrderItem } from '../sales-order-item.entity';
import { Transaction } from '../../finance/transaction.entity';
import { dateRangeVN, todayVN } from '../../common/business-date';

describe('SalesService — POS Default Date & Analytics Date Range Current Behavior (TEST-COV13)', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  function createPosHarness() {
    const savedTransactions: any[] = [];
    const assertPeriodOpenForDate = jest.fn().mockResolvedValue(undefined);

    const mockOrderRepo: any = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((o: any) => ({ id: 1, ...o })),
      save: jest.fn(async (o: any) => ({ id: 1, ...o })),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      })),
    };
    const mockItemRepo: any = {
      create: jest.fn((i: any) => ({ id: 1, ...i })),
      save: jest.fn(async (i: any) => i),
    };
    const mockTransRepo: any = {
      create: jest.fn((t: any) => ({ id: savedTransactions.length + 1, ...t })),
      save: jest.fn(async (t: any) => {
        savedTransactions.push(t);
        return t;
      }),
      find: jest.fn().mockResolvedValue([]),
    };
    const mockCustomerRepo: any = {
      findOne: jest.fn().mockResolvedValue({ id: 10, name: 'Khách hàng Test 01' }),
    };
    const mockStockRepo: any = {
      findOne: jest.fn().mockResolvedValue({ quantity: 100 }),
    };
    const mockManager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === Customer) return mockCustomerRepo;
        if (entity === InventoryStock) return mockStockRepo;
        if (entity === SalesOrder) return mockOrderRepo;
        if (entity === SalesOrderItem) return mockItemRepo;
        if (entity === Transaction) return mockTransRepo;
        return {
          findOne: jest.fn().mockResolvedValue(null),
          save: jest.fn(async (x: any) => x),
          create: jest.fn((x: any) => x),
        };
      }),
      query: jest.fn(),
    };
    const mockDataSource: any = {
      options: { type: 'better-sqlite3' },
      transaction: jest.fn(async (cb: (mgr: any) => Promise<any>) => cb(mockManager)),
    };
    const mockProductsService: any = {
      findOne: jest.fn(async (id: number) => ({
        id,
        sku: `SKU-${id}`,
        name: `Sản phẩm Test ${id}`,
        base_price: 50000,
        product_type: 'STANDARD',
      })),
      getComboComponents: jest.fn().mockResolvedValue([]),
    };
    const mockInventoryService: any = {
      assertWarehouseInTx: jest.fn().mockResolvedValue(undefined),
      lockStocksInOrder: jest.fn().mockResolvedValue(undefined),
      adjustStock: jest.fn().mockResolvedValue({}),
      getStockQuantity: jest.fn().mockResolvedValue(100),
    };
    const mockSystemService: any = {
      getValue: jest.fn(async (key: string) => {
        if (key === 'POS_SHIFT_REQUIRED') return 'false';
        if (key === 'ALLOW_NEGATIVE_STOCK_POS') return 'false';
        if (key === 'POS_MAX_DISCOUNT_RATE') return '10';
        return null;
      }),
      logAction: jest.fn().mockResolvedValue({}),
    };
    const mockFinanceService: any = {
      assertPeriodOpenForDate,
      resolvePosAccountId: jest.fn().mockResolvedValue(1),
    };

    const service = new SalesService(
      mockOrderRepo,
      mockItemRepo,
      {} as any,
      {} as any,
      { delete: jest.fn() } as any,
      { findOne: jest.fn(), create: jest.fn(), save: jest.fn() } as any,
      { create: jest.fn(), save: jest.fn(), find: jest.fn().mockResolvedValue([]) } as any,
      mockSystemService,
      mockTransRepo,
      {} as any,
      {} as any,
      { findOne: jest.fn() } as any,
      { create: jest.fn(), save: jest.fn() } as any,
      {} as any,
      mockCustomerRepo,
      mockProductsService,
      mockInventoryService,
      { convertToCustomer: jest.fn() } as any,
      { create: jest.fn() } as any,
      { createSOProject: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      undefined,
      undefined,
      undefined,
      { hasAny: jest.fn().mockResolvedValue(true) } as any,
      mockDataSource,
      mockFinanceService,
    );

    return { service, savedTransactions, assertPeriodOpenForDate };
  }

  describe('posCheckout default accounting date at VN midnight/morning boundary', () => {
    it.each([
      { label: '00:30 giờ VN', utcIso: '2026-11-30T17:30:00.000Z', expectedTxDate: '2026-11-30', expectedVnDate: '2026-12-01' },
      { label: '06:59 giờ VN', utcIso: '2026-11-30T23:59:00.000Z', expectedTxDate: '2026-11-30', expectedVnDate: '2026-12-01' },
      { label: '07:00 giờ VN', utcIso: '2026-12-01T00:00:00.000Z', expectedTxDate: '2026-12-01', expectedVnDate: '2026-12-01' },
    ])(
      'POS lúc $label ghi ngày $expectedTxDate (so với ngày VN $expectedVnDate)',
      async ({ utcIso, expectedTxDate, expectedVnDate }) => {
        jest.useFakeTimers().setSystemTime(new Date(utcIso));
        const { service, savedTransactions, assertPeriodOpenForDate } = createPosHarness();

        await service.posCheckout(
          {
            customer_id: 10,
            items: [{ product_id: 1, quantity: 1, unit_price: 50000 }],
            payments: [{ method: 'CASH', amount: 50000 }],
          } as any,
          { id: 1, username: 'pos-test' },
        );

        expect(assertPeriodOpenForDate).toHaveBeenCalledWith(
          expectedTxDate,
          expect.anything(),
          expect.objectContaining({ contextLabel: 'thanh toán POS' }),
        );
        expect(savedTransactions).toHaveLength(1);
        expect(savedTransactions[0].date).toBe(expectedTxDate);
        expect(todayVN()).toBe(expectedVnDate);
      },
    );

    it.skip('BUG: POS lúc 00:30 và 06:59 giờ VN phải kiểm khóa kỳ và ghi ngày hạch toán theo todayVN() (2026-12-01)', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-11-30T23:59:00.000Z')); // 06:59 VN ngày 2026-12-01
      const { service, savedTransactions, assertPeriodOpenForDate } = createPosHarness();

      await service.posCheckout(
        {
          customer_id: 10,
          items: [{ product_id: 1, quantity: 1, unit_price: 50000 }],
          payments: [{ method: 'CASH', amount: 50000 }],
        } as any,
        { id: 1, username: 'pos-test' },
      );

      expect(assertPeriodOpenForDate).toHaveBeenCalledWith('2026-12-01', expect.anything(), expect.anything());
      expect(savedTransactions[0].date).toBe('2026-12-01');
    });
  });

  function createAnalyticsHarness() {
    const capturedBetween: Array<{ alias: string; clause: string; params: any }> = [];

    const makeQb = (alias: string) => {
      const qb: any = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        innerJoin: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn((clause: string, params?: any) => {
          if (clause.includes('BETWEEN')) {
            capturedBetween.push({ alias, clause, params });
          }
          return qb;
        }),
        andWhere: jest.fn((clause: string, params?: any) => {
          if (clause.includes('BETWEEN')) {
            capturedBetween.push({ alias, clause, params });
          }
          return qb;
        }),
        groupBy: jest.fn().mockReturnThis(),
        addGroupBy: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        getCount: jest.fn().mockResolvedValue(0),
        getRawOne: jest.fn().mockResolvedValue({ total: 0 }),
        getRawMany: jest.fn().mockResolvedValue([]),
        getMany: jest.fn().mockResolvedValue([]),
      };
      return qb;
    };

    const customerRepo: any = {
      createQueryBuilder: jest.fn((alias: string) => makeQb(alias)),
      find: jest.fn().mockResolvedValue([]),
    };
    const orderRepo: any = {
      createQueryBuilder: jest.fn((alias: string) => makeQb(alias)),
      find: jest.fn().mockResolvedValue([]),
    };
    const itemRepo: any = {
      createQueryBuilder: jest.fn((alias: string) => makeQb(alias)),
    };
    const transRepo: any = {
      createQueryBuilder: jest.fn((alias: string) => makeQb(alias)),
    };
    const userRepo: any = {
      find: jest.fn().mockResolvedValue([]),
    };
    const targetRepo: any = {
      find: jest.fn().mockResolvedValue([]),
    };

    const service = new SalesService(
      orderRepo,
      itemRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      transRepo,
      {} as any,
      {} as any,
      userRepo,
      {} as any,
      targetRepo,
      customerRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    return { service, capturedBetween };
  }

  describe('getAnalyticsDashboard date range boundaries', () => {
    it('truyền startDate/endDate thuần (2026-12-01..2026-12-31) phân tích start ở 00:00 UTC và end.setHours(23,59,59,999) theo TZ tiến trình', async () => {
      const { service, capturedBetween } = createAnalyticsHarness();

      await service.getAnalyticsDashboard({
        startDate: '2026-12-01',
        endDate: '2026-12-31',
      });

      const expectedStart = new Date('2026-12-01');
      const expectedEnd = new Date('2026-12-31');
      expectedEnd.setHours(23, 59, 59, 999);

      // KPI actualRevenue query trên SalesOrder
      const actualRevenueFilter = capturedBetween.find(
        (c) => c.alias === 'o' && c.clause === 'o.order_date BETWEEN :start AND :end' && c.params?.start instanceof Date,
      );
      expect(actualRevenueFilter).toBeDefined();
      expect(actualRevenueFilter!.params.start.toISOString()).toBe('2026-12-01T00:00:00.000Z');
      expect(actualRevenueFilter!.params.end.getTime()).toBe(expectedEnd.getTime());

      // Trên TZ=UTC: end = 2026-12-31T23:59:59.999Z (lệch 7 giờ so với ngày VN 2026-11-30T17:00Z..2026-12-31T17:00Z)
      if (expectedEnd.getTimezoneOffset() === 0) {
        expect(actualRevenueFilter!.params.end.toISOString()).toBe('2026-12-31T23:59:59.999Z');
      }

      // sumOrderPaidRevenueInRange cắt chuỗi ISO sang YYYY-MM-DD
      const paidRevenueFilter = capturedBetween.find(
        (c) => c.alias === 't' && c.clause === 't.date BETWEEN :start AND :end' && typeof c.params?.start === 'string',
      );
      expect(paidRevenueFilter).toBeDefined();
      expect(paidRevenueFilter!.params).toEqual({
        start: expectedStart.toISOString().split('T')[0],
        end: expectedEnd.toISOString().split('T')[0],
      });
    });

    it.each([
      {
        label: '00:30 giờ VN ngày 01/12 (17:30 UTC ngày 30/11)',
        utcIso: '2026-11-30T17:30:00.000Z',
        expectedMonthInUtc: 10, // tháng 11 (0-indexed)
      },
      {
        label: '06:59 giờ VN ngày 01/12 (23:59 UTC ngày 30/11)',
        utcIso: '2026-11-30T23:59:00.000Z',
        expectedMonthInUtc: 10, // vẫn tháng 11 (0-indexed)
      },
      {
        label: '07:00 giờ VN ngày 01/12 (00:00 UTC ngày 01/12)',
        utcIso: '2026-12-01T00:00:00.000Z',
        expectedMonthInUtc: 11, // sang tháng 12 (0-indexed)
      },
    ])(
      'bỏ trống startDate/endDate lúc $label dựng mốc đầu tháng theo giờ tiến trình',
      async ({ utcIso, expectedMonthInUtc }) => {
        jest.useFakeTimers().setSystemTime(new Date(utcIso));
        const { service, capturedBetween } = createAnalyticsHarness();

        await service.getAnalyticsDashboard({});

        const now = new Date();
        const expectedDefaultStart = new Date(now.getFullYear(), now.getMonth(), 1);
        const expectedDefaultEnd = new Date();
        expectedDefaultEnd.setHours(23, 59, 59, 999);

        const leadFilter = capturedBetween.find(
          (c) => c.alias === 'c' && c.clause === 'c.created_at BETWEEN :start AND :end' && c.params?.start instanceof Date,
        );
        expect(leadFilter).toBeDefined();
        expect(leadFilter!.params.start.getTime()).toBe(expectedDefaultStart.getTime());
        expect(leadFilter!.params.end.getTime()).toBe(expectedDefaultEnd.getTime());

        if (expectedDefaultStart.getTimezoneOffset() === 0) {
          expect(leadFilter!.params.start.getUTCMonth()).toBe(expectedMonthInUtc);
        }
      },
    );

    it.skip('BUG: getAnalyticsDashboard phải quy đổi startDate/endDate theo khoảng nửa mở ngày VN (dateRangeVN) và lấy tháng mặc định theo todayVN', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-11-30T17:30:00.000Z')); // 00:30 VN ngày 2026-12-01
      const { service, capturedBetween } = createAnalyticsHarness();
      const range = dateRangeVN('2026-12-01', '2027-01-01');

      await service.getAnalyticsDashboard({
        startDate: '2026-12-01',
        endDate: '2026-12-31',
      });

      const orderFilter = capturedBetween.find(
        (c) => c.alias === 'o' && c.params?.start instanceof Date,
      );
      expect(orderFilter?.params.start.toISOString()).toBe(range.timestamps.start.toISOString());
      expect(orderFilter?.params.end.toISOString()).toBe(range.timestamps.nextStart.toISOString());
    });
  });
});
