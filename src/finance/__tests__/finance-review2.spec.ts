import { aggregateBuilder } from './finance-aggregate.mock';
import { todayVN } from '../../common/business-date';
import { BadRequestException } from '@nestjs/common';
import { FinanceService } from '../finance.service';
import { CashFlowService } from '../cash-flow.service';
import { AccountingPeriodService } from '../accounting-periods.service';
import { CashAccountsService } from '../cash-accounts.service';
import { CustomersService } from '../../customers/customers.service';
import { SalesService } from '../../sales/sales.service';
import { PurchasingService } from '../../purchasing/purchasing.service';
import { PurchaseOrder, POStatus, POType } from '../../purchasing/entities/purchase-order.entity';
import { AccountingPeriod } from '../entities/accounting-period.entity';
import { AccountingPeriodReconciliation } from '../entities/accounting-period-reconciliation.entity';
import { CashAccount } from '../entities/cash-account.entity';
import { Transaction } from '../transaction.entity';

describe('FIN-REVIEW2 Regressions (Issues #3, #4, #5, #6, #8, #9)', () => {
  describe('Issue #3: Block CANCELLED/DRAFT PO payments and guard updateTransactionFields on PURCHASE expenses', () => {
    it.each([POStatus.CANCELLED, POStatus.DRAFT])(
      'blocks createBulkPoPayment when target PO is %s without mutating paid_amount or saving tx',
      async (badStatus) => {
        const po = { id: 11, po_code: 'PO-BAD', supplier_id: 1, status: badStatus, paid_amount: 0, type: POType.MATERIAL };
        const poRepo = {
          findOne: jest.fn(async () => po),
          save: jest.fn(),
        };
        const purchasing = Object.assign(Object.create(PurchasingService.prototype), { poRepo });
        const transRepo: any = {
          create: jest.fn((d: any) => ({ ...d })),
          findOne: jest.fn().mockResolvedValue(null),
          save: jest.fn(),
          manager: {
            transaction: jest.fn(async (cb: any) =>
              cb({
                getRepository: (entity: any) =>
                  entity === PurchaseOrder ? poRepo : transRepo,
              }),
            ),
          },
        };
        const finance = new FinanceService(
          transRepo,
          {} as any,
          { findOne: jest.fn() } as any,
          {} as any,
          purchasing,
          {} as any,
          {} as any,
        );

        await expect(
          finance.createBulkPoPayment({
            client_request_id: 'golive-createBulkPoPayment-1',
            poCode: 'PO-BAD',
            allocations: [{ poCode: 'PO-BAD', amount: 100000 }],
            amount: 100000,
            date: '2026-12-02',
          }),
        ).rejects.toThrow('Không thể ghi nhận thanh toán cho đơn mua');

        expect(po.paid_amount).toBe(0);
        expect(poRepo.save).not.toHaveBeenCalled();
        expect(transRepo.save).not.toHaveBeenCalled();
      },
    );

    it('blocks editing amount or allocations of a PURCHASE expense while allowing metadata-only edits', async () => {
      const tx = {
        id: 55,
        date: '2026-12-01',
        type: 'EXPENSE',
        status: 'COMPLETED',
        is_accounting: false,
        reference_type: 'PURCHASE',
        reference_code: 'PO-001',
        amount: 100000,
        allocations: [{ poCode: 'PO-001', amount: 100000 }],
      };
      const po = { id: 1, po_code: 'PO-001', status: POStatus.ORDERED, paid_amount: 100000 };
      const poRepo = { findOne: jest.fn(async () => po) };
      const purchasing = Object.assign(Object.create(PurchasingService.prototype), { poRepo });
      const transRepo: any = {
        findOne: jest.fn(async () => ({ ...tx })),
        update: jest.fn(),
        manager: {
          transaction: jest.fn(async (cb: any) =>
            cb({
              getRepository: (entity: any) =>
                entity === PurchaseOrder ? poRepo : entity === Transaction ? transRepo : { findOne: jest.fn().mockResolvedValue(null) },
            }),
          ),
        },
      };
      const finance = new FinanceService(
        transRepo,
        {} as any,
        { findOne: jest.fn().mockResolvedValue(null) } as any,
        {} as any,
        purchasing,
        {} as any,
        {} as any,
      );

      await expect(
        finance.updateTransaction(55, {
          amount: 300000,
          allocations: [{ poCode: 'PO-001', amount: 300000 }],
        }),
      ).rejects.toThrow(BadRequestException);
      expect(transRepo.update).not.toHaveBeenCalled();

      await finance.updateTransaction(55, { description: 'Sửa diễn giải chứng từ' });
      expect(transRepo.update).toHaveBeenCalledWith(55, { description: 'Sửa diễn giải chứng từ' });
    });
  });

  describe('Issue #4: Unified SO paid_amount across CustomersService, SalesService, and FinanceService.getSOProfitList', () => {
    const bulkAndOffsetTxs = [
      {
        id: 1,
        type: 'INCOME',
        status: 'COMPLETED',
        date: '2026-12-01',
        amount: 100000,
        reference_type: 'SALES',
        reference_code: 'BULK-01',
        allocations: [
          { refCode: 'SO-001', amount: 60000 },
          { refCode: 'SO-002', amount: 40000 },
        ],
      },
      {
        id: 2,
        type: 'INCOME',
        status: 'COMPLETED',
        date: '2026-12-02',
        amount: 500000,
        reference_type: 'CUSTOMER_CREDIT_OFFSET',
        reference_code: 'SO-001',
      },
      {
        id: 3,
        type: 'INCOME',
        status: 'COMPLETED',
        date: '2026-12-03',
        amount: -500000,
        reference_type: 'CUSTOMER_CREDIT_OFFSET_REVERSAL',
        reference_code: 'SO-001',
      },
      {
        id: 4,
        type: 'INCOME',
        status: 'DRAFT',
        date: '2026-12-04',
        amount: 999999,
        reference_type: 'SALES',
        reference_code: 'SO-001',
      },
    ];

    it('CustomersService findAll, getOrders, and getPortrait360Data use allocations and credit offsets/reversals', async () => {
      const orders = [
        { id: 1, order_code: 'SO-001', status: 'DELIVERED', total_amount: 200000, items: [] },
        { id: 2, order_code: 'SO-002', status: 'DELIVERED', total_amount: 100000, items: [] },
      ];
      const customerRepo: any = {
        find: jest.fn().mockResolvedValue([{ id: 10, code: 'KH-10', name: 'Khách hàng Demo 01', orders }]),
        findOne: jest.fn().mockResolvedValue({
          id: 10,
          code: 'KH-10',
          name: 'Khách hàng Demo 01',
          orders,
          contacts: [],
        }),
      };
      const transRepo: any = {
        find: jest.fn().mockResolvedValue(bulkAndOffsetTxs.filter((t) => t.status === 'COMPLETED')),
      };
      const customersService = new CustomersService(
        customerRepo,
        {} as any,
        { find: jest.fn().mockResolvedValue([]) } as any,
        {} as any,
        transRepo,
        {} as any,
      );

      const listRes = await customersService.findAll();
      expect(listRes[0]).toMatchObject({ total_revenue: 300000, current_debt: 200000 });

      const ordersRes = await customersService.getOrders(10);
      expect(ordersRes.find((o: any) => o.order_code === 'SO-001')?.paid_amount).toBe(60000);
      expect(ordersRes.find((o: any) => o.order_code === 'SO-002')?.paid_amount).toBe(40000);

      customerRepo.manager = {
        getRepository: jest.fn(() => ({
          createQueryBuilder: jest.fn(() => ({
            where: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            getMany: jest.fn().mockResolvedValue([]),
          })),
        })),
      };
      const portraitRes = await customersService.getPortrait360Data(10);
      expect(portraitRes.summary.total_paid).toBe(100000);
      expect(portraitRes.summary.total_debt).toBe(200000);
    });

    it('SalesService.getPaymentHistory returns bulk receipts with allocated_amount and SalesService.getPaymentSummary omits cash_account', async () => {
      const transRepo: any = {
        find: jest.fn().mockResolvedValue([
          { ...bulkAndOffsetTxs[0], cash_account: { id: 2, code: 'BANK', name: 'VCB', type: 'BANK', account_number: '1234567890' } },
        ]),
      };
      const orderRepo: any = {
        findOne: jest.fn().mockResolvedValue({
          id: 1,
          order_code: 'SO-001',
          total_amount: 200000,
        }),
      };
      const salesService = Object.assign(Object.create(SalesService.prototype), {
        transRepo,
        orderRepo,
      }) as SalesService;

      const history = await salesService.getPaymentHistory('SO-001');
      expect(history).toHaveLength(1);
      expect(history[0].allocated_amount).toBe(60000);
      expect(history[0].cash_account.account_number_masked).toBe('******7890');

      const summary = await salesService.getPaymentSummary('SO-001');
      expect(summary).toEqual({
        order_code: 'SO-001',
        total_amount: 200000,
        paid_amount: 60000,
        remaining_amount: 140000,
        payment_status: 'PARTIAL_PAID',
        deposit_date: '2026-12-01',
      });
      expect((summary as any).cash_account).toBeUndefined();
      expect((summary as any).payments).toBeUndefined();
    });

    it('FinanceService.getSOProfitList excludes DRAFT transactions and nets negative credit offset reversals', async () => {
      const orderRepo: any = {
        find: jest.fn().mockResolvedValue([
          { id: 1, order_code: 'SO-001', order_date: '2026-12-01', status: 'DELIVERED', total_amount: 200000, items: [] },
        ]),
      };
      const transRepo: any = {
        createQueryBuilder: aggregateBuilder(bulkAndOffsetTxs),
        find: jest.fn(async ({ where }: any) =>
          bulkAndOffsetTxs.filter((t) => !where?.status || t.status === where.status),
        ),
      };
      const finance = new FinanceService(
        transRepo,
        {} as any,
        orderRepo,
        {} as any,
        {} as any,
        {} as any,
        { getCostBreakdowns: jest.fn().mockResolvedValue({}) } as any,
      );

      const list = await finance.getSOProfitList();
      expect(list).toHaveLength(1);
      expect(list[0].real_income).toBe(60000);
      expect(list[0].confirmed_estimate.label).toBe('chưa chốt');
      const [so] = await orderRepo.find();
      so.items = [{ quantity: 1, expected_cost_snapshot: { version: 3, components: [{ amount: 12345 }] } }];
      expect((await finance.getSOProfitList())[0].confirmed_estimate.total).toBeNull();
      so.confirmed_estimate = { label: 'dự toán đã chốt', total: 12345 };
      so.items = [];
      const [withEstimate] = await finance.getSOProfitList();
      expect(withEstimate.confirmed_estimate).toEqual({ label: 'dự toán đã chốt', total: 12345 });
      expect(withEstimate).toMatchObject({ real_income: list[0].real_income, real_expense: list[0].real_expense,
        profit: list[0].profit, expense_transactions: list[0].expense_transactions });
      expect(transRepo.find).not.toHaveBeenCalled();
    });
  });

  describe('Issue #5: CashFlowService and FinanceService.getSummary filter COMPLETED cash-flow transactions only', () => {
    it('CashFlowService filters out non-cash transactions in summary and chart', async () => {
      const sqlClauses: string[] = [];
      const qb: any = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        andWhere: jest.fn((clause: string) => {
          sqlClauses.push(clause);
          return qb;
        }),
        getRawOne: jest.fn().mockResolvedValue({
          totalIncome: 500000,
          totalExpense: 100000,
          todayIncome: 50000,
          todayExpense: 0,
          balance: 400000,
          expectedIncome: 0,
          expectedExpense: 0,
          receivablesTotal: 0,
          payablesTotal: 0,
        }),
      };
      const today = todayVN();
      const transRepo: any = {
        createQueryBuilder: jest.fn(() => qb),
        find: jest.fn().mockResolvedValue([
          { date: today, type: 'INCOME', status: 'COMPLETED', amount: 200000, reference_type: 'SALES' },
          { date: today, type: 'EXPENSE', status: 'COMPLETED', amount: 900000, reference_type: 'GOODS_ISSUE_PRODUCT' },
          { date: today, type: 'INCOME', status: 'COMPLETED', amount: 300000, reference_type: 'CUSTOMER_CREDIT_OFFSET' },
        ]),
      };
      const salesRepo = { find: jest.fn().mockResolvedValue([]) };
      const purchaseReturns = { getSupplierPurchaseBalances: jest.fn().mockResolvedValue([]) };
      const cashFlow = new CashFlowService(transRepo, salesRepo as any, purchaseReturns, { getValue: jest.fn() } as any);

      await cashFlow.getCashFlowSummary();
      const chart = await cashFlow.getCashFlowChart(1);
      expect(sqlClauses.filter((c) => c.includes('GOODS_ISSUE') || c.includes('IN (')).length).toBeGreaterThanOrEqual(3);
      const todayPoint = chart.find((p) => p.date === today);
      expect(todayPoint).toMatchObject({ income: 200000, expense: 0, balance: 600000 });
    });

    it('FinanceService.getSummary only counts COMPLETED cash-flow transactions', async () => {
      const txs = [
        { type: 'INCOME', status: 'COMPLETED', amount: 500000, reference_type: 'SALES' },
        { type: 'EXPENSE', status: 'DRAFT', amount: 150000, reference_type: 'SHIPPING' },
        { type: 'EXPENSE', status: 'COMPLETED', amount: 1000000, reference_type: 'GOODS_ISSUE_PRODUCT' },
        { type: 'INCOME', status: 'COMPLETED', amount: 200000, reference_type: 'CUSTOMER_CREDIT_OFFSET' },
        { type: 'EXPENSE', status: 'COMPLETED', amount: 100000, reference_type: 'PURCHASE' },
      ];
      const transRepo: any = {
        createQueryBuilder: aggregateBuilder(txs),
        find: jest.fn(async ({ where }: any) =>
          txs.filter((t) => !where?.status || t.status === where.status),
        ),
      };
      const finance = new FinanceService(
        transRepo,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      expect(await finance.getSummary()).toEqual({
        income: 500000,
        expense: 100000,
        balance: 400000,
      });
    });
  });

  describe('Issue #6: Accounting period sequential lock, reopen guard, and prior-period write block', () => {
    it('blocks reopening earlier period when later period is locked, blocks out-of-order lock, and blocks writes before latest locked period', async () => {
      const periods: AccountingPeriod[] = [
        { id: 1, period_key: '2026-10', year: 2026, month: 10, status: 'OPEN' } as any,
        { id: 2, period_key: '2026-11', year: 2026, month: 11, status: 'LOCKED' } as any,
      ];
      const txs: any[] = [{ id: 1, date: '2026-10-15', type: 'INCOME', status: 'COMPLETED', amount: 200000 }];
      const periodRepo: any = {
        find: jest.fn(async (opts?: any) =>
          periods.filter((p) => !opts?.where?.status || p.status === opts.where.status),
        ),
        findOne: jest.fn(async ({ where }: any) =>
          periods.find((p) => p.period_key === where.period_key) ?? null,
        ),
        create: jest.fn((d: any) => ({ ...d })),
        save: jest.fn(async (p: any) => p),
      };
      const transRepo: any = {
        find: jest.fn(async () => txs),
      };
      const manager: any = {
        getRepository: (entity: any) =>
          entity === AccountingPeriod ? periodRepo : entity === Transaction ? transRepo : null,
      };
      periodRepo.manager = { transaction: jest.fn(async (cb: any) => cb(manager)) };

      const service = new AccountingPeriodService(periodRepo, {} as any, transRepo);

      // 1. Writing into open 2026-10 when 2026-11 is LOCKED -> BLOCKED
      await expect(
        service.assertPeriodOpenForDate('2026-10-15'),
      ).rejects.toThrow(/nằm trước kỳ 2026-11 đã khóa/i);

      // 2. Locking 2026-12 when 2026-10 is OPEN -> BLOCKED
      periods.push({ id: 3, period_key: '2026-12', year: 2026, month: 12, status: 'OPEN' } as any);
      await expect(service.lockPeriod('2026-12', {})).rejects.toThrow(/tuần tự/i);

      // 3. Reopening 2026-10 while 2026-11 is LOCKED -> BLOCKED
      periods[0].status = 'LOCKED';
      await expect(
        service.reopenPeriod('2026-10', { reason: 'Sửa số liệu T10' }),
      ).rejects.toThrow(/kỳ sau \(2026-11\) vẫn đang khóa/i);
    });
  });

  describe('Issue #8: CashAccountsService.remove locks account and blocks deletion when reconciliations exist', () => {
    it('runs inside transaction with pessimistic_write and rejects if AccountingPeriodReconciliation exists', async () => {
      const account = { id: 3, code: 'BANK_VCB', name: 'VCB', type: 'BANK', is_system: false };
      const accountRepo: any = {
        findOne: jest.fn().mockResolvedValue(account),
        delete: jest.fn(),
      };
      const transRepo: any = { count: jest.fn().mockResolvedValue(0) };
      const reconRepo: any = { count: jest.fn().mockResolvedValue(1) };
      const manager: any = {
        getRepository: (entity: any) =>
          entity === CashAccount
            ? accountRepo
            : entity === Transaction
              ? transRepo
              : entity === AccountingPeriodReconciliation
                ? reconRepo
                : null,
      };
      accountRepo.manager = { transaction: jest.fn(async (cb: any) => cb(manager)) };

      const service = new CashAccountsService(accountRepo, transRepo, undefined, undefined, undefined, reconRepo);
      await expect(service.remove(3)).rejects.toThrow(/đối chiếu kỳ kế toán/i);
      expect(accountRepo.findOne).toHaveBeenCalledWith({
        where: { id: 3 },
        lock: { mode: 'pessimistic_write' },
      });
      expect(accountRepo.delete).not.toHaveBeenCalled();
    });
  });

  describe('Issue #9: PurchasingService.updatePayments distributes pooled PO paid_amount without rounding drift', () => {
    it('allocates odd amounts across equal child POs so sum of child paid_amount equals parent paid_amount', async () => {
      const parentPo: any = {
        id: 1,
        po_code: 'PO-POOL-1',
        type: POType.POOLED,
        status: POStatus.ORDERED,
        total_amount: 200,
        paid_amount: 0,
      };
      const child1: any = { id: 2, po_code: 'PO-C1', status: POStatus.ORDERED, total_amount: 100, paid_amount: 0 };
      const child2: any = { id: 3, po_code: 'PO-C2', status: POStatus.ORDERED, total_amount: 100, paid_amount: 0 };
      const byId = new Map<number, any>([
        [1, parentPo],
        [2, child1],
        [3, child2],
      ]);

      const poRepo: any = {
        findOne: jest.fn(async ({ where, relations }: any) => {
          const row = where?.id ? byId.get(where.id) : where?.po_code === 'PO-POOL-1' ? parentPo : null;
          if (!row) return null;
          if (relations?.includes('child_pos')) {
            return { ...row, child_pos: [child1, child2] };
          }
          return row;
        }),
        save: jest.fn(async (row: any) => row),
      };
      const purchasing = Object.assign(Object.create(PurchasingService.prototype), {
        poRepo,
        purchaseReturnsService: { getPurchaseReversalBalance: async (id: number) => ({
          received_payable_amount: byId.get(id).total_amount, returned_payable_amount: 0,
        }) },
      });

      await purchasing.updatePayments([{ id: 1, amount: 101 }], { getRepository: () => poRepo } as any);
      expect(parentPo.paid_amount).toBe(101);
      expect(child1.paid_amount + child2.paid_amount).toBe(101);
    });
  });
});
