import { aggregateBuilder } from './finance-aggregate.mock';
import { getOrderAllocatedCents } from '../order-payment';
jest.mock('sanitize-html', () => jest.fn((html: string) => html));

import { BadRequestException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { CustomersService } from '../../customers/customers.service';
import { SalesOrderStatus, PaymentStatus } from '../../sales/sales-order.entity';
import { SalesService } from '../../sales/sales.service';
import { CashFlowService } from '../cash-flow.service';
import { FinanceService } from '../finance.service';
import { buildCashFlowSqlCondition, isCashFlowTransaction } from '../cash-account.utils';

describe('GOLIVE-FIX13: Financial consistency, receipt allocations, product ranking, and DB aggregation', () => {
  describe('34-06: Unified order paid_amount & remaining receivable across all paths', () => {
    it('returns identical paid_amount and remaining across all services including linked & unlinked return refunds (no double count)', async () => {
      const order: any = {
        id: 101,
        order_code: 'SO-FIX13-01',
        customer_id: 1,
        customer_name: 'Khách hàng Demo 01',
        customer: { id: 1, name: 'Khách hàng Demo 01' },
        status: SalesOrderStatus.DELIVERED,
        order_date: '2026-12-01',
        total_amount: 1000000,
        paid_amount: 0,
        payment_status: PaymentStatus.UNPAID,
        items: [],
      };

      const transactions: any[] = [
        {
          id: 1,
          type: 'INCOME',
          status: 'COMPLETED',
          date: '2026-12-02',
          amount: 700000,
          reference_type: 'SALES',
          reference_code: 'BULK-01',
          allocations: [
            { refCode: 'SO-FIX13-01', amount: 500000 },
            { refCode: 'SO-OTHER', amount: 200000 },
          ],
        },
        {
          id: 2,
          type: 'INCOME',
          status: 'COMPLETED',
          date: '2026-12-03',
          amount: 250000,
          reference_type: 'CUSTOMER_CREDIT_OFFSET',
          reference_code: 'SO-FIX13-01',
        },
        {
          id: 3,
          type: 'EXPENSE',
          status: 'COMPLETED',
          date: '2026-12-04',
          amount: 50000,
          reference_type: 'SALES_REFUND',
          reference_code: 'SO-FIX13-01',
        },
        // Linked SALES_RETURN_REFUND (id=4 in refund_transaction_ids -> must NOT be counted twice)
        {
          id: 4,
          type: 'EXPENSE',
          status: 'COMPLETED',
          date: '2026-12-05',
          amount: 100000,
          reference_type: 'SALES_RETURN_REFUND',
          reference_code: 'SO-FIX13-01',
        },
        // Unlinked SALES_RETURN_REFUND (id=6 NOT in refund_transaction_ids -> must be added)
        {
          id: 6,
          type: 'EXPENSE',
          status: 'COMPLETED',
          date: '2026-12-05',
          amount: 50000,
          reference_type: 'SALES_RETURN_REFUND',
          reference_code: 'BULK-RET',
          allocations: [{ refCode: 'SO-FIX13-01', amount: 50000 }],
        },
        {
          id: 5,
          type: 'INCOME',
          status: 'DRAFT',
          date: '2026-12-06',
          amount: 300000,
          reference_type: 'SALES',
          reference_code: 'SO-FIX13-01',
        },
      ];
      // Expected: basePaid = 500000 + 250000 - 50000 = 700000
      // Returns: returned_amount = 300000, settled refunded_amount = 100000 (linked tx #4) + 50000 (unlinked tx #6) = 150000, credited_amount = 50000
      // Net paid = 700000 - 150000 - 50000 = 500000; net total = 1000000 - 300000 = 700000; remaining = 200000

      const returnSummary = {
        returned_amount: 300000,
        refunded_amount: 100000,
        credited_amount: 50000,
        reversed_cogs: 0,
        refund_transaction_ids: [4],
      };
      const salesReturnService: any = {
        getOrderReturnFinancialSummaryWithLinks: jest.fn().mockResolvedValue(returnSummary),
        getOrderReturnFinancialSummaryWithLinksMap: jest.fn().mockResolvedValue(new Map([[order.id, returnSummary]])),
        getOrderReturnFinancialSummary: jest.fn().mockResolvedValue(returnSummary),
        getOrderReturnFinancialSummaryMap: jest.fn().mockResolvedValue(new Map([[order.id, returnSummary]])),
      };

      const transRepo: any = {
        createQueryBuilder: aggregateBuilder(transactions),
        find: jest.fn(async () => transactions.filter(t => t.status === 'COMPLETED')),
      };
      const orderQb: any = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(order),
        setFindOptions: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([order]),
      };
      const orderRepo: any = {
        find: jest.fn().mockResolvedValue([order]),
        findOne: jest.fn().mockResolvedValue(order),
        createQueryBuilder: jest.fn(() => orderQb),
        save: jest.fn(async (o: any) => o),
      };
      const customerRepo: any = {
        find: jest.fn().mockResolvedValue([{ id: 1, name: 'Khách hàng Demo 01', orders: [order] }]),
        findOne: jest.fn().mockResolvedValue({ id: 1, name: 'Khách hàng Demo 01', orders: [order] }),
        manager: { getRepository: jest.fn(() => ({ find: jest.fn().mockResolvedValue([]) })) },
      };

      const financeService = new FinanceService(
        transRepo,
        {} as any,
        orderRepo,
        {} as any,
        {} as any,
        {} as any,
        { getCostBreakdowns: jest.fn().mockResolvedValue({}) } as any,
        undefined,
        undefined,
        customerRepo,
        undefined,
        undefined,
        salesReturnService,
      );
      const salesService = Object.assign(Object.create(SalesService.prototype), {
        orderRepo,
        transRepo,
        salesReturnService,
      }) as SalesService;
      const cashFlowService = new CashFlowService(
        transRepo,
        orderRepo,
        { getSupplierPurchaseBalances: jest.fn().mockResolvedValue([]) } as any,
        { getValue: jest.fn().mockResolvedValue(null) } as any,
        undefined,
        salesReturnService,
      );
      const customersService = new CustomersService(
        customerRepo,
        {} as any,
        {} as any,
        {} as any,
        transRepo,
        {} as any,
        undefined,
        undefined,
        salesReturnService,
      );

      await financeService.syncSOPaymentStatus(order.order_code);
      const salesList = await salesService.findAll();
      const salesOne = await salesService.findOne(order.id);
      const paymentSummary = await salesService.getPaymentSummary(order.order_code);
      const receivables = await cashFlowService.getReceivables();
      const customerList = await customersService.findAll({});
      const customerOrders = await customersService.getOrders(1);
      const portrait = await customersService.getPortrait360Data(1);
      const profitList = await financeService.getSOProfitList();

      expect(order.paid_amount).toBe(500000);
      expect(order.payment_status).toBe(PaymentStatus.PARTIAL_PAID);
      expect(salesList[0]).toMatchObject({ paid_amount: 500000 });
      expect(salesOne.paid_amount).toBe(500000);
      expect(paymentSummary.paid_amount).toBe(500000);
      expect(paymentSummary.remaining_amount).toBe(200000);
      expect(receivables[0].paid_amount).toBe(500000);
      expect(receivables[0].remaining).toBe(200000);
      expect(customerList[0].current_debt).toBe(200000);
      expect(customerOrders[0].paid_amount).toBe(500000);
      expect(portrait.summary.total_paid).toBe(500000);
      expect(portrait.summary.total_debt).toBe(200000);
      expect(profitList[0].real_income).toBe(500000);
      expect(profitList[0].net_order_amount).toBe(700000);
    });

    it('preserves order.paid_amount fallback for imported orders without transaction rows consistently across read paths', async () => {
      const importedOrder: any = {
        id: 202,
        order_code: 'SO-IMP-01',
        customer_id: 2,
        customer_name: 'Khách hàng Demo 02',
        customer: { id: 2, name: 'Khách hàng Demo 02' },
        status: SalesOrderStatus.DEPOSITED,
        order_date: '2026-11-15',
        total_amount: 600000,
        paid_amount: 250000,
        payment_status: PaymentStatus.PARTIAL_PAID,
        items: [],
      };
      const transRepo: any = { find: jest.fn().mockResolvedValue([]) };
      const orderQb: any = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(importedOrder),
        setFindOptions: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([importedOrder]),
      };
      const orderRepo: any = {
        find: jest.fn().mockResolvedValue([importedOrder]),
        findOne: jest.fn().mockResolvedValue(importedOrder),
        createQueryBuilder: jest.fn(() => orderQb),
      };
      const customerRepo: any = {
        find: jest.fn().mockResolvedValue([{ id: 2, name: 'Khách hàng Demo 02', orders: [importedOrder] }]),
        findOne: jest.fn().mockResolvedValue({ id: 2, name: 'Khách hàng Demo 02', orders: [importedOrder] }),
        manager: { getRepository: jest.fn(() => ({ find: jest.fn().mockResolvedValue([]) })) },
      };

      const salesService = Object.assign(Object.create(SalesService.prototype), { orderRepo, transRepo }) as SalesService;
      const cashFlowService = new CashFlowService(
        transRepo,
        orderRepo,
        { getSupplierPurchaseBalances: jest.fn().mockResolvedValue([]) } as any,
        { getValue: jest.fn().mockResolvedValue(null) } as any,
      );
      const customersService = new CustomersService(
        customerRepo,
        {} as any,
        {} as any,
        {} as any,
        transRepo,
        {} as any,
      );

      const [salesListRow] = await salesService.findAll();
      const salesOne = await salesService.findOne(importedOrder.id);
      const paymentSummary = await salesService.getPaymentSummary(importedOrder.order_code);
      const [receivable] = await cashFlowService.getReceivables();
      const [customerRow] = await customersService.findAll({});
      const [customerOrder] = await customersService.getOrders(2);
      const portrait = await customersService.getPortrait360Data(2);

      expect(salesListRow).toMatchObject({ paid_amount: 250000 });
      expect(salesOne.paid_amount).toBe(250000);
      expect(paymentSummary.paid_amount).toBe(250000);
      expect(paymentSummary.remaining_amount).toBe(350000);
      expect(receivable.paid_amount).toBe(250000);
      expect(receivable.remaining).toBe(350000);
      expect(customerRow.current_debt).toBe(350000);
      expect(customerOrder.paid_amount).toBe(250000);
      expect(portrait.summary.total_paid).toBe(250000);
      expect(portrait.summary.total_debt).toBe(350000);
    });
  });

  describe('34-07A: Sales receipt single refCode, allocation balance (>=1 line), and overpayment guard', () => {
    function setupReceiptHarness(ordersList: any[], existingTxs: any[] = []) {
      const savedTxs: any[] = existingTxs.map(t => ({ ...t }));
      const transRepo: any = {
        create: jest.fn((d: any) => ({ ...d })),
        save: jest.fn(async (d: any) => {
          if (d.id) {
            const idx = savedTxs.findIndex(t => t.id === d.id);
            if (idx >= 0) {
              savedTxs[idx] = { ...savedTxs[idx], ...d };
              return savedTxs[idx];
            }
          }
          const saved = { id: savedTxs.length + 1, ...d };
          savedTxs.push(saved);
          return saved;
        }),
        update: jest.fn(async (id: number, patch: any) => {
          const idx = savedTxs.findIndex(t => t.id === id);
          if (idx >= 0) savedTxs[idx] = { ...savedTxs[idx], ...patch };
          return { affected: idx >= 0 ? 1 : 0 };
        }),
        find: jest.fn(async () => savedTxs.filter(t => t.status === 'COMPLETED')),
        findOne: jest.fn(async ({ where }: any) => savedTxs.find(t => t.id === where?.id) ?? null),
      };
      const orderRepo: any = {
        findOne: jest.fn(async ({ where }: any) => ordersList.find(o => o.order_code === where?.order_code) ?? null),
        save: jest.fn(async (o: any) => o),
      };
      const manager: any = {
        getRepository: jest.fn((entity: any) => (entity?.name === 'Transaction' ? transRepo : orderRepo)),
      };
      transRepo.manager = {
        transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)),
      };
      const financeService = new FinanceService(
        transRepo,
        {} as any,
        orderRepo,
        {} as any,
        { lockPaymentOrders: jest.fn().mockResolvedValue({ byRef: new Map(), locked: new Map() }) } as any,
        {} as any,
        {} as any,
        { resolveAccountForWrite: jest.fn(async (id: any) => Number(id || 1)) } as any,
      );
      return { financeService, transRepo, savedTxs };
    }

    it.each([[1.005, 101], [2.675, 268]])('normalizes %s on create, edit and approval of legacy drafts', async (raw, cents) => {
      const { financeService, savedTxs } = setupReceiptHarness([
        { id: 1, order_code: 'SO-01', status: SalesOrderStatus.DELIVERED, total_amount: 100 },
      ]);
      const amount = cents / 100;
      const splits = () => [{ refCode: 'SO-01', amount: raw }];
      const draft = await financeService.createPayment({ amount, allocations: splits(), status: 'DRAFT', cash_account_id: 1 });
      expect(savedTxs[0].allocations[0].amount).toBe(amount);
      await financeService.updateTransaction(draft.id, { allocations: splits() });
      expect(savedTxs[0].allocations[0].amount).toBe(amount);
      savedTxs[0].allocations = splits();
      await expect(financeService.approveTransaction(draft.id, {})).resolves.toMatchObject({
        success: true, transaction: { allocations: [{ refCode: 'SO-01', amount }] },
      });
    });

    it('rejects comma-separated multiple reference codes on sales receipts', async () => {
      const { financeService, transRepo } = setupReceiptHarness([
        { id: 1, order_code: 'SO-01', status: SalesOrderStatus.DELIVERED, total_amount: 500000 },
        { id: 2, order_code: 'SO-02', status: SalesOrderStatus.DELIVERED, total_amount: 500000 },
      ]);

      await expect(
        financeService.createPayment({
          refCode: 'SO-01, SO-02',
          amount: 200000,
          cash_account_id: 1,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        financeService.createTransaction({
          type: 'INCOME',
          reference_type: 'SALES',
          reference_code: 'SO-01, SO-02',
          amount: 200000,
          cash_account_id: 1,
        }),
      ).rejects.toThrow(BadRequestException);

      expect(transRepo.save).not.toHaveBeenCalled();
    });

    it('enforces allocation total === receipt amount even for a single allocation line', async () => {
      const { financeService, transRepo } = setupReceiptHarness([
        { id: 1, order_code: 'SO-01', status: SalesOrderStatus.DELIVERED, total_amount: 500000 },
      ]);

      await expect(
        financeService.createPayment({
          refCode: 'SO-01',
          amount: 300000,
          allocations: [{ refCode: 'SO-01', amount: 200000 }],
          cash_account_id: 1,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        financeService.createTransaction({
          type: 'INCOME',
          reference_type: 'SALES',
          reference_code: 'SO-01',
          amount: 300000,
          allocations: [{ refCode: 'SO-01', amount: 300000 }],
          cash_account_id: 1,
        }),
      ).resolves.toMatchObject({ amount: 300000 });

      expect(transRepo.save).toHaveBeenCalledTimes(1);
    });

    it('checks repeated lines together and leaves an unattached receipt valid', async () => {
      const { financeService } = setupReceiptHarness([
        { id: 1, order_code: 'SO-01', status: SalesOrderStatus.DELIVERED, total_amount: 100 },
      ]);
      await expect(financeService.createPayment({
        amount: 110, cash_account_id: 1,
        allocations: [{ refCode: 'SO-01', amount: 50 }, { refCode: 'SO-01', amount: 60 }],
      })).rejects.toThrow(/vượt quá số còn phải thu/);
      await expect(financeService.createPayment({ amount: 110, cash_account_id: 1 }))
        .resolves.toMatchObject({ amount: 110 });
    });

    it('requires explicit overpayment on create, update and approval and always checks allocation totals', async () => {
      const orders = [
        { id: 1, order_code: 'SO-01', status: SalesOrderStatus.DELIVERED, total_amount: 500000 },
        { id: 2, order_code: 'SO-02', status: SalesOrderStatus.DELIVERED, total_amount: 300000 },
      ];
      const existing = [
        { id: 10, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-01', amount: 400000 },
      ];
      // SO-01 remaining = 100000, SO-02 remaining = 300000
      const { financeService } = setupReceiptHarness(orders, existing);

      // Multi-line allocation exceeding SO-01 remaining (150000 > 100000)
      await expect(
        financeService.createPayment({
          amount: 350000,
          allocations: [
            { refCode: 'SO-01', amount: 150000 },
            { refCode: 'SO-02', amount: 200000 },
          ],
          cash_account_id: 1,
        }),
      ).rejects.toThrow(BadRequestException);

      // The flag cannot waive the allocation total.
      await expect(
        financeService.createPayment({
          amount: 120000,
          allocations: [{ refCode: 'SO-01', amount: 110000 }],
          allow_overpayment: true,
          cash_account_id: 1,
        }),
      ).rejects.toThrow(/Tổng số tiền phân bổ/);

      // Single-SO receipt without allocations exceeding remaining without allow_overpayment -> blocked
      await expect(
        financeService.createPayment({
          refCode: 'SO-01',
          amount: 120000,
          cash_account_id: 1,
        }),
      ).rejects.toThrow(BadRequestException);

      // Consent on update does not carry over to approval.
      const draft = await financeService.createPayment({
        refCode: 'SO-01',
        amount: 80000,
        status: 'DRAFT',
        cash_account_id: 1,
      });
      await expect(
        financeService.updateTransaction(draft.id, { amount: 120000 }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        financeService.updateTransaction(draft.id, { amount: 120000, allow_overpayment: true }),
      ).resolves.toMatchObject({ amount: 120000 });
      await expect(financeService.approveTransaction(draft.id, {})).rejects.toThrow(BadRequestException);
      await expect(
        financeService.approveTransaction(draft.id, {
          draftChanges: { amount: 130000 },
          allow_overpayment: true,
        }),
      ).resolves.toMatchObject({ success: true, transaction: { amount: 130000, status: 'COMPLETED' } });

      await expect(financeService.createPayment({
        amount: 120000,
        allocations: [{ refCode: 'SO-01', amount: 120000 }],
        allow_overpayment: true,
        cash_account_id: 1,
      })).resolves.toMatchObject({ amount: 120000 });

      await expect(financeService.createPayment({
        refCode: 'SO-01',
        amount: 120000,
        allow_overpayment: true,
        cash_account_id: 1,
      })).resolves.toMatchObject({ amount: 120000 });

      // Valid exact allocation across 2 orders succeeds
      const { financeService: freshService } = setupReceiptHarness(orders, existing);
      const validAlloc = await freshService.createPayment({
        amount: 300000,
        allocations: [
          { refCode: 'SO-01', amount: 100000 },
          { refCode: 'SO-02', amount: 200000 },
        ],
        cash_account_id: 1,
      });
      expect(validAlloc.amount).toBe(300000);
    });
  });

  describe('36-12: Product revenue ranking after order adjustments & productType filter', () => {
    function createMockQueryBuilder(getRows: (state: any) => any[]) {
      const state: {
        selects: string[];
        joins: Array<{ type: string; target: string; alias: string; on?: string; sub?: any }>;
        wheres: string[];
        params: Record<string, any>;
      } = { selects: [], joins: [], wheres: [], params: {} };

      const qb: any = {
        select: jest.fn((expr: any, alias?: string) => {
          state.selects.push(alias ? `${expr} AS ${alias}` : String(expr));
          return qb;
        }),
        addSelect: jest.fn((expr: any, alias?: string) => {
          state.selects.push(alias ? `${expr} AS ${alias}` : String(expr));
          return qb;
        }),
        from: jest.fn((entity: string, alias: string) => {
          state.joins.push({ type: 'FROM', target: entity, alias });
          return qb;
        }),
        innerJoin: jest.fn((target: any, alias: string, on?: string) => {
          state.joins.push({ type: 'INNER', target: String(target), alias, on });
          return qb;
        }),
        leftJoin: jest.fn((target: any, alias: string, on?: string) => {
          if (typeof target === 'function') {
            const subQb = createMockQueryBuilder(() => []);
            target(subQb);
            state.joins.push({ type: 'LEFT_SUBQUERY', target: alias, alias, on, sub: subQb.__state });
          } else {
            state.joins.push({ type: 'LEFT', target: String(target), alias, on });
          }
          return qb;
        }),
        leftJoinAndSelect: jest.fn((target: any, alias: string) => {
          state.joins.push({ type: 'LEFT_AND_SELECT', target: String(target), alias });
          return qb;
        }),
        where: jest.fn((clause: string, params?: Record<string, any>) => {
          state.wheres.push(clause);
          if (params) Object.assign(state.params, params);
          return qb;
        }),
        andWhere: jest.fn((clause: string, params?: Record<string, any>) => {
          state.wheres.push(clause);
          if (params) Object.assign(state.params, params);
          return qb;
        }),
        groupBy: jest.fn().mockReturnThis(),
        addGroupBy: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        getRawMany: jest.fn(async () => getRows(state)),
        __state: state,
      };
      return qb;
    }

    it('keeps refund-only customer revenue negative and aligned with the monthly KPI', async () => {
      const orderRepo = {
        createQueryBuilder: () => createMockQueryBuilder(() => [{ customerId: 7 }]),
        find: jest.fn().mockResolvedValue([{ order_code: 'SO-7', customer_id: 7, status: 'DELIVERED' }]),
      };
      const transRepo = { find: jest.fn().mockResolvedValue([
        { type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SALES_RETURN_REFUND', date: '2026-12-04',
          allocations: [{ refCode: 'SO-7', amount: 10.25 }, { refCode: 'SO-8', amount: 20 }] },
        { type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SALES_REFUND', date: '2026-12-05',
          reference_code: 'SO-7', amount: 5.5 },
      ]) };
      const service = Object.assign(Object.create(SalesService.prototype), { orderRepo, transRepo });
      const start = new Date('2026-12-01T00:00:00Z');
      const end = new Date('2026-12-31T12:00:00Z');
      expect(await service.calculateTopCustomersData(start, end, 9)).toMatchObject([{ paidAmount: -15.75 }]);
      expect((await service.loadPaidRevenueCentsByMonth(start, end, 9)).get('2026-12')).toBe(-1575);
      const where = transRepo.find.mock.calls[0][0].where;
      expect(where[2].reference_type.value).toContain('SALES_RETURN_REFUND');
      expect(where[2].date.value).toEqual(['2026-12-01', '2026-12-31']);
    });

    it('allocates post-adjustment order revenue proportionally by item subtotal, subtracts return line_total, and applies productType filter', async () => {
      const capturedStates: any[] = [];

      const itemRepo = {
        createQueryBuilder: jest.fn(() =>
          createMockQueryBuilder((state) => {
            capturedStates.push(state);
            return [
              {
                sku: 'SKU-MAU-1',
                productName: 'Sản phẩm Mẫu 01',
                category: 'Balo',
                totalQuantity: '2',
                totalRevenue: '540000.00',
                orderCount: '1',
              },
            ];
          }),
        ),
      };

      const salesService = Object.assign(Object.create(SalesService.prototype), {
        itemRepo,
        orderRepo: { createQueryBuilder: jest.fn() },
      }) as any;

      const start = new Date('2026-12-01T00:00:00.000Z');
      const end = new Date('2026-12-31T23:59:59.999Z');

      const topProducts = await salesService.calculateTopProductsData(start, end, undefined, 'MAU');
      const topCategories = await salesService.calculateTopCategoriesData(start, end, undefined, 'MAU');

      expect(topProducts).toEqual([
        {
          sku: 'SKU-MAU-1',
          productName: 'Sản phẩm Mẫu 01',
          category: 'Balo',
          totalQuantity: 2,
          totalRevenue: 540000,
          orderCount: 1,
        },
      ]);
      expect(topCategories[0].totalRevenue).toBe(540000);

      expect(capturedStates).toHaveLength(2);
      for (const state of capturedStates) {
        const orderTotalsJoin = state.joins.find((j: any) => j.alias === 'order_totals');
        const returnedJoin = state.joins.find((j: any) => j.alias === 'returned');
        expect(orderTotalsJoin).toBeDefined();
        expect(orderTotalsJoin.sub.selects.join(' ')).toContain('SUM(oi.subtotal)');
        expect(returnedJoin.sub.selects.join(' ')).toContain('SUM(ri.line_total)');
        expect(state.selects.join(' ')).toContain('(o.total_amount * i.subtotal) / order_totals.items_subtotal');
        expect(state.wheres).toContain('p.product_type = :productType');
        expect(state.params.productType).toBe('MAU');
      }

      // Without productType filter, parameter should not be applied
      await salesService.calculateTopProductsData(start, end, 9, '   ');
      expect(capturedStates[2].params.revenueOwnerId).toBe(9);
      await salesService.calculateTopProductsData(start, end, 9, '  MAU  ');
      expect(capturedStates[3].params.productType).toBe('MAU');
      expect(capturedStates[3].joins.find((j: any) => j.alias === 'order_totals').sub.wheres).toEqual([]);
      expect(capturedStates[2].wheres).not.toContain('p.product_type = :productType');
    });
  });

  describe('36-15: DB SUM/GROUP BY aggregation vs in-memory calculation parity', () => {
    it('pages grouped cash flow without including a mixed-owner receipt', async () => {
      const qb = new DataSource({ type: 'postgres' }).createQueryBuilder().from('transactions', 't');
      const grouped = jest.spyOn(qb, 'getRawMany')
        .mockResolvedValueOnce([
          { type: 'INCOME', reference_type: 'SALES', reference_code: 'SO-A', total: '300.45', count: '999', last_id: 999 },
          { type: 'INCOME', reference_type: 'SALES', allocations: [{ refCode: 'SO-A' }, { refCode: 'SO-B' }],
            total: '120', count: '1', last_id: 1000 },
        ])
        .mockResolvedValueOnce([{ type: 'EXPENSE', total: '10.15', count: '1', last_id: 1001 }]);
      const transRepo = { find: jest.fn(), createQueryBuilder: () => qb };
      const service = Object.assign(Object.create(FinanceService.prototype), {
        transRepo,
        ownerScope: { predicate: async () => ({ parameters: { salesOwnerScopeActorId: 9 } }) },
        orderRepo: { find: async () => [
          { order_code: 'SO-A', assigned_to_id: 9 }, { order_code: 'SO-B', assigned_to_id: 8 },
        ] },
      });
      expect(await service.getSummary()).toEqual({ income: 300.45, expense: 10.15, balance: null });
      expect(grouped).toHaveBeenCalledTimes(2);
      expect(qb.getParameters().cursor).toBe(1000);
      expect(qb.getQuery()).toContain('LIMIT 1000');
      expect(qb.getQuery()).toContain('GROUP BY t.type, t.reference_type, t.reference_code, t.allocations');
      expect(transRepo.find).not.toHaveBeenCalled();
    });

    it('getSummary uses DB SUM/GROUP BY without full-table find and matches in-memory sum on identical fake data', async () => {
      const fakeTxs: any[] = [
        { id: 1, type: 'INCOME', status: 'COMPLETED', amount: '500000.50', reference_type: 'SALES', reference_code: 'SO-1' },
        { id: 2, type: 'INCOME', status: 'COMPLETED', amount: '200000.25', reference_type: null, reference_code: null },
        { id: 3, type: 'EXPENSE', status: 'COMPLETED', amount: '120000.00', reference_type: 'PURCHASE', reference_code: 'PO-1' },
        { id: 4, type: 'EXPENSE', status: 'COMPLETED', amount: '80000.00', reference_type: 'SALES_REFUND', reference_code: 'SO-1' },
        { id: 5, type: 'EXPENSE', status: 'COMPLETED', amount: '999999.00', reference_type: 'GOODS_ISSUE_PRODUCT', reference_code: 'PXK-1' },
        { id: 6, type: 'INCOME', status: 'COMPLETED', amount: '300000.00', reference_type: 'CUSTOMER_CREDIT_OFFSET', reference_code: 'SO-1' },
        { id: 7, type: 'INCOME', status: 'DRAFT', amount: '400000.00', reference_type: 'SALES', reference_code: 'SO-2' },
        { id: 8, type: 'EXPENSE', status: 'CANCELLED', amount: '50000.00', reference_type: 'PURCHASE', reference_code: 'PO-2' },
      ];
      const initialBalance = 1000000;
      const cashAccountsService: any = {
        findAll: jest.fn().mockResolvedValue([{ id: 1, is_active: true, initial_balance: initialBalance }]),
      };

      // In-memory reference result on the same dataset
      const completedCashFlow = fakeTxs.filter(t => t.status === 'COMPLETED' && isCashFlowTransaction(t));
      const expectedIncome = completedCashFlow.filter(t => t.type === 'INCOME').reduce((s, t) => s + Number(t.amount), 0);
      const expectedExpense = completedCashFlow.filter(t => t.type === 'EXPENSE').reduce((s, t) => s + Number(t.amount), 0);
      const expectedSummary = {
        income: expectedIncome,
        expense: expectedExpense,
        balance: initialBalance + expectedIncome - expectedExpense,
      };

      const dataSource = new DataSource({ type: 'postgres' });
      const qb = dataSource.createQueryBuilder().from('transactions', 't');
      jest.spyOn(qb, 'getRawMany').mockImplementation(async () => {
        const grouped = new Map<string, number>();
        for (const t of completedCashFlow) {
          grouped.set(t.type, (grouped.get(t.type) ?? 0) + Number(t.amount));
        }
        return Array.from(grouped.entries()).map(([type, total]) => ({ type, total: total.toFixed(2) }));
      });

      const dbTransRepo: any = {
        createQueryBuilder: jest.fn(() => qb),
        find: jest.fn(),
      };
      const dbFinance = new FinanceService(
        dbTransRepo,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        cashAccountsService,
      );

      const dbSummary = await dbFinance.getSummary();
      expect(dbTransRepo.find).not.toHaveBeenCalled();
      expect(qb.getQuery()).toContain('SUM(t.amount)');
      expect(qb.getQuery()).toContain('GROUP BY t.type');
      expect(qb.getQuery()).toContain(buildCashFlowSqlCondition('t.reference_type'));
      expect(dbSummary).toEqual(expectedSummary);
    });

    it.each([[1.005, 101], [2.675, 268], [60, 6000]])('rounds legacy %s per line and exposes only owner A’s share and status', async (raw, cents) => {
      const order = { id: 1, order_code: 'SO-A', assigned_to_id: 1, total_amount: 100, items: [] };
      const voucher = {
        id: 5, type: 'INCOME' as const, status: 'COMPLETED' as const, reference_type: 'SALES',
        date: '2026-12-01', created_at: new Date('2026-12-01'), amount: cents / 100 + 40,
        allocations: [{ refCode: 'SO-A', amount: raw }, { refCode: 'SO-B', amount: 40 }],
      };
      expect(getOrderAllocatedCents(voucher, 'SO-A')).toBe(cents);
      const createQueryBuilder = aggregateBuilder([voucher]);
      const orders = { find: jest.fn().mockResolvedValueOnce([order]).mockResolvedValue([
        order, { order_code: 'SO-B', assigned_to_id: 2 },
      ]) };
      const finance = new FinanceService(
        { createQueryBuilder } as any, {} as any, orders as any, {} as any, {} as any, {} as any,
        { getCostBreakdowns: async () => ({}) } as any, undefined, undefined, undefined, undefined, undefined, undefined,
        { predicate: async () => ({ parameters: { salesOwnerScopeActorId: 1 } }) } as any,
      );
      const [report] = await finance.getSOProfitList();
      const sql = createQueryBuilder.mock.results[0].value.getQuery();
      expect(sql).toContain(`SUM(FLOOR(COALESCE(NULLIF(parts.line ->> 'amount', ''), '0')::numeric * 100 + 0.5)) AS "allocated_cents"`);
      expect(sql).toContain('t.status AS status');
      expect(report).toMatchObject({ gross_income: cents / 100, real_income: cents / 100 });
      expect(report.income_transactions).toEqual([{
        id: 5, date: voucher.date, created_at: voucher.created_at, type: 'INCOME', payment_kind: 'PAYMENT',
        status: 'COMPLETED', reference_code: 'SO-A', amount: cents / 100, allocated_amount: cents / 100,
        is_refund: false, expense_group: 'OTHER',
      }]);
    });

    it('getSOProfitList avoids double-counting linked return refunds, ignores unrelated orders, and skips query when empty', async () => {
      const sos = [
        { id: 1, order_code: 'SO-M1', status: SalesOrderStatus.DELIVERED, total_amount: 500000, items: [] },
      ];
      const allTxs: any[] = [
        { id: 1, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-M1', amount: 400000, date: '2026-12-01' },
        { id: 2, type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SHIPPING', reference_code: 'BATCH-1', allocations: [{ refCode: 'SO-M1', amount: 50000 }], amount: 150000, date: '2026-12-02' },
        { id: 3, type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SALES_RETURN_REFUND', reference_code: 'SO-M1', amount: 60000, date: '2026-12-03' },
        { id: 4, type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SALES_RETURN_REFUND', reference_code: 'SO-M1', amount: 40000, date: '2026-12-04' },
        { id: 5, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-UNRELATED', amount: 900000, date: '2026-12-02' },
      ];

      const transRepo: any = {
        createQueryBuilder: aggregateBuilder(allTxs),
        find: jest.fn(async ({ where }: any) => allTxs.filter(t => !where?.status || t.status === where.status)),
      };
      const orderRepo: any = {
        find: jest.fn().mockResolvedValue(sos),
      };
      const salesReturnService: any = {
        getOrderReturnFinancialSummaryWithLinksMap: jest.fn().mockResolvedValue(new Map([
          [1, { returned_amount: 100000, refunded_amount: 60000, credited_amount: 0, reversed_cogs: 0, refund_transaction_ids: [3] }],
        ])),
      };
      const finance = new FinanceService(
        transRepo,
        {} as any,
        orderRepo,
        {} as any,
        {} as any,
        {} as any,
        { getCostBreakdowns: jest.fn().mockResolvedValue({}) } as any,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        salesReturnService,
      );

      const result = await finance.getSOProfitList();
      expect(result).toHaveLength(1);
      // real_income = 400000 - (60000 linked tx #3 + 40000 unlinked tx #4) = 300000
      expect(result[0]).toMatchObject({
        order_code: 'SO-M1',
        net_order_amount: 400000,
        refunded_amount: 100000,
        real_income: 300000,
        real_expense: 50000,
        profit: 250000,
      });

      // Empty SO list skips transaction query altogether
      orderRepo.find.mockResolvedValueOnce([]);
      expect(await finance.getSOProfitList()).toEqual([]);
      expect(transRepo.find).not.toHaveBeenCalled();
      expect(transRepo.createQueryBuilder).toHaveBeenCalledTimes(1);
      const qb = transRepo.createQueryBuilder.mock.results[0].value;
      expect(qb.getQuery()).toContain('SUM(SUM(FLOOR(');
      expect(qb.getQuery()).toContain('GROUP BY t.id');
      expect(qb.getQuery()).toContain('jsonb_array_elements');
      expect(qb.getParameters()).toMatchObject({ status: 'COMPLETED', codes: ['SO-M1'] });
    });
  });
});
