import { Reflector } from '@nestjs/core';
import { CashFlowController } from '../cash-flow.controller';
import { CashFlowService } from '../cash-flow.service';
import { PERMISSION_KEY, RBAC_KEY } from '../../auth/permissions.decorator';
import { PermissionsGuard } from '../../auth/permissions.guard';
import { REQUIRES_PACKAGE_KEY } from '../../common/packages/requires-package.decorator';
import { COST_VISIBLE_METADATA } from '../../auth/cost-visibility';
import { SalesOwnerScopeService } from '../../system/sales-owner-scope.service';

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

  it('forecasts draft children and partly delivered orders net of payments, returns and offsets', async () => {
    const service = createService({ summaryRaw: { expectedExpense: 10 } });
    const { transRepo, purchaseReturns } = service as any;
    const qb = transRepo.createQueryBuilder();
    qb.getMany = async () => [
      { id: 1, po_code: 'A', status: 'DRAFT', total_amount: 100, paid_amount: 20 },
      { id: 2, po_code: 'B', status: 'PARTIAL_DELIVERED', total_amount: 200, paid_amount: 50 },
      { id: 3, po_code: 'C', status: 'PARTIAL_DELIVERED', total_amount: 50, paid_amount: 60 },
    ];
    transRepo.manager = { createQueryBuilder: () => qb };
    purchaseReturns.getPurchaseReversalBalance = jest.fn().mockResolvedValue({
      returned_payable_amount: 15, debt_allocated_payable_amount: 5,
    });
    expect((await service.getCashFlowSummary()).forecast7Days).toBe(-220);
    expect(qb.where.mock.calls[0][0]).toContain('po.type <>');
    expect(qb.andWhere.mock.calls.flat().join(' ')).toContain('pool.status');
    expect(qb.andWhere.mock.calls.flat().join(' ')).toContain('COALESCE(po.expected_delivery_date, pool.expected_delivery_date)');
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
      expect(alerts.find((a) => a.type === 'OVERDUE_RECEIVABLE')?.link).toBe('/finance?tab=CASHFLOW');
      expect(alerts.find((a) => a.type === 'UPCOMING_PAYABLE')?.link).toBe('/finance?tab=CASHFLOW');
    });
  });

  describe('buildAlerts & getAlertsWithSources (CASHFLOW-ONCE)', () => {
    it('buildAlerts is pure and produces identical alerts to getAlerts for the same inputs', async () => {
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
            order_code: 'SO-PURE-01',
            customer_id: 1,
            customer: { name: 'Khách hàng Demo 01' },
            total_amount: 4000000,
            paid_amount: 1000000,
            delivery_date: yesterday,
          },
        ],
        purchaseOrders: [
          {
            po_code: 'PO-PURE-01',
            supplier_id: 2,
            supplier_name: 'NCC Demo 02',
            total_amount: 12000000,
            paid_amount: 0,
            remaining: 12000000,
            created_at: new Date(),
          },
        ],
      });

      const [summary, receivables, payables, alerts] = await Promise.all([
        service.getCashFlowSummary(),
        service.getReceivables(),
        service.getPayables(),
        service.getAlerts(),
      ]);

      expect(service.buildAlerts(summary, receivables, payables, 20000000)).toEqual(alerts);
    });

    it('getAlertsWithSources matches separate endpoints on the same mock and computes each source once', async () => {
      const yesterday = new Date(Date.now() - 86400000);
      const makeOpts = () => ({
        threshold: '20000000',
        summaryRaw: {
          totalIncome: 5000000,
          totalExpense: 1000000,
          todayIncome: 200000,
          todayExpense: 100000,
          expectedIncome: 1000000,
          expectedExpense: 10000000,
        },
        salesOrders: [
          {
            order_code: 'SO-ONCE-01',
            customer_id: 1,
            customer: { name: 'Khách hàng Demo 01' },
            total_amount: 4000000,
            paid_amount: 1000000,
            delivery_date: yesterday,
          },
        ],
        purchaseOrders: [
          {
            po_code: 'PO-ONCE-01',
            supplier_id: 2,
            supplier_name: 'NCC Demo 02',
            total_amount: 12000000,
            paid_amount: 0,
            remaining: 12000000,
            created_at: new Date('2026-12-27T00:00:00Z'),
          },
        ],
      });

      const separateService = createService(makeOpts());
      const expected = {
        alerts: await separateService.getAlerts(),
        summary: await separateService.getCashFlowSummary(),
        receivables: await separateService.getReceivables(),
        payables: await separateService.getPayables(),
      };

      const combinedService = createService(makeOpts());
      const spyReceivables = jest.spyOn(combinedService, 'getReceivables');
      const spyPayables = jest.spyOn(combinedService, 'getPayables');
      const spySummary = jest.spyOn(combinedService, 'getCashFlowSummary');
      const spyBuildAlerts = jest.spyOn(combinedService, 'buildAlerts');

      const combined = await combinedService.getAlertsWithSources();

      expect(combined).toEqual(expected);
      expect(spyReceivables).toHaveBeenCalledTimes(1);
      expect(spyPayables).toHaveBeenCalledTimes(1);
      expect(spySummary).toHaveBeenCalledTimes(1);
      expect(spyBuildAlerts).toHaveBeenCalledTimes(1);

      const { transRepo, salesRepo, purchaseReturns, systemService } = combinedService as any;
      expect(salesRepo.find).toHaveBeenCalledTimes(1);
      expect(transRepo.createQueryBuilder).toHaveBeenCalledTimes(2); // total + today only
      expect(systemService.getValue).toHaveBeenCalledTimes(1);
      expect(purchaseReturns.getSupplierPurchaseBalances).toHaveBeenCalledTimes(2); // 1x no-arg payables + 1x 7d forecast
    });

    it('getAlertsWithTotals equals getAlertsWithSources except orders, and selects only needed sales columns', async () => {
      const yesterday = new Date(Date.now() - 86400000);
      const makeOpts = () => ({
        threshold: '20000000',
        summaryRaw: {
          totalIncome: 5000000, totalExpense: 1000000, todayIncome: 200000,
          todayExpense: 100000, expectedIncome: 1000000, expectedExpense: 10000000,
        },
        salesOrders: [
          {
            order_code: 'SO-TOT-01', customer_id: 1, customer: { name: 'Khách hàng Demo 01' },
            total_amount: 4000000, paid_amount: 1000000, delivery_date: yesterday,
          },
        ],
        purchaseOrders: [
          {
            po_code: 'PO-TOT-01', supplier_id: 2, supplier_name: 'NCC Demo 02',
            total_amount: 12000000, paid_amount: 0, remaining: 12000000,
            created_at: new Date(),
          },
        ],
      });

      const sourcesService = createService(makeOpts());
      const totalsService = createService(makeOpts());
      const full = await sourcesService.getAlertsWithSources();
      const totals = await totalsService.getAlertsWithTotals();

      expect(full.receivables[0].orders.length).toBeGreaterThan(0);
      expect(full.payables[0].orders.length).toBeGreaterThan(0);
      expect(totals.summary).toEqual(full.summary);
      expect(totals.alerts).toEqual(full.alerts);
      expect(totals.alerts.length).toBeGreaterThan(0);
      expect(totals.receivables).toEqual(full.receivables.map(row => ({ ...row, orders: [] })));
      expect(totals.payables).toEqual(full.payables.map(row => ({ ...row, orders: [] })));

      const findArg = (totalsService as any).salesRepo.find.mock.calls[0][0];
      expect(findArg.select).toEqual(expect.objectContaining({
        id: true, order_code: true, total_amount: true, paid_amount: true,
        payment_status: true, delivery_date: true, customer_id: true, customer_name: true,
        customer: { id: true, name: true },
      }));
    });

    it('preserves sales owner scope in getAlertsWithSources and computes scoped sources once', async () => {
      const actor = { id: 7, groupId: 2 };
      const yesterday = new Date(Date.now() - 86400000);
      const makeScopedService = () => {
        const transRepo: any = { createQueryBuilder: jest.fn() };
        const salesRepo: any = {
          find: jest.fn().mockResolvedValue([
            {
              order_code: 'SO-SCOPE-01',
              customer_id: 1,
              customer: { name: 'Khách hàng Demo 01' },
              total_amount: 3000000,
              paid_amount: 0,
              delivery_date: yesterday,
            },
          ]),
        };
        const poRepo: any = {
          getSupplierPurchaseBalances: jest.fn().mockResolvedValue([
            {
              po_code: 'PO-SCOPE-01',
              supplier_id: 2,
              supplier_name: 'NCC Demo 02',
              total_amount: 15000000,
              paid_amount: 0,
              remaining: 15000000,
              created_at: new Date('2026-12-27T00:00:00Z'),
            },
          ]),
        };
        const systemService: any = { getValue: jest.fn().mockResolvedValue('20000000') };
        const ownerScope = new SalesOwnerScopeService(
          { getValue: async () => 'true' } as any,
          { hasAny: async () => false } as any,
        );
        return new CashFlowService(transRepo, salesRepo, poRepo, systemService, undefined, undefined, ownerScope);
      };

      const separate = makeScopedService();
      const expected = {
        alerts: await separate.getAlerts(actor),
        summary: await separate.getCashFlowSummary(actor),
        receivables: await separate.getReceivables(actor),
        payables: await separate.getPayables(),
      };

      const combined = makeScopedService();
      const result = await combined.getAlertsWithSources(actor);

      expect(result).toEqual(expected);
      expect(result.summary.currentBalance).toBeNull();
      const { transRepo, salesRepo, purchaseReturns } = combined as any;
      expect(salesRepo.find).toHaveBeenCalledTimes(1);
      expect(purchaseReturns.getSupplierPurchaseBalances).toHaveBeenCalledTimes(1);
      expect(transRepo.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('controller getAlerts dispatches ?include=sources and preserves identical route permissions', async () => {
      const alertsResult = [{ id: 'low-balance' }];
      const sourcesResult = { alerts: alertsResult, summary: {}, receivables: [], payables: [] };
      const mockService: any = {
        getAlerts: jest.fn().mockResolvedValue(alertsResult),
        getAlertsWithSources: jest.fn().mockResolvedValue(sourcesResult),
      };
      const controller = new CashFlowController(mockService);
      const req = { user: { id: 7, groupId: 2 } };

      await expect(controller.getAlerts(undefined, req)).resolves.toEqual(alertsResult);
      await expect(controller.getAlerts('sources', req)).resolves.toEqual(sourcesResult);
      expect(mockService.getAlerts).toHaveBeenCalledWith(req.user);
      expect(mockService.getAlertsWithSources).toHaveBeenCalledWith(req.user);

      const reflector = new Reflector();
      const routes = ['getSummary', 'getChart', 'getReceivables', 'getPayables', 'getAlerts'] as const;
      for (const route of routes) {
        const handler = CashFlowController.prototype[route];
        expect(reflector.get(RBAC_KEY, handler)).toEqual({ tier: 'PERM', any: [{ module: 'FINANCE', action: 'view' }] });
        expect(reflector.get(PERMISSION_KEY, handler)).toEqual({ moduleCode: 'FINANCE', action: 'can_view' });
      }
      expect(reflector.get(REQUIRES_PACKAGE_KEY, CashFlowController)).toBe('FINANCE');
      expect(reflector.get(COST_VISIBLE_METADATA, CashFlowController)).toEqual({ modules: ['FINANCE'] });

      const guard = new PermissionsGuard(
        reflector,
        { findOne: jest.fn().mockResolvedValue({ module_code: 'FINANCE', can_view: false }) } as any,
        {} as any,
      );
      const ctx: any = {
        getClass: () => CashFlowController,
        getHandler: () => CashFlowController.prototype.getAlerts,
        switchToHttp: () => ({ getRequest: () => ({ user: { id: 7, groupId: 2 }, query: { include: 'sources' } }) }),
      };
      await expect(guard.canActivate(ctx)).rejects.toMatchObject({ status: 403 });
    });
  });
});
