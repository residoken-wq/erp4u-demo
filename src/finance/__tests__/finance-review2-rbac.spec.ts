import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { firstValueFrom, of } from 'rxjs';
import { CostVisibilityInterceptor } from '../../auth/cost-visibility';
import { PermissionsGuard } from '../../auth/permissions.guard';
import { RbacGuard } from '../../auth/rbac.guard';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { CashFlowController } from '../cash-flow.controller';
import { FinanceController } from '../finance.controller';
import { CustomersController } from '../../customers/customers.controller';
import { SalesController } from '../../sales/sales.controller';
import { PurchasingController } from '../../purchasing/purchasing.controller';
import { ShippingController } from '../../shipping/shipping.controller';

describe('FIN-REVIEW2 RBAC & Financial Exposure Guards (Issues #1 & #2)', () => {
  const groupId = 12;

  function buildGuards(
    permissions: Array<{
      module_code: string;
      can_view?: boolean;
      can_create?: boolean;
      can_update?: boolean;
      can_delete?: boolean;
      view_cost_price?: boolean;
    }>,
    mode: 'SHADOW' | 'ENFORCE' = 'SHADOW',
  ) {
    const reflector = new Reflector();
    const user = { id: 100, username: 'demo_user', groupId };
    const normalized = permissions.map((p) => ({
      group_id: groupId,
      can_view: false,
      can_create: false,
      can_update: false,
      can_delete: false,
      ...p,
    }));
    const permRepo = {
      find: jest.fn().mockResolvedValue(normalized),
      findOne: jest.fn(async ({ where }: any) =>
        normalized.find(
          (p) => p.group_id === where.group_id && p.module_code === where.module_code,
        ) ?? null,
      ),
    } as any;
    const permCache = new PermissionCacheService(permRepo);
    const permissionsGuard = new PermissionsGuard(reflector, permRepo, {} as any);
    const rbacGuard = new RbacGuard(
      reflector,
      { verify: () => ({ sub: user.id }) } as any,
      { get: async () => mode } as any,
      { record: async () => undefined } as any,
      permCache,
      { validate: async () => user } as any,
    );
    return { permissionsGuard, rbacGuard, permCache };
  }

  function makeContext(controller: any, handlerName: string, method = 'GET') {
    const request: any = {
      user: { id: 100, username: 'demo_user', groupId },
      headers: { authorization: 'Bearer test-token' },
      method,
      originalUrl: '/api/test',
      baseUrl: '',
      route: { path: '/test' },
      ip: '127.0.0.1',
    };
    return {
      getClass: () => controller,
      getHandler: () => controller.prototype[handlerName],
      switchToHttp: () => ({ getRequest: () => request }),
    } as ExecutionContext;
  }

  it.each([false, true])('filters nested order costs according to view_cost_price=%s', async (canViewCost) => {
    const { permCache } = buildGuards([
      { module_code: 'FINANCE', can_view: true, view_cost_price: canViewCost },
    ]);
    const report = [{
      real_income: 100,
      real_expense: 60,
      profit: 40,
      expense_transactions: [{ amount: 60 }],
      income_transactions: [{ amount: 100, detail: { cost_price: 60, reversed_cogs: 10 } }],
    }];
    const expected = canViewCost ? structuredClone(report) : [{
      real_income: 100,
      income_transactions: [{ amount: 100, detail: {} }],
    }];
    const interceptor = new CostVisibilityInterceptor(new Reflector(), permCache);
    const result = await interceptor.intercept(makeContext(FinanceController, 'getSOProfit'), {
      handle: () => of(report),
    });
    expect(await firstValueFrom(result)).toEqual(expected);
  });

  it.each(['getTransactions', 'getHistory'])('redacts stocktake values for a FINANCE:view user on %s', async (handler) => {
    const { permissionsGuard, permCache } = buildGuards([{ module_code: 'FINANCE', can_view: true }]);
    const context = makeContext(FinanceController, handler);
    await expect(permissionsGuard.canActivate(context)).resolves.toBe(true);
    const ordinary = { reference_type: 'PURCHASE', amount: 80, allocations: [{ unit_cost: 40, value: 80 }] };
    const rows = [
      { reference_type: ' stocktake_shortage ', amount: 60, allocations: [{ variance: -2, unit_cost: 30, value: 60 }] },
      { reference_type: 'STOCKTAKE_SURPLUS', amount: 30, allocations: [{ variance: 1, unit_cost: 30, value: 30 }] },
      structuredClone(ordinary),
    ];
    const interceptor = new CostVisibilityInterceptor(new Reflector(), permCache);
    const response = await interceptor.intercept(context, { handle: () => of(rows) });
    await expect(firstValueFrom(response)).resolves.toEqual([
      { reference_type: ' stocktake_shortage ', allocations: [{ variance: -2 }] },
      { reference_type: 'STOCKTAKE_SURPLUS', allocations: [{ variance: 1 }] },
      ordinary,
    ]);
  });

  describe('Issue #1: CashFlowController & FinanceController enforce PermissionsGuard even in SHADOW mode', () => {
    it.each(['getSummary', 'getChart', 'getReceivables', 'getPayables', 'getAlerts'])(
      'CashFlowController.%s rejects non-FINANCE user (e.g. INVENTORY only) under PermissionsGuard in SHADOW mode',
      async (handler) => {
        const { permissionsGuard, rbacGuard } = buildGuards(
          [{ module_code: 'INVENTORY', can_view: true, can_create: true }],
          'SHADOW',
        );
        const ctx = makeContext(CashFlowController, handler, 'GET');
        await expect(rbacGuard.canActivate(ctx)).resolves.toBe(true);
        await expect(permissionsGuard.canActivate(ctx)).rejects.toMatchObject({ status: 403 });
      },
    );

    it.each(['getSummary', 'getChart', 'getReceivables', 'getPayables', 'getAlerts'])(
      'CashFlowController.%s allows user with FINANCE:view',
      async (handler) => {
        const { permissionsGuard, rbacGuard } = buildGuards(
          [{ module_code: 'FINANCE', can_view: true }],
          'ENFORCE',
        );
        const ctx = makeContext(CashFlowController, handler, 'GET');
        await expect(rbacGuard.canActivate(ctx)).resolves.toBe(true);
        await expect(permissionsGuard.canActivate(ctx)).resolves.toBe(true);
      },
    );

    it.each([
      ['getReport', 'GET', 'can_view'],
      ['getHistory', 'GET', 'can_view'],
      ['createPayment', 'POST', 'can_create'],
      ['createPOPayment', 'POST', 'can_create'],
      ['createBulkPOPayment', 'POST', 'can_create'],
      ['fixMapping', 'POST', 'can_update'],
    ] as const)(
      'FinanceController.%s blocks user lacking FINANCE:%s in SHADOW mode and allows with permission',
      async (handler, method, actionCol) => {
        const denied = buildGuards(
          [{ module_code: 'INVENTORY', can_view: true, can_create: true }],
          'SHADOW',
        );
        const ctx = makeContext(FinanceController, handler, method);
        await expect(denied.permissionsGuard.canActivate(ctx)).rejects.toMatchObject({ status: 403 });

        const allowed = buildGuards(
          [{ module_code: 'FINANCE', [actionCol]: true }],
          'ENFORCE',
        );
        await expect(allowed.rbacGuard.canActivate(ctx)).resolves.toBe(true);
        await expect(allowed.permissionsGuard.canActivate(ctx)).resolves.toBe(true);
      },
    );
  });

  describe('Issue #2: Credit endpoints, transaction details, and shipping expense creation require FINANCE permission', () => {
    it('blocks SALES:create user without FINANCE from GET/POST /customers/:id/credits', async () => {
      const { permissionsGuard, rbacGuard } = buildGuards(
        [{ module_code: 'SALES', can_view: true, can_create: true }],
        'ENFORCE',
      );
      await expect(
        permissionsGuard.canActivate(makeContext(CustomersController, 'getCredits', 'GET')),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        rbacGuard.canActivate(makeContext(CustomersController, 'getCredits', 'GET')),
      ).rejects.toMatchObject({ status: 403 });

      await expect(
        permissionsGuard.canActivate(makeContext(CustomersController, 'addCredit', 'POST')),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        rbacGuard.canActivate(makeContext(CustomersController, 'addCredit', 'POST')),
      ).rejects.toMatchObject({ status: 403 });

      const financeGuards = buildGuards(
        [{ module_code: 'FINANCE', can_view: true, can_create: true }],
        'ENFORCE',
      );
      await expect(
        financeGuards.permissionsGuard.canActivate(makeContext(CustomersController, 'getCredits', 'GET')),
      ).resolves.toBe(true);
      await expect(
        financeGuards.permissionsGuard.canActivate(makeContext(CustomersController, 'addCredit', 'POST')),
      ).resolves.toBe(true);
    });

    it('strips credit_balance from CustomersController responses when user lacks FINANCE:view', async () => {
      const serviceMock = {
        findAll: jest.fn().mockResolvedValue([
          { id: 10, code: 'KH-010', name: 'Khách hàng Demo 01', credit_balance: 500000 },
        ]),
        findOne: jest.fn().mockResolvedValue({
          id: 10,
          code: 'KH-010',
          name: 'Khách hàng Demo 01',
          credit_balance: 500000,
        }),
        getPortrait360Data: jest.fn().mockResolvedValue({
          customer: { id: 10, code: 'KH-010', credit_balance: 500000 },
          summary: { total_revenue: 1000000 },
        }),
      };

      const salesOnly = buildGuards([{ module_code: 'SALES', can_view: true }]);
      const salesCtrl = new CustomersController(serviceMock as any, salesOnly.permCache);
      const req = { user: { groupId } };

      const listSales = await salesCtrl.findAll(undefined, undefined, undefined, req);
      expect((listSales[0] as any).credit_balance).toBeUndefined();
      const oneSales = await salesCtrl.findOne(10, req);
      expect((oneSales as any).credit_balance).toBeUndefined();
      const p360Sales = await salesCtrl.getPortrait360(10, req);
      expect((p360Sales.customer as any).credit_balance).toBeUndefined();

      const withFinance = buildGuards([
        { module_code: 'SALES', can_view: true },
        { module_code: 'FINANCE', can_view: true },
      ]);
      const finCtrl = new CustomersController(serviceMock as any, withFinance.permCache);
      const oneFin = await finCtrl.findOne(10, req);
      expect((oneFin as any).credit_balance).toBe(500000);
    });

    it('blocks SALES:view from detailed payment history and allows payment-summary without cash_account', async () => {
      const salesOnly = buildGuards([{ module_code: 'SALES', can_view: true }], 'ENFORCE');
      for (const handler of ['getPayments', 'getPaymentHistory'] as const) {
        await expect(
          salesOnly.permissionsGuard.canActivate(makeContext(SalesController, handler, 'GET')),
        ).rejects.toMatchObject({ status: 403 });
        await expect(
          salesOnly.rbacGuard.canActivate(makeContext(SalesController, handler, 'GET')),
        ).rejects.toMatchObject({ status: 403 });
      }
      await expect(
        salesOnly.permissionsGuard.canActivate(makeContext(SalesController, 'getPaymentSummary', 'GET')),
      ).resolves.toBe(true);
      await expect(
        salesOnly.rbacGuard.canActivate(makeContext(SalesController, 'getPaymentSummary', 'GET')),
      ).resolves.toBe(true);
    });

    it('blocks PURCHASE:view from PO payment-history and allows PO payment-summary without cash_account', async () => {
      const purchaseOnly = buildGuards([{ module_code: 'PURCHASE', can_view: true }], 'ENFORCE');
      await expect(
        purchaseOnly.permissionsGuard.canActivate(makeContext(PurchasingController, 'getPaymentHistory', 'GET')),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        purchaseOnly.rbacGuard.canActivate(makeContext(PurchasingController, 'getPaymentHistory', 'GET')),
      ).rejects.toMatchObject({ status: 403 });

      await expect(
        purchaseOnly.permissionsGuard.canActivate(makeContext(PurchasingController, 'getPaymentSummary', 'GET')),
      ).resolves.toBe(true);
      await expect(
        purchaseOnly.rbacGuard.canActivate(makeContext(PurchasingController, 'getPaymentSummary', 'GET')),
      ).resolves.toBe(true);
    });

    it('blocks SALES/INVENTORY from creating shipping expense and hides finance fields on deliveries without FINANCE:view', async () => {
      const shippingOnly = buildGuards(
        [
          { module_code: 'SALES', can_view: true, can_create: true },
          { module_code: 'INVENTORY', can_view: true, can_create: true },
        ],
        'ENFORCE',
      );
      await expect(
        shippingOnly.permissionsGuard.canActivate(makeContext(ShippingController, 'createDeliveryExpense', 'POST')),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        shippingOnly.rbacGuard.canActivate(makeContext(ShippingController, 'createDeliveryExpense', 'POST')),
      ).rejects.toMatchObject({ status: 403 });

      const deliveryRow = {
        id: 1,
        code: 'PXK-01',
        order_id: 10,
        shipping_cost: 50000,
        is_freeship: 1,
        sales_order: { order_code: 'SO-01', status: 'DELIVERED', total_amount: 500000, paid_amount: 200000, items: [] },
        items: [],
      };
      const qb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([deliveryRow]),
      };
      const deliveryRepo = {
        createQueryBuilder: jest.fn(() => qb),
        find: jest.fn().mockResolvedValue([]),
      };
      const transRepo = {
        find: jest.fn().mockResolvedValue([
          { id: 99, reference_code: 'PXK-01', type: 'EXPENSE', status: 'DRAFT', amount: 50000 },
        ]),
      };

      const shippingCtrlNoFin = new ShippingController(
        null as any,
        null as any,
        null as any,
        deliveryRepo as any,
        transRepo as any,
        shippingOnly.permCache,
      );
      const resNoFin = await shippingCtrlNoFin.getAllDeliveries(undefined, undefined, undefined, undefined, undefined, {
        user: { groupId },
      });
      expect(transRepo.find).not.toHaveBeenCalled();
      expect(resNoFin.data[0].expense_id).toBeUndefined();
      expect(resNoFin.data[0].expense_status).toBeUndefined();
      expect(resNoFin.data[0].order_paid_amount).toBeUndefined();

      const withFin = buildGuards([
        { module_code: 'INVENTORY', can_view: true },
        { module_code: 'FINANCE', can_view: true },
      ]);
      const shippingCtrlFin = new ShippingController(
        null as any,
        null as any,
        null as any,
        deliveryRepo as any,
        transRepo as any,
        withFin.permCache,
      );
      const resFin = await shippingCtrlFin.getAllDeliveries(undefined, undefined, undefined, undefined, undefined, {
        user: { groupId },
      });
      expect(transRepo.find).toHaveBeenCalledTimes(1);
      expect(resFin.data[0].expense_id).toBe(99);
      expect(resFin.data[0].expense_status).toBe('DRAFT');
      expect(resFin.data[0].order_paid_amount).toBe(200000);
    });
  });
});
