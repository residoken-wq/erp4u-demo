jest.mock('sanitize-html', () => jest.fn((s: string) => s));

import { SalesService } from '../sales.service';
import { Customer } from '../../customers/customer.entity';
import { InventoryStock } from '../../inventory/inventory-stock.entity';
import { SalesOrder, SalesOrderStatus } from '../sales-order.entity';
import { SalesOrderItem } from '../sales-order-item.entity';
import { Transaction } from '../../finance/transaction.entity';
import { dateBoundsVN, todayVN } from '../../common/business-date';

describe('SalesService — POS Default Date & Analytics Date Range Current Behavior (TEST-COV13)', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('uses the Vietnam calendar day for opening-balance aging at the 30-day boundary', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-10-31T23:30:00Z'));
    const service = Object.create(SalesService.prototype);
    service.orderRepo = {
      createQueryBuilder: () => ({
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      }),
      manager: {
        getRepository: (name: string) => ({
          find: jest.fn().mockResolvedValue(name === 'CustomerOpeningBalance' ? [
            { id: 1, customer_id: 1, code: 'DKKH-1', amount: 100, as_of_date: '2026-10-01' },
          ] : []),
        }),
      },
    };
    const result = await service.calculateAccountsReceivableData();
    expect(result.details).toEqual([expect.objectContaining({ daysPast: 31, agingBucket: '31-60', isOpeningBalance: true })]);
    expect(result.summary['31-60']).toEqual({ count: 1, total: 100 });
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
    const promoteQb: any = { update: jest.fn().mockReturnThis(), set: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(), execute: jest.fn().mockResolvedValue({ affected: 1 }) };
    const mockCustomerRepo: any = {
      createQueryBuilder: jest.fn(() => promoteQb),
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

    return { service, savedTransactions, assertPeriodOpenForDate, transaction: mockDataSource.transaction, promoteQb };
  }

  it.each([{}, { client_request_id: '   ' }])('37-04A: rejects POS checkout before any writes (%j)', async fields => {
    const { service, transaction, savedTransactions } = createPosHarness();
    await expect(service.posCheckout({
      ...fields, customer_id: 10,
      items: [{ product_id: 1, quantity: 1, unit_price: 50000 }],
      payments: [{ method: 'CASH', amount: 50000 }],
    } as any, { id: 1 })).rejects.toMatchObject({
      status: 400, message: 'Thiếu mã yêu cầu chống lặp khi thanh toán POS (client_request_id)',
    });
    expect(transaction).not.toHaveBeenCalled();
    expect(savedTransactions).toHaveLength(0);
  });

  describe('posCheckout default accounting date at VN midnight/morning boundary', () => {
    it.each([
      { label: '00:30 giờ VN', utcIso: '2026-11-30T17:30:00.000Z', expectedTxDate: '2026-12-01', expectedVnDate: '2026-12-01' },
      { label: '06:59 giờ VN', utcIso: '2026-11-30T23:59:00.000Z', expectedTxDate: '2026-12-01', expectedVnDate: '2026-12-01' },
      { label: '07:00 giờ VN', utcIso: '2026-12-01T00:00:00.000Z', expectedTxDate: '2026-12-01', expectedVnDate: '2026-12-01' },
    ])(
      'POS lúc $label ghi ngày $expectedTxDate (so với ngày VN $expectedVnDate)',
      async ({ utcIso, expectedTxDate, expectedVnDate }) => {
        jest.useFakeTimers().setSystemTime(new Date(utcIso));
        const { service, savedTransactions, assertPeriodOpenForDate } = createPosHarness();

        await service.posCheckout(
          {
            client_request_id: 'REQ-DATE-1',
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
          client_request_id: 'REQ-DATE-2',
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

  describe('posCheckout chuyển khách tiềm năng thành khách hàng', () => {
    it('bán tại quầy có khách thì chuyển LEAD thành CUSTOMER trong transaction', async () => {
      const { service, promoteQb } = createPosHarness();
      await service.posCheckout({
        client_request_id: 'REQ-LEAD-1', customer_id: 10,
        items: [{ product_id: 1, quantity: 1, unit_price: 50000 }],
        payments: [{ method: 'CASH', amount: 50000 }],
      } as any, { id: 1, username: 'pos-test' });
      expect(promoteQb.execute).toHaveBeenCalledTimes(1);
      expect(promoteQb.where).toHaveBeenCalledWith('id = :id AND type = :lead', { id: 10, lead: 'LEAD' });
    });

    it('bán lẻ không có khách thì không ghi gì vào khách hàng', async () => {
      const { service, promoteQb } = createPosHarness();
      await service.posCheckout({
        client_request_id: 'REQ-LEAD-2',
        items: [{ product_id: 1, quantity: 1, unit_price: 50000 }],
        payments: [{ method: 'CASH', amount: 50000 }],
      } as any, { id: 1, username: 'pos-test' });
      expect(promoteQb.execute).not.toHaveBeenCalled();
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
        setParameters: jest.fn().mockReturnThis(),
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
      find: jest.fn().mockResolvedValue([]),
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

    jest.spyOn(service as any, 'getNetSalesRevenueByMonth').mockResolvedValue(new Map());
    return { service, capturedBetween, orderRepo, transRepo };
  }

  describe('getAnalyticsDashboard date range boundaries', () => {
    const originalTz = process.env.TZ;

    afterEach(() => {
      if (originalTz === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = originalTz;
      }
    });

    it.each(['UTC', 'Asia/Ho_Chi_Minh'])(
      'truyền startDate/endDate thuần (2026-12-01..2026-12-31) dựng biên giờ VN và lọc đúng t.date trên TZ=%s',
      async (tz) => {
        process.env.TZ = tz;
        const { service, capturedBetween, orderRepo, transRepo } = createAnalyticsHarness();
        orderRepo.find.mockResolvedValue([{ order_code: 'SO-DEMO-01', status: SalesOrderStatus.SO_PENDING }]);
        const bounds = dateBoundsVN('2026-12-01', '2026-12-31');

        await service.getAnalyticsDashboard({
          startDate: '2026-12-01',
          endDate: '2026-12-31',
        });

        const actualRevenueFilter = capturedBetween.find(
          (c) => c.alias === 'o' && c.clause === 'o.order_date BETWEEN :start AND :end' && c.params?.start instanceof Date,
        );
        expect(actualRevenueFilter).toBeDefined();
        expect(actualRevenueFilter!.params.start.toISOString()).toBe(bounds.start.toISOString());
        expect(actualRevenueFilter!.params.end.toISOString()).toBe(bounds.end.toISOString());

        const [paymentQuery] = transRepo.find.mock.calls[0];
        expect(paymentQuery.where).toHaveLength(4);
        for (const condition of paymentQuery.where) {
          expect(condition.date.value).toEqual(['2026-12-01', '2026-12-31']);
        }
      },
    );

    it.each([
      {
        label: '00:30 giờ VN ngày 01/12 (17:30 UTC ngày 30/11)',
        utcIso: '2026-11-30T17:30:00.000Z',
        expectedStartIso: '2026-11-30T17:00:00.000Z',
        expectedEndIso: '2026-12-01T16:59:59.999Z',
      },
      {
        label: '23:30 giờ VN ngày 31/12 (16:30 UTC ngày 31/12)',
        utcIso: '2026-12-31T16:30:00.000Z',
        expectedStartIso: '2026-11-30T17:00:00.000Z',
        expectedEndIso: '2026-12-31T16:59:59.999Z',
      },
    ])(
      'bỏ trống startDate/endDate lúc $label dựng mốc đầu tháng và cuối ngày theo giờ VN',
      async ({ utcIso, expectedStartIso, expectedEndIso }) => {
        jest.useFakeTimers().setSystemTime(new Date(utcIso));
        const { service, capturedBetween } = createAnalyticsHarness();

        await service.getAnalyticsDashboard({});

        const orderFilter = capturedBetween.find(
          (c) => c.alias === 'o' && c.clause === 'o.order_date BETWEEN :start AND :end' && c.params?.start instanceof Date,
        );
        expect(orderFilter).toBeDefined();
        expect(orderFilter!.params.start.toISOString()).toBe(expectedStartIso);
        expect(orderFilter!.params.end.toISOString()).toBe(expectedEndIso);
      },
    );
  });

  describe('36-05: paid revenue after two completed refund vouchers', () => {
    async function paidAfterRefunds(reference_type: 'SALES_REFUND' | 'SALES_RETURN_REFUND') {
      const { service, orderRepo, transRepo } = createAnalyticsHarness();
      const code = 'SO-DEMO-03';
      orderRepo.find.mockResolvedValue([{ id: 3, order_code: code, status: SalesOrderStatus.COMPLETED, total_amount: 100 }]);
      transRepo.find.mockResolvedValue([
        { id: 1, type: 'INCOME', date: '2026-12-01', status: 'COMPLETED', reference_code: code, amount: 100 },
        ...[20, 15].map((amount, i) => ({
          id: i + 2, type: 'EXPENSE', reference_type, reference_code: code, date: '2026-12-01', status: 'COMPLETED',
          amount, allocations: [{ refCode: code, amount, originalTransactionId: 1 }],
        })),
      ]);
      const { start, end } = dateBoundsVN('2026-12-01', '2026-12-31');
      return service['sumOrderPaidRevenueInRange'](start, end);
    }

    it('deducts both direct refunds exactly once', async () => {
      await expect(paidAfterRefunds('SALES_REFUND')).resolves.toBe(65);
    });

    it('deducts both refunds issued for returned goods', async () => {
      await expect(paidAfterRefunds('SALES_RETURN_REFUND')).resolves.toBe(65);
    });
  });

  it('subtracts completed refunds and respects allocations in both paid-revenue scopes', async () => {
    const { service, orderRepo, transRepo } = createAnalyticsHarness();
    orderRepo.find.mockResolvedValue([
      { order_code: 'SO-DEMO-01', status: SalesOrderStatus.SO_PENDING },
      { order_code: 'SO-DEMO-02', status: SalesOrderStatus.SO_PENDING },
    ]);
    transRepo.find.mockResolvedValue([
      {
        type: 'INCOME', date: '2026-12-01', status: 'COMPLETED', amount: 170,
        allocations: [{ refCode: 'SO-DEMO-01', amount: 100 }, { refCode: 'SO-DEMO-02', amount: 70 }],
      },
      { type: 'EXPENSE', reference_type: 'SALES_REFUND', date: '2026-12-01', status: 'COMPLETED', reference_code: 'SO-DEMO-01', amount: 30 },
    ]);
    const { start, end } = dateBoundsVN('2026-12-01', '2026-12-31');

    await expect(service['sumOrderPaidRevenueInRange'](start, end)).resolves.toBe(140);
    await expect(service['sumOrderPaidRevenueInRange'](start, end, 11)).resolves.toBe(140);
    expect(orderRepo.find).toHaveBeenLastCalledWith(expect.objectContaining({ where: { assigned_to_id: 11 } }));
  });
});
