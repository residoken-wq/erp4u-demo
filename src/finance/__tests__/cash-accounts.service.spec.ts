import { BadRequestException, ConflictException } from '@nestjs/common';
import { CashAccountsService } from '../cash-accounts.service';
import { CashAccountsController } from '../cash-accounts.controller';
import { PERMISSION_KEY, RBAC_KEY } from '../../auth/permissions.decorator';
import {
  UNCLASSIFIED_ACCOUNT_CODE,
  applyLegacyAccountBackfill,
  buildCashFlowSqlCondition,
  computePeriodBalances,
  isCashFlowReferenceType,
  isCashFlowTransaction,
  maskAccountNumber,
  sanitizeCsvCell,
  summarizeCashFlowTotals,
} from '../cash-account.utils';
import { CashAccountsAndTransactionAccountFk1795318400000 } from '../../database/migrations/1795318400000-CashAccountsAndTransactionAccountFk';

describe('CashAccountsService & Ledger (P0-PKG6 / FIN-002)', () => {
  const unclassifiedAcc = {
    id: 1,
    code: UNCLASSIFIED_ACCOUNT_CODE,
    name: 'Chưa phân loại',
    type: 'UNCLASSIFIED' as const,
    bank_name: null,
    account_number: null,
    account_holder: null,
    initial_balance: 0,
    is_system: true,
    is_active: true,
    is_default: false,
    sort_order: 999,
  };

  const cashAcc = {
    id: 2,
    code: 'CASH_MAIN',
    name: 'Quỹ tiền mặt chính',
    type: 'CASH' as const,
    bank_name: null,
    account_number: null,
    account_holder: null,
    initial_balance: 1000000,
    is_system: false,
    is_active: true,
    is_default: true,
    sort_order: 1,
  };

  const bankAcc = {
    id: 3,
    code: 'BANK_VCB',
    name: 'Vietcombank HCM',
    type: 'BANK' as const,
    bank_name: 'Vietcombank',
    account_number: '0071001234567',
    account_holder: 'CONG TY DEMO',
    initial_balance: 0,
    is_system: false,
    is_active: true,
    is_default: false,
    sort_order: 2,
  };

  function createService(overrides?: {
    accounts?: any[];
    transactions?: any[];
    systemConfig?: Record<string, string>;
  }) {
    const accounts = overrides?.accounts ?? [cashAcc, bankAcc, unclassifiedAcc];
    const transactions = overrides?.transactions ?? [];
    const systemConfig = overrides?.systemConfig ?? {};

    const qbUpdate = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      whereInIds: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    const accountRepo: any = {
      find: jest.fn().mockResolvedValue(accounts),
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.id !== undefined) {
          return accounts.find((a) => a.id === Number(where.id)) ?? null;
        }
        if (where?.code !== undefined) {
          return accounts.find((a) => a.code === where.code) ?? null;
        }
        return null;
      }),
      create: jest.fn((data) => ({ id: 99, ...data })),
      save: jest.fn(async (data) => ({ id: data.id || 99, ...data })),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn(() => qbUpdate),
    };

    const transQb: any = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue(transactions),
    };

    const transRepo: any = {
      find: jest.fn().mockResolvedValue(transactions),
      count: jest.fn().mockResolvedValue(0),
      createQueryBuilder: jest.fn((alias?: string) => (alias ? transQb : qbUpdate)),
    };

    const activityLogRepo: any = {
      create: jest.fn((x) => ({ id: 501, timestamp: new Date(), ...x })),
      save: jest.fn(async (x) => ({ id: 501, ...x })),
      find: jest.fn().mockResolvedValue([]),
    };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity?.name === 'CashAccount') return accountRepo;
        if (entity?.name === 'Transaction') return transRepo;
        if (entity?.name === 'ActivityLog') return activityLogRepo;
        return accountRepo;
      }),
    };

    accountRepo.manager = {
      transaction: jest.fn(async (cb: any) => cb(manager)),
    };
    transRepo.manager = {
      transaction: jest.fn(async (cb: any) => cb(manager)),
    };

    const systemService: any = {
      getValue: jest.fn(async (k: string) => systemConfig[k] ?? ''),
      setValue: jest.fn(async (k: string, v: string) => {
        systemConfig[k] = v;
      }),
    };

    const service = new CashAccountsService(
      accountRepo,
      transRepo,
      activityLogRepo,
      systemService,
    );

    return {
      service,
      accountRepo,
      transRepo,
      activityLogRepo,
      systemService,
      qbUpdate,
    };
  }

  describe('Migration totals invariant & SQL safety', () => {
    it('preserves exact cash-flow income/expense totals before and after backfill while leaving non-cash entries null', () => {
      const legacyRows = [
        { id: 1, type: 'INCOME', status: 'COMPLETED', amount: 1500000, reference_type: null, cash_account_id: null },
        { id: 2, type: 'EXPENSE', status: 'COMPLETED', amount: 450000, reference_type: 'PURCHASE', cash_account_id: null },
        { id: 3, type: 'EXPENSE', status: 'DRAFT', amount: 200000, reference_type: 'SHIPPING', cash_account_id: null },
        { id: 4, type: 'INCOME', status: 'CANCELLED', amount: 100000, reference_type: 'SALES', cash_account_id: null },
        { id: 5, type: 'INCOME', status: 'COMPLETED', amount: 300000, reference_type: 'SALES', cash_account_id: 2 },
        // Non-cash entries must be skipped by backfill and excluded from cash-flow totals
        { id: 6, type: 'EXPENSE', status: 'COMPLETED', amount: 900000, reference_type: 'GOODS_ISSUE_PRODUCT', cash_account_id: null },
        { id: 7, type: 'EXPENSE', status: 'COMPLETED', amount: 650000, reference_type: 'GOODS_ISSUE_NPL', cash_account_id: null },
        { id: 8, type: 'EXPENSE', status: 'COMPLETED', amount: 120000, reference_type: 'PURCHASE_RETURN_DEBT_OFFSET', cash_account_id: null },
      ];

      const beforeTotals = summarizeCashFlowTotals(legacyRows);
      const migratedRows = applyLegacyAccountBackfill(legacyRows, unclassifiedAcc.id);
      const afterTotals = summarizeCashFlowTotals(migratedRows);

      expect(afterTotals).toEqual(beforeTotals);
      // Only rows 1..5 are cash-flow; completed cash-flow income = 1,800,000, completed cash-flow expense = 450,000
      expect(beforeTotals.count).toBe(5);
      expect(beforeTotals.completedIncome).toBe(1800000);
      expect(beforeTotals.completedExpense).toBe(450000);

      expect(migratedRows.filter((r) => r.cash_account_id === unclassifiedAcc.id).map((r) => r.id)).toEqual([1, 2, 3, 4]);
      expect(migratedRows.find((r) => r.id === 5)?.cash_account_id).toBe(2);
      expect(migratedRows.find((r) => r.id === 6)?.cash_account_id).toBeNull();
      expect(migratedRows.find((r) => r.id === 7)?.cash_account_id).toBeNull();
      expect(migratedRows.find((r) => r.id === 8)?.cash_account_id).toBeNull();
    });

    it('migration SQL seeds UNCLASSIFIED, backfills only cash-flow NULL rows, and avoids "public". schema prefix', async () => {
      const executedSql: string[] = [];
      const mockRunner: any = {
        query: jest.fn(async (sql: string) => {
          executedSql.push(sql);
          return [];
        }),
      };

      const migration = new CashAccountsAndTransactionAccountFk1795318400000();
      await migration.up(mockRunner);

      expect(executedSql.some((s) => s.includes("'UNCLASSIFIED'"))).toBe(true);
      const backfillSql = executedSql.find(
        (s) => s.includes('UPDATE "transactions"') && s.includes('WHERE "cash_account_id" IS NULL'),
      );
      expect(backfillSql).toBeDefined();
      expect(backfillSql).toContain(buildCashFlowSqlCondition('"reference_type"'));
      expect(backfillSql).not.toContain('GOODS_ISSUE_PRODUCT');
      expect(backfillSql).not.toContain('GOODS_ISSUE_NPL');
      expect(executedSql.some((s) => s.includes('"public".'))).toBe(false);
    });

    it('classifies manual & payment reference types as cash flow and defaults unknown/COGS/offset types to non-cash', () => {
      expect(isCashFlowReferenceType(null)).toBe(true);
      expect(isCashFlowReferenceType(undefined)).toBe(true);
      expect(isCashFlowReferenceType('')).toBe(true);
      expect(isCashFlowReferenceType('SALES')).toBe(true);
      expect(isCashFlowReferenceType('POS_SHIFT_CASH_IN')).toBe(true);
      expect(isCashFlowReferenceType('POS_SHIFT_CASH_OUT')).toBe(true);
      expect(isCashFlowReferenceType('POS_SHIFT_ADJUSTMENT')).toBe(true);
      expect(isCashFlowReferenceType('sales_refund')).toBe(true);
      expect(isCashFlowReferenceType('PURCHASE')).toBe(true);
      expect(isCashFlowReferenceType('BULK_PURCHASE')).toBe(true);
      expect(isCashFlowReferenceType('PAYSLIP')).toBe(true);
      expect(isCashFlowReferenceType('SHIPPING')).toBe(true);

      expect(isCashFlowReferenceType('GOODS_ISSUE_PRODUCT')).toBe(false);
      expect(isCashFlowReferenceType('GOODS_ISSUE_NPL')).toBe(false);
      expect(isCashFlowReferenceType('SALES_RETURN_COGS_REVERSAL')).toBe(false);
      expect(isCashFlowReferenceType('PURCHASE_RETURN_DEBT_OFFSET')).toBe(false);
      expect(isCashFlowReferenceType('GOODS_RETURN_NPL')).toBe(false);
      expect(isCashFlowReferenceType('CUSTOMER_CREDIT')).toBe(false);
      expect(isCashFlowReferenceType('UNKNOWN_FUTURE_AUTO_TYPE')).toBe(false);
      expect(isCashFlowTransaction({ reference_type: 'GOODS_ISSUE_PRODUCT' })).toBe(false);
      expect(isCashFlowTransaction({ reference_type: null })).toBe(true);
    });
  });

  describe('Catalog masking & protections', () => {
    it('masks bank account numbers in list responses and never leaks raw account_number', async () => {
      expect(maskAccountNumber('0071001234567')).toBe('********4567');
      expect(maskAccountNumber('1234')).toBe('****');
      expect(maskAccountNumber(null)).toBeNull();

      const { service } = createService();
      const list = await service.findAll({ includeInactive: true, includeSystem: true });
      const bank = list.find((a) => a.code === 'BANK_VCB') as any;

      expect(bank).toBeDefined();
      expect(bank.account_number_masked).toBe('********4567');
      expect(bank.has_account_number).toBe(true);
      expect(bank.account_number).toBeUndefined();
    });

    it('does not overwrite stored account_number when updating with masked or empty string', async () => {
      const { service, accountRepo } = createService();
      await service.update(bankAcc.id, {
        name: 'Vietcombank HCM - Updated',
        account_number: '********4567',
      });
      expect(accountRepo.update).toHaveBeenCalledWith(
        bankAcc.id,
        expect.objectContaining({
          name: 'Vietcombank HCM - Updated',
          account_number: '0071001234567',
        }),
      );
    });

    it('protects system account, code immutability, default deactivation, and referenced deletion', async () => {
      const { service, transRepo } = createService();

      await expect(
        service.create({ code: 'UNCLASSIFIED', name: 'Fake', type: 'CASH' }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.create({ code: 'CASH_MAIN', name: 'Dup', type: 'CASH' }),
      ).rejects.toThrow(ConflictException);

      await expect(
        service.update(unclassifiedAcc.id, { is_active: false }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.update(cashAcc.id, { code: 'OTHER_CODE' }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.update(cashAcc.id, { is_active: false }),
      ).rejects.toThrow(BadRequestException);

      await expect(service.remove(unclassifiedAcc.id)).rejects.toThrow(
        BadRequestException,
      );

      transRepo.count.mockResolvedValueOnce(3);
      await expect(service.remove(bankAcc.id)).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('Ledger opening/closing balances & negative balance support', () => {
    it('computes opening balance + inflow - outflow = closing balance using COMPLETED transactions only', async () => {
      const txs = [
        // Prior to 2026-12-01
        { id: 1, date: '2026-11-15', type: 'INCOME', status: 'COMPLETED', amount: 500000, cash_account_id: 2 },
        { id: 2, date: '2026-11-20', type: 'EXPENSE', status: 'COMPLETED', amount: 200000, cash_account_id: 2 },
        { id: 3, date: '2026-11-25', type: 'EXPENSE', status: 'DRAFT', amount: 999999, cash_account_id: 2 },
        // Inside 2026-12
        { id: 4, date: '2026-12-02', type: 'INCOME', status: 'COMPLETED', amount: 400000, cash_account_id: 2 },
        { id: 5, date: '2026-12-05', type: 'EXPENSE', status: 'COMPLETED', amount: 150000, cash_account_id: 2 },
        { id: 6, date: '2026-12-06', type: 'EXPENSE', status: 'DRAFT', amount: 300000, cash_account_id: 2 },
        { id: 7, date: '2026-12-07', type: 'INCOME', status: 'CANCELLED', amount: 800000, cash_account_id: 2 },
        // After period
        { id: 8, date: '2027-01-02', type: 'INCOME', status: 'COMPLETED', amount: 700000, cash_account_id: 2 },
      ];

      const { service } = createService({ transactions: txs });
      const ledger = await service.getLedger({
        accountId: 2,
        dateFrom: '2026-12-01',
        dateTo: '2026-12-31',
      });

      const acc = ledger.accounts[0];
      // initial_balance (1,000,000) + prior net (500,000 - 200,000) = 1,300,000
      expect(acc.opening_balance).toBe(1300000);
      expect(acc.inflow).toBe(400000);
      expect(acc.outflow).toBe(150000);
      expect(acc.closing_balance).toBe(1550000);
      expect(acc.opening_balance + acc.inflow - acc.outflow).toBe(acc.closing_balance);
      expect(acc.draft_outflow).toBe(300000);
      expect(ledger.transactions).toHaveLength(2);
      expect(ledger.transactions[0].running_balance).toBe(1700000);
      expect(ledger.transactions[1].running_balance).toBe(1550000);
    });

    it('supports periods with negative opening and negative closing balances accurately', async () => {
      const negativeTransactions = [
        { id: 10, date: '2026-11-10', type: 'EXPENSE', status: 'COMPLETED', amount: 500000, cash_account_id: 3 },
        { id: 11, date: '2026-12-03', type: 'INCOME', status: 'COMPLETED', amount: 100000, cash_account_id: 3 },
        { id: 12, date: '2026-12-10', type: 'EXPENSE', status: 'COMPLETED', amount: 350000, cash_account_id: 3 },
      ];

      const direct = computePeriodBalances(
        0,
        negativeTransactions,
        '2026-12-01',
        '2026-12-31',
      );
      expect(direct.opening_balance).toBe(-500000);
      expect(direct.inflow).toBe(100000);
      expect(direct.outflow).toBe(350000);
      expect(direct.net_change).toBe(-250000);
      expect(direct.closing_balance).toBe(-750000);

      const { service } = createService({ transactions: negativeTransactions });
      const ledger = await service.getLedger({
        accountId: 3,
        month: '2026-12',
      });
      expect(ledger.totals.opening_balance).toBe(-500000);
      expect(ledger.totals.closing_balance).toBe(-750000);
      expect(ledger.transactions[0].running_balance).toBe(-400000);
      expect(ledger.transactions[1].running_balance).toBe(-750000);
    });

    it('exports masked account numbers, neutralized text and numeric balances', async () => {
      expect(sanitizeCsvCell(-1500000)).toBe('-1500000');
      expect(sanitizeCsvCell('-1500000')).toBe("'-1500000");
      const txs = [
        {
          id: 21,
          date: '2026-12-03',
          type: 'EXPENSE',
          status: 'COMPLETED',
          amount: 1500000,
          description: '+Ghi chú',
          partner_name: 'Khách hàng Demo 01',
          reference_code: 'SO-001',
          cash_account_id: 3,
        },
      ];
      const { service } = createService({ transactions: txs });
      const { csv, filename } = await service.exportLedgerCsv({
        accountId: 3,
        month: '2026-12',
      });
      expect(filename).toBe('so-quy-tk-3-2026-12.csv');
      expect(csv.startsWith('\uFEFF')).toBe(true);
      expect(csv).toContain('********4567');
      expect(csv).not.toContain('0071001234567');
      expect(csv).toContain("'+Ghi chú");
      expect(csv).toContain(',0,1500000,-1500000\r\n');
    });

    it('excludes non-cash entries (COGS, NPL, reversals, debt offsets) from ledger balances and transactions even if cash_account_id is null or set', async () => {
      const txs = [
        // Real cash-flow manual receipt & expense on cashAcc (id: 2)
        { id: 31, date: '2026-12-02', type: 'INCOME', status: 'COMPLETED', amount: 500000, reference_type: null, cash_account_id: 2 },
        { id: 32, date: '2026-12-03', type: 'EXPENSE', status: 'COMPLETED', amount: 120000, reference_type: 'PAYSLIP', cash_account_id: 2 },
        // Non-cash COGS / NPL / offset rows (both null and mistakenly assigned cash_account_id)
        { id: 33, date: '2026-12-01', type: 'EXPENSE', status: 'COMPLETED', amount: 900000, reference_type: 'GOODS_ISSUE_PRODUCT', cash_account_id: null },
        { id: 34, date: '2026-12-04', type: 'EXPENSE', status: 'COMPLETED', amount: 750000, reference_type: 'GOODS_ISSUE_NPL', cash_account_id: 2 },
        { id: 35, date: '2026-12-05', type: 'INCOME', status: 'COMPLETED', amount: 300000, reference_type: 'SALES_RETURN_COGS_REVERSAL', cash_account_id: null },
        { id: 36, date: '2026-12-06', type: 'INCOME', status: 'COMPLETED', amount: 200000, reference_type: 'PURCHASE_RETURN_DEBT_OFFSET', cash_account_id: null },
        { id: 37, date: '2026-12-07', type: 'INCOME', status: 'COMPLETED', amount: 150000, reference_type: 'GOODS_RETURN_NPL', cash_account_id: null },
      ];

      const { service } = createService({ transactions: txs });
      const ledger = await service.getLedger({
        dateFrom: '2026-12-01',
        dateTo: '2026-12-31',
      });

      const cashSummary = ledger.accounts.find((a: any) => a.account_id === 2)!;
      const unclassifiedSummary = ledger.accounts.find((a: any) => a.account_id === 1)!;

      // cashAcc initial_balance = 1,000,000 + 500,000 - 120,000 = 1,380,000 (NPL 750,000 ignored)
      expect(cashSummary.inflow).toBe(500000);
      expect(cashSummary.outflow).toBe(120000);
      expect(cashSummary.closing_balance).toBe(1380000);
      // Unclassified does NOT absorb null-account COGS/offset rows
      expect(unclassifiedSummary.inflow).toBe(0);
      expect(unclassifiedSummary.outflow).toBe(0);
      expect(unclassifiedSummary.transaction_count).toBe(0);

      expect(ledger.totals.inflow).toBe(500000);
      expect(ledger.totals.outflow).toBe(120000);
      expect(ledger.transactions.map((t: any) => t.id)).toEqual([31, 32]);
    });
  });

  describe('Bulk allocation with audit & S2 preservation', () => {
    it('allocates unclassified transactions (including accounted S2 rows) to real account and records ActivityLog', async () => {
      const unclassifiedRows = [
        {
          id: 101,
          date: '2026-11-01',
          type: 'INCOME',
          status: 'COMPLETED',
          amount: 1200000,
          is_accounting: true,
          cash_account_id: unclassifiedAcc.id,
        },
        {
          id: 102,
          date: '2026-11-02',
          type: 'EXPENSE',
          status: 'COMPLETED',
          amount: 300000,
          is_accounting: false,
          cash_account_id: null,
        },
      ];

      const { service, transRepo, activityLogRepo, qbUpdate } = createService({
        transactions: unclassifiedRows,
      });

      const res = await service.allocateTransactions(
        {
          transactionIds: [101, 102],
          targetAccountId: bankAcc.id,
          note: 'Đối chiếu sao kê T11',
        },
        { id: 7, username: 'ketoan01', full_name: 'Kế Toán Demo' },
      );

      expect(res.allocated_count).toBe(2);
      expect(res.target_account?.id).toBe(bankAcc.id);
      expect(res.target_account?.account_number_masked).toBe('********4567');
      expect(qbUpdate.set).toHaveBeenCalledWith({ cash_account_id: bankAcc.id });
      expect(qbUpdate.whereInIds).toHaveBeenCalledWith([101, 102]);
      expect(activityLogRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          module: 'FINANCE',
          action: 'ALLOCATE_CASH_ACCOUNT',
          user_id: 7,
          username: 'ketoan01',
          details: expect.objectContaining({
            target_account_id: bankAcc.id,
            note: 'Đối chiếu sao kê T11',
            count: 2,
          }),
        }),
      );
      expect(transRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
      );
    });

    it('rejects allocating into UNCLASSIFIED, inactive accounts, or already-classified transactions', async () => {
      const mixedRows = [
        { id: 201, type: 'INCOME', amount: 100, cash_account_id: cashAcc.id },
      ];
      const { service, activityLogRepo } = createService({
        accounts: [
          cashAcc,
          { ...bankAcc, is_active: false },
          unclassifiedAcc,
        ],
        transactions: mixedRows,
      });

      await expect(
        service.allocateTransactions({
          transactionIds: [201],
          targetAccountId: unclassifiedAcc.id,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.allocateTransactions({
          transactionIds: [201],
          targetAccountId: bankAcc.id,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.allocateTransactions({
          transactionIds: [201],
          targetAccountId: cashAcc.id,
        }),
      ).rejects.toThrow(BadRequestException);

      expect(activityLogRepo.save).not.toHaveBeenCalled();
    });

    it('counts the same unclassified cash flows without loading rows', async () => {
      const rows = [
        { id: 1, cash_account_id: null, reference_type: null },
        { id: 2, cash_account_id: unclassifiedAcc.id, reference_type: null },
        { id: 3, cash_account_id: cashAcc.id, reference_type: null },
        { id: 4, cash_account_id: null, reference_type: 'GOODS_ISSUE_PRODUCT' },
      ];
      const { service, transRepo } = createService();
      const qb = transRepo.createQueryBuilder('t');
      let matches = rows;
      qb.where.mockImplementation((sql: string, params: { unclassifiedId: number }) => {
        expect(sql).toBe('(t.cash_account_id IS NULL OR t.cash_account_id = :unclassifiedId)');
        matches = rows.filter(row =>
          row.cash_account_id === null || row.cash_account_id === params.unclassifiedId,
        );
        return qb;
      });
      qb.andWhere.mockImplementation((sql: string) => {
        expect(sql).toBe(buildCashFlowSqlCondition('t.reference_type'));
        matches = matches.filter(row => isCashFlowReferenceType(row.reference_type));
        return qb;
      });
      qb.getMany.mockImplementation(async () => matches);
      qb.getCount = jest.fn(async () => matches.length);
      const scope = { requireAll: jest.fn() };
      const controller = new CashAccountsController(service, scope as any);
      const req = { user: { id: 42 } };
      const load = (flag?: string) =>
        controller.getUnclassified(undefined, undefined, undefined, undefined, req, flag);

      const count = await load('1');
      expect(qb.getCount).toHaveBeenCalledTimes(1);
      expect(qb.getMany).not.toHaveBeenCalled();
      expect(qb.leftJoinAndSelect).not.toHaveBeenCalled();
      expect(qb.orderBy).not.toHaveBeenCalled();
      const full = await load();
      expect(full).toMatchObject({ total: 2, items: [{ id: 1 }, { id: 2 }] });
      expect(count).toEqual({ total: full.total });
      expect(scope.requireAll.mock.calls).toEqual([[req.user], [req.user]]);
      expect(Reflect.getMetadata(RBAC_KEY, controller.getUnclassified)).toEqual({
        tier: 'PERM', any: [{ module: 'FINANCE', action: 'view' }],
      });
      expect(Reflect.getMetadata(PERMISSION_KEY, controller.getUnclassified)).toEqual({
        moduleCode: 'FINANCE', action: 'can_view',
      });
    });

    it('excludes non-cash entries from unclassified query and rejects allocating non-cash entries', async () => {
      const cogsRow = [
        { id: 301, type: 'EXPENSE', amount: 400000, reference_type: 'GOODS_ISSUE_PRODUCT', cash_account_id: null },
      ];
      const { service, transRepo, activityLogRepo } = createService({
        transactions: cogsRow,
      });

      await service.getUnclassifiedTransactions();
      const qb = transRepo.createQueryBuilder('t');
      expect(qb.andWhere).toHaveBeenCalledWith(buildCashFlowSqlCondition('t.reference_type'));

      await expect(
        service.allocateTransactions({
          transactionIds: [301],
          targetAccountId: bankAcc.id,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(activityLogRepo.save).not.toHaveBeenCalled();
    });
  });
});
