import { CashFlowService } from '../cash-flow.service';

describe('CashFlowService (Receivables, Payables, Alerts)', () => {
  function createService(opts?: {
    salesOrders?: any[];
    purchaseOrders?: any[];
    threshold?: string | Error | null;
    summaryRaw?: {
      totalIncome?: number;
      totalExpense?: number;
      todayIncome?: number;
      todayExpense?: number;
      expectedIncome?: number;
      expectedExpense?: number;
      receivablesTotal?: number;
      payablesTotal?: number;
    };
  }) {
    const raw = opts?.summaryRaw ?? {};
    const makeQb = () => ({
      leftJoin: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue(opts?.purchaseOrders ?? []),
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue({
        totalIncome: raw.totalIncome ?? 0,
        totalExpense: raw.totalExpense ?? 0,
        todayIncome: raw.todayIncome ?? 0,
        todayExpense: raw.todayExpense ?? 0,
        expectedIncome: raw.expectedIncome ?? 0,
        expectedExpense: raw.expectedExpense ?? 0,
        receivablesTotal: raw.receivablesTotal ?? 0,
        payablesTotal: raw.payablesTotal ?? 0,
      }),
    });

    const transRepo: any = { createQueryBuilder: jest.fn(() => makeQb()) };
    const salesRepo: any = {
      createQueryBuilder: jest.fn(() => makeQb()),
      find: jest.fn().mockResolvedValue(opts?.salesOrders ?? []),
    };
    const poRepo: any = {
      getSupplierPurchaseBalances: jest.fn(async (forecast?: object) => forecast
        ? [{ remaining: raw.expectedExpense ?? 0 }]
        : opts?.purchaseOrders ?? []),
    };
    const systemService: any = {
      getValue: jest.fn(async () => {
        if (opts?.threshold instanceof Error) throw opts.threshold;
        return opts?.threshold ?? null;
      }),
    };

    return new CashFlowService(transRepo, salesRepo, poRepo, systemService);
  }

  describe('getReceivables', () => {
    it('returns empty list when there are no unpaid sales orders', async () => {
      const service = createService({ salesOrders: [] });
      expect(await service.getReceivables()).toEqual([]);
    });

    it('groups by customer, counts overdue orders, falls back to Khách lẻ, and sorts by remaining desc', async () => {
      const yesterday = new Date(Date.now() - 2 * 86400000);
      const nextWeek = new Date(Date.now() + 7 * 86400000);

      const service = createService({
        salesOrders: [
          {
            order_code: 'SO-01',
            customer_id: 1,
            customer: { name: 'Khách hàng Test 01' },
            total_amount: '1000000',
            paid_amount: '400000',
            delivery_date: yesterday,
          },
          {
            order_code: 'SO-02',
            customer_id: 1,
            customer: { name: 'Khách hàng Test 01' },
            total_amount: 500000,
            paid_amount: 0,
            delivery_date: nextWeek,
          },
          {
            order_code: 'SO-03',
            customer_id: null,
            customer: null,
            customer_name: null,
            total_amount: 2000000,
            paid_amount: 0,
            delivery_date: null,
          },
        ],
      });

      const res = await service.getReceivables();
      expect(res).toHaveLength(2);
      expect(res[0]).toMatchObject({
        customer_id: 0,
        customer_name: 'Khách lẻ',
        total_amount: 2000000,
        paid_amount: 0,
        remaining: 2000000,
        overdue_count: 0,
      });
      expect(res[1]).toMatchObject({
        customer_id: 1,
        customer_name: 'Khách hàng Test 01',
        total_amount: 1500000,
        paid_amount: 400000,
        remaining: 1100000,
        overdue_count: 1,
      });
      expect(res[1].orders).toHaveLength(2);
    });
  });

  describe('getPayables', () => {
    it('groups by supplier, counts recent POs, and sorts by remaining desc', async () => {
      const recentDate = new Date(Date.now() - 2 * 86400000);
      const oldDate = new Date(Date.now() - 20 * 86400000);

      const service = createService({
        purchaseOrders: [
          {
            po_code: 'PO-01',
            supplier_id: 2,
            supplier_name: 'NCC Test 02',
            total_amount: 15000000,
            paid_amount: 2000000,
            remaining: 12780000,
            created_at: recentDate,
          },
          {
            po_code: 'PO-02',
            supplier_id: null,
            supplier_name: null,
            total_amount: 3000000,
            paid_amount: 0,
            remaining: 3000000,
            created_at: oldDate,
          },
        ],
      });

      const res = await service.getPayables();
      expect(res).toHaveLength(2);
      expect(res[0]).toMatchObject({
        supplier_id: 2,
        supplier_name: 'NCC Test 02',
        remaining: 12780000,
        upcoming_count: 1,
      });
      expect(res[1]).toMatchObject({
        supplier_id: 0,
        supplier_name: 'NCC không xác định',
        remaining: 3000000,
        upcoming_count: 0,
      });
    });
  });

  it('uses the Vietnam business day for cash flow and delivery cutoffs at 23:30 UTC', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-30T23:30:00Z'));
    try {
      const service = createService({
        salesOrders: [
          { order_code: 'SO-TEST-PREV', customer_id: 1, total_amount: 100, delivery_date: '2026-11-30' },
          { order_code: 'SO-TEST-TODAY', customer_id: 1, total_amount: 500, delivery_date: '2026-12-01' },
          { order_code: 'SO-TEST-NEXT', customer_id: 1, total_amount: 300, delivery_date: '2026-12-08' },
        ],
      });
      const { transRepo, purchaseReturns } = service as any;
      transRepo.find = jest.fn().mockResolvedValue([]);

      expect(await service.getCashFlowSummary()).toMatchObject({ forecast7Days: 800, receivablesTotal: 900 });
      expect(transRepo.createQueryBuilder.mock.results[1].value.where).toHaveBeenCalledWith(
        't.date = :today', { today: '2026-12-01' },
      );
      expect(purchaseReturns.getSupplierPurchaseBalances).toHaveBeenCalledWith({
        start: '2026-12-01', end: '2026-12-08',
      });
      expect((await service.getReceivables())[0].overdue_count).toBe(1);
      expect((await service.getCashFlowChart(1)).map(point => point.date)).toEqual(['2026-11-30', '2026-12-01']);
    } finally {
      jest.useRealTimers();
    }
  });

  describe('getAlerts', () => {
    it('returns no alerts when balance >= threshold, forecast >= 0, and no overdue/urgent debts', async () => {
      const service = createService({
        threshold: '10000000',
        summaryRaw: {
          totalIncome: 50000000,
          totalExpense: 10000000,
          expectedIncome: 5000000,
          expectedExpense: 0,
        },
        salesOrders: [],
        purchaseOrders: [],
      });

      expect(await service.getAlerts()).toEqual([]);
    });

    it('emits LOW_BALANCE warning (between threshold/2 and threshold) and uses 50M fallback when setting throws', async () => {
      const service = createService({
        threshold: new Error('DB unavailable'),
        summaryRaw: {
          totalIncome: 30000000,
          totalExpense: 0,
          expectedIncome: 0,
          expectedExpense: 0,
        },
      });

      const alerts = await service.getAlerts();
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        id: 'low-balance',
        type: 'LOW_BALANCE',
        severity: 'warning',
      });
    });

    it('emits LOW_BALANCE error, NEGATIVE_FORECAST, OVERDUE_RECEIVABLE, and UPCOMING_PAYABLE when all thresholds breach', async () => {
      const yesterday = new Date(Date.now() - 86400000);
      const service = createService({
        threshold: '20000000',
        summaryRaw: {
          totalIncome: 5000000,
          totalExpense: 0,
          expectedIncome: 1000000,
          expectedExpense: 10000000,
        },
        salesOrders: [
          {
            order_code: 'SO-LATE',
            customer_id: 1,
            customer: { name: 'Khách hàng Test 01' },
            total_amount: 4000000,
            paid_amount: 1000000,
            delivery_date: yesterday,
          },
        ],
        purchaseOrders: [
          {
            po_code: 'PO-DUE',
            supplier_id: 2,
            supplier_name: 'NCC Test 02',
            total_amount: 12000000,
            paid_amount: 0,
            remaining: 12000000,
            created_at: new Date(),
          },
        ],
      });

      const alerts = await service.getAlerts();
      expect(alerts.map((a) => a.type)).toEqual([
        'LOW_BALANCE',
        'NEGATIVE_FORECAST',
        'OVERDUE_RECEIVABLE',
        'UPCOMING_PAYABLE',
      ]);
      expect(alerts.find((a) => a.type === 'LOW_BALANCE')?.severity).toBe('error');
      expect(alerts.find((a) => a.type === 'OVERDUE_RECEIVABLE')?.description).toContain('3,000,000');
    });
  });
});
