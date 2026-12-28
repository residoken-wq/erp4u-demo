jest.mock('../../inventory/inventory-lock.helper', () =>
  require('../../inventory/__tests__/mock-warehouse-locks').mockWarehouseLockQueries(),
);

import { BadRequestException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FinanceService } from '../finance.service';
import { CashAccountsService } from '../cash-accounts.service';
import { AccountingPeriodService } from '../accounting-periods.service';
import { AccountingPeriodsController } from '../accounting-periods.controller';
import { Transaction } from '../transaction.entity';
import { CashAccount } from '../entities/cash-account.entity';
import { AccountingPeriod } from '../entities/accounting-period.entity';
import { AccountingPeriodReconciliation } from '../entities/accounting-period-reconciliation.entity';
import { Customer } from '../../customers/customer.entity';
import { CustomerCredit } from '../../customers/customer-credit.entity';
import { SalesOrder, SalesOrderStatus, PaymentStatus } from '../../sales/sales-order.entity';
import { SalesOrderItem } from '../../sales/sales-order-item.entity';
import { SalesDelivery } from '../../sales/sales-delivery.entity';
import { SalesService } from '../../sales/sales.service';
import { InventoryService } from '../../inventory/inventory.service';
import { InventoryStock } from '../../inventory/inventory-stock.entity';
import { Product } from '../../products/product.entity';
import { ActivityLog } from '../../system/entities/activity-log.entity';
import { RBAC_KEY, PERMISSION_KEY } from '../../auth/permissions.decorator';
import { UNCLASSIFIED_ACCOUNT_CODE } from '../cash-account.utils';

describe('FIN-022: Accounting Period Reconciliation, Lock, Reopen & All Write Paths (P0-PKG8)', () => {
  function setupPeriodEnv(options?: { lockNov?: boolean; lockDec?: boolean }) {
    let nextTxId = 200;
    let nextPeriodId = 10;
    let nextReconId = 50;
    let nextAuditId = 800;

    const accounts: CashAccount[] = [
      { id: 1, code: UNCLASSIFIED_ACCOUNT_CODE, name: 'Chưa phân loại', type: 'UNCLASSIFIED', is_system: true, is_active: true, is_default: false, initial_balance: 0 } as any,
      { id: 2, code: 'CASH_MAIN', name: 'Quỹ tiền mặt', type: 'CASH', is_system: false, is_active: true, is_default: true, initial_balance: 1000000 } as any,
    ];

    const transactions: Transaction[] = [
      {
        id: 1,
        date: '2026-11-10',
        type: 'INCOME',
        status: 'COMPLETED',
        amount: 500000,
        cash_account_id: 2,
        reference_type: 'SALES',
        reference_code: 'SO-NOV-1',
        is_accounting: false,
      } as any,
      {
        id: 2,
        date: '2026-11-20',
        type: 'EXPENSE',
        status: 'DRAFT',
        amount: 80000,
        cash_account_id: 2,
        reference_type: 'SHIPPING',
        reference_code: 'PXK-NOV-1',
        is_accounting: false,
      } as any,
      {
        id: 3,
        date: '2026-11-25',
        type: 'EXPENSE',
        status: 'COMPLETED',
        amount: 100000,
        cash_account_id: 1, // UNCLASSIFIED
        reference_type: null as any,
        is_accounting: false,
      } as any,
      {
        id: 4,
        date: '2026-12-05',
        type: 'EXPENSE',
        status: 'COMPLETED',
        amount: 250000,
        cash_account_id: 2,
        reference_type: null as any,
        reference_code: null as any,
        is_accounting: false,
      } as any,
    ];

    const periods: AccountingPeriod[] = [
      {
        id: 1,
        period_key: '2026-11',
        year: 2026,
        month: 11,
        status: options?.lockNov ? 'LOCKED' : 'OPEN',
        locked_at: options?.lockNov ? new Date('2026-12-01T00:00:00Z') : null,
        locked_by: options?.lockNov ? 'admin' : null,
      } as any,
      {
        id: 2,
        period_key: '2026-12',
        year: 2026,
        month: 12,
        status: options?.lockDec ? 'LOCKED' : 'OPEN',
        locked_at: options?.lockDec ? new Date('2026-12-02T00:00:00Z') : null,
        locked_by: options?.lockDec ? 'admin' : null,
      } as any,
    ];
    const recons: AccountingPeriodReconciliation[] = [];
    const audits: any[] = [];
    const orders: SalesOrder[] = [
      { id: 10, order_code: 'SO-NOV-1', customer_id: 1, status: SalesOrderStatus.DELIVERED, total_amount: 1000000, paid_amount: 500000, payment_status: PaymentStatus.PARTIAL_PAID } as any,
      { id: 11, order_code: 'SO-DEC-1', customer_id: 1, status: SalesOrderStatus.DELIVERED, total_amount: 1000000, paid_amount: 250000, payment_status: PaymentStatus.PARTIAL_PAID } as any,
    ];
    const deliveries: any[] = [
      {
        id: 50,
        code: 'PXK-NOV-50',
        order_id: 10,
        status: 'PENDING_EXPORT',
        shipping_cost: 60000,
        delivery_date: '2026-11-18',
        shipping_carrier: 'GHTK',
        sales_order: orders[0],
        items: [{ sku: 'SKU-1', quantity: 2 }],
      },
    ];
    const customers: Customer[] = [
      { id: 1, code: 'KH-1', name: 'Khách hàng Demo 01', credit_balance: 300000 } as any,
    ];
    const credits: CustomerCredit[] = [];

    const matchWhere = (row: any, where: any): boolean => {
      if (!where) return true;
      if (Array.isArray(where)) return where.some((w) => matchWhere(row, w));
      for (const [k, v] of Object.entries(where)) {
        if (v && typeof v === 'object' && '_type' in v) {
          if ((v as any)._type === 'in' && Array.isArray((v as any)._value)) {
            if (!(v as any)._value.includes(row[k])) return false;
          }
          continue;
        }
        if (row[k] !== v) return false;
      }
      return true;
    };

    const transRepo: any = {
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => {
        if (!d.id) {
          d.id = nextTxId++;
          transactions.push(d);
        } else {
          const idx = transactions.findIndex((t) => t.id === d.id);
          if (idx >= 0) transactions[idx] = d;
          else transactions.push(d);
        }
        return d;
      }),
      update: jest.fn(async (criteria: any, changes: any) => {
        const id = typeof criteria === 'number' ? criteria : criteria?.id;
        const row = transactions.find((t) => t.id === id);
        if (row) Object.assign(row, changes);
        return { affected: row ? 1 : 0 };
      }),
      delete: jest.fn(async (id: number) => {
        const idx = transactions.findIndex((t) => t.id === id);
        if (idx >= 0) transactions.splice(idx, 1);
        return { affected: idx >= 0 ? 1 : 0 };
      }),
      find: jest.fn(async (opts?: any) => {
        if (!opts?.where) return [...transactions];
        return transactions.filter((t) => matchWhere(t, opts.where));
      }),
      findOne: jest.fn(async ({ where }: any) => transactions.find((t) => matchWhere(t, where)) ?? null),
      createQueryBuilder: jest.fn(() => {
        let rows = [...transactions];
        const qb: any = {
          leftJoinAndSelect: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          addOrderBy: jest.fn().mockReturnThis(),
          update: jest.fn().mockReturnThis(),
          set: jest.fn((vals: any) => {
            qb._set = vals;
            return qb;
          }),
          whereInIds: jest.fn((ids: number[]) => {
            qb._ids = ids;
            return qb;
          }),
          execute: jest.fn(async () => {
            for (const id of qb._ids || []) {
              const row = transactions.find((t) => t.id === id);
              if (row && qb._set) Object.assign(row, qb._set);
            }
            return { affected: (qb._ids || []).length };
          }),
          getMany: jest.fn(async () => rows),
        };
        return qb;
      }),
    };

    const accountRepo: any = {
      find: jest.fn(async () => accounts),
      findOne: jest.fn(async ({ where }: any) => accounts.find((a) => matchWhere(a, where)) ?? null),
    };

    const periodRepo: any = {
      find: jest.fn(async (options?: any) => periods
        .filter(period => !options?.where?.status || matchWhere(period, options.where))
        .filter(period => !options?.where?.period_key?.value || period.period_key <= options.where.period_key.value)
        .sort((a, b) => b.period_key.localeCompare(a.period_key))),
      findOne: jest.fn(async ({ where }: any) => periods.find((p) => matchWhere(p, where)) ?? null),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (p) => {
        if (!p.id) {
          p.id = nextPeriodId++;
          periods.push(p);
        } else {
          const idx = periods.findIndex((x) => x.id === p.id);
          if (idx >= 0) periods[idx] = p;
          else periods.push(p);
        }
        return p;
      }),
    };

    const reconRepo: any = {
      find: jest.fn(async ({ where }: any) => recons.filter((r) => matchWhere(r, where))),
      findOne: jest.fn(async ({ where }: any) => recons.find((r) => matchWhere(r, where)) ?? null),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (r) => {
        if (!r.id) {
          r.id = nextReconId++;
          recons.push(r);
        } else {
          const idx = recons.findIndex((x) => x.id === r.id);
          if (idx >= 0) recons[idx] = r;
          else recons.push(r);
        }
        return r;
      }),
      createQueryBuilder: jest.fn(() => ({
        innerJoin: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([]),
      })),
    };

    const auditRepo: any = {
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => {
        d.id = nextAuditId++;
        d.timestamp = new Date();
        audits.push(d);
        return d;
      }),
      find: jest.fn(async ({ where }: any) => audits.filter((a) => matchWhere(a, where))),
    };

    const orderRepo: any = {
      findOne: jest.fn(async ({ where }: any) => {
        if (Array.isArray(where) && where.some(condition => condition.payment_note)) return null;
        return orders.find((o) => matchWhere(o, where)) ?? null;
      }),
      create: jest.fn((d) => ({ id: 99, ...d })),
      save: jest.fn(async (o) => o),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      })),
    };

    const deliveryRepo: any = {
      findOne: jest.fn(async ({ where }: any) => deliveries.find((d) => matchWhere(d, where)) ?? null),
      find: jest.fn(async () => deliveries),
      findOneOrFail: jest.fn(async ({ where }: any) => deliveries.find((d) => matchWhere(d, where))),
      update: jest.fn(async () => ({ affected: 1 })),
    };

    const customerRepo: any = {
      findOne: jest.fn(async ({ where }: any) => customers.find((c) => matchWhere(c, where)) ?? null),
      save: jest.fn(async (c) => c),
    };

    const creditRepo: any = {
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => {
        d.id = 777;
        credits.push(d);
        return d;
      }),
      find: jest.fn(async () => credits),
      findOne: jest.fn(async () => null),
    };

    const catRepo: any = {
      findOne: jest.fn().mockResolvedValue({ id: 5, name: 'Chi phí Vận chuyển & Logistics', type: 'EXPENSE' }),
    };

    const purchasingService: any = {
      getPOByCode: jest.fn().mockResolvedValue({ id: 30, po_code: 'PO-001', supplier_id: 8, supplier: { name: 'NCC Demo' }, status: 'ORDERED' }),
      getPOById: jest.fn().mockResolvedValue({ id: 30, po_code: 'PO-001', status: 'ORDERED' }),
      updatePayment: jest.fn(),
      updatePaymentById: jest.fn(),
    };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === Transaction) return transRepo;
        if (entity === CashAccount) return accountRepo;
        if (entity === AccountingPeriod) return periodRepo;
        if (entity === AccountingPeriodReconciliation) return reconRepo;
        if (entity === ActivityLog) return auditRepo;
        if (entity === SalesOrder || entity === 'SalesOrder') return orderRepo;
        if (entity === SalesDelivery) return deliveryRepo;
        if (entity === Customer) return customerRepo;
        if (entity === CustomerCredit) return creditRepo;
        if (entity === SalesOrderItem) return { find: jest.fn().mockResolvedValue([{ sku: 'SKU-1', quantity: 2 }]), create: jest.fn((x) => x), save: jest.fn() };
        if (entity === Product) return { findOne: jest.fn().mockResolvedValue({ id: 11, cost_price: 100000 }), createQueryBuilder: jest.fn(() => ({ update: jest.fn().mockReturnThis(), set: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(), setParameter: jest.fn().mockReturnThis(), execute: jest.fn() })) };
        if (entity === InventoryStock) return { findOne: jest.fn().mockResolvedValue({ quantity: 50 }) };
        return null;
      }),
    };

    transRepo.manager = { transaction: jest.fn(async (cb: any) => cb(manager)) };
    periodRepo.manager = { transaction: jest.fn(async (cb: any) => cb(manager)) };

    const systemService: any = {
      getValue: jest.fn(async (key?: string) => (key === 'POS_SHIFT_REQUIRED' ? 'false' : '2')),
      setValue: jest.fn(),
      logAction: jest.fn(),
    };

    const periodService = new AccountingPeriodService(
      periodRepo,
      reconRepo,
      transRepo,
      undefined as any,
      auditRepo,
    );
    const cashAccountsService = new CashAccountsService(
      accountRepo,
      transRepo,
      auditRepo,
      systemService,
      periodService,
    );
    (periodService as any).cashAccountsService = cashAccountsService;

    const financeService = new FinanceService(
      transRepo,
      catRepo,
      orderRepo,
      deliveryRepo,
      purchasingService,
      { findAll: jest.fn().mockResolvedValue([]) } as any,
      {} as any,
      cashAccountsService,
      periodService,
      customerRepo,
      creditRepo,
      auditRepo,
    );

    const salesService = new SalesService(
      orderRepo,
      { create: jest.fn((x) => x), save: jest.fn(async (x) => x) } as any,
      {} as any,
      deliveryRepo,
      { delete: jest.fn() } as any,
      { findOne: jest.fn().mockResolvedValue({ id: 1, items: [] }), save: jest.fn() } as any,
      { find: jest.fn().mockResolvedValue([]) } as any,
      systemService,
      transRepo,
      {} as any,
      {} as any,
      {} as any,
      { delete: jest.fn() } as any,
      {} as any,
      customerRepo,
      { findOne: jest.fn().mockResolvedValue({ id: 11, sku: 'SKU-1', name: 'SP 1', base_price: 50000, product_type: 'STANDARD' }), getComboComponents: jest.fn().mockResolvedValue([]) } as any,
      { adjustStock: jest.fn().mockResolvedValue({}), getStockQuantity: jest.fn().mockResolvedValue(100) } as any,
      {} as any,
      { create: jest.fn() } as any,
      { createSOProject: jest.fn(), cancelSOProject: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      undefined,
      undefined,
      undefined,
      { hasAny: jest.fn().mockResolvedValue(true) } as any,
      { transaction: jest.fn(async (cb: any) => cb(manager)) } as any,
      financeService,
    );

    const inventoryService = new InventoryService(
      {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
      { ...deliveryRepo, manager: { transaction: jest.fn(async (cb: any) => cb(manager)) } } as any,
      {} as any, {} as any, {} as any, {} as any, {} as any,
      financeService,
      {} as any,
    );
    jest.spyOn(inventoryService, 'adjustStock').mockResolvedValue(null as any);

    return {
      periodService,
      cashAccountsService,
      financeService,
      salesService,
      inventoryService,
      purchasingService,
      transactions,
      periods,
      accounts,
      audits,
    };
  }

  it('keeps the locked ledger and next opening balance after a historical edit', async () => {
    const { periodService, cashAccountsService, accounts, transactions } = setupPeriodEnv();
    await cashAccountsService.allocateTransactions({ transactionIds: [3], targetAccountId: 2 });
    await periodService.saveReconciliation('2026-11', {
      items: [{ cash_account_id: 2, actual_closing_balance: 1400000 }],
    });
    await periodService.lockPeriod('2026-11', {});
    accounts[1].initial_balance += 100000;
    transactions.push({
      id: 90, type: 'INCOME', status: 'COMPLETED', amount: 100000, date: '2026-10-01', cash_account_id: 2,
    } as Transaction);
    const frozen = await periodService.getPeriodDetail('2026-11');
    expect(frozen.accounts.find(account => account.cash_account_id === 2)).toMatchObject({
      book_opening_balance: 1000000, book_closing_balance: 1400000, difference_amount: 0,
    });
    expect(frozen.totals.closing_balance).toBe(1400000);
    expect((await cashAccountsService.getLedger({ month: '2026-12' })).totals.opening_balance).toBe(1400000);
  });

  it('blocks period lock when unclassified cash transactions, missing actuals, or balance discrepancies exist, then locks cleanly when reconciled and allows reopen with reason + audit', async () => {
    const { periodService, cashAccountsService, transactions, periods, audits } = setupPeriodEnv();

    // 1. Fails due to unclassified cash-flow tx #3 in 2026-11
    await expect(periodService.lockPeriod('2026-11', { note: 'Test' }, { id: 1, username: 'acc1' }))
      .rejects.toThrow(/chưa phân loại/i);

    // Allocate tx #3 to CASH_MAIN (id: 2)
    await cashAccountsService.allocateTransactions(
      { transactionIds: [3], targetAccountId: 2 },
      { id: 1, username: 'acc1' },
    );
    // Now CASH_MAIN closing in 2026-11 = 1,000,000 + 500,000 - 100,000 = 1,400,000

    // 2. Fails because actual_closing_balance hasn't been entered yet
    await expect(periodService.lockPeriod('2026-11', {}, { id: 1, username: 'acc1' }))
      .rejects.toThrow(/chưa nhập số kiểm thực tế/i);

    // 3. Save reconciliation with discrepancy (1,350,000 != 1,400,000) -> lock MUST be blocked
    await periodService.saveReconciliation(
      '2026-11',
      { items: [{ cash_account_id: 2, actual_closing_balance: 1350000, note: 'Lệch 50k' }] },
      { id: 1, username: 'acc1' },
    );
    await expect(periodService.lockPeriod('2026-11', {}, { id: 1, username: 'acc1' }))
      .rejects.toThrow(/chênh lệch/i);

    // 4. Fix reconciliation to match 1,400,000 -> lock succeeds!
    await periodService.saveReconciliation(
      '2026-11',
      { items: [{ cash_account_id: 2, actual_closing_balance: 1400000, note: 'Khớp sổ' }] },
      { id: 1, username: 'acc1' },
    );
    const locked = await periodService.lockPeriod('2026-11', { note: 'Chốt T11' }, { id: 1, username: 'acc1' });
    expect(locked.period.status).toBe('LOCKED');
    expect(locked.period.locked_by).toBe('acc1');
    expect(periods[0].status).toBe('LOCKED');

    // Cannot save reconciliation while locked
    await expect(
      periodService.saveReconciliation('2026-11', { items: [{ cash_account_id: 2, actual_closing_balance: 1400000 }] }),
    ).rejects.toThrow(/đã khóa/i);

    // 5. Reopen requires non-empty reason
    await expect(periodService.reopenPeriod('2026-11', { reason: '   ' }, { id: 9, username: 'admin' }))
      .rejects.toThrow(/lý do mở lại/i);

    const reopened = await periodService.reopenPeriod(
      '2026-11',
      { reason: 'Bổ sung chứng từ sót tháng 11' },
      { id: 9, username: 'admin' },
    );
    expect(reopened.period.status).toBe('OPEN');
    expect(reopened.period.reopened_by).toBe('admin');
    expect(reopened.period.reopen_reason).toBe('Bổ sung chứng từ sót tháng 11');
    expect(audits.some((a) => a.action === 'LOCK_ACCOUNTING_PERIOD')).toBe(true);
    expect(audits.some((a) => a.action === 'REOPEN_ACCOUNTING_PERIOD' && a.details?.reason === 'Bổ sung chứng từ sót tháng 11')).toBe(true);
    expect(transactions.length).toBeGreaterThan(0);
  });

  it('enforces FINANCE:delete permission on reopenPeriod and FINANCE:update on lockPeriod/saveReconciliation', () => {
    const reflector = new Reflector();
    expect(reflector.get(RBAC_KEY, AccountingPeriodsController.prototype.reopenPeriod)).toEqual({
      tier: 'PERM',
      any: [{ module: 'FINANCE', action: 'delete' }],
    });
    expect(reflector.get(PERMISSION_KEY, AccountingPeriodsController.prototype.reopenPeriod)).toEqual({
      moduleCode: 'FINANCE',
      action: 'can_delete',
    });
    expect(reflector.get(RBAC_KEY, AccountingPeriodsController.prototype.lockPeriod)).toEqual({
      tier: 'PERM',
      any: [{ module: 'FINANCE', action: 'update' }],
    });
    expect(reflector.get(RBAC_KEY, AccountingPeriodsController.prototype.saveReconciliation)).toEqual({
      tier: 'PERM',
      any: [{ module: 'FINANCE', action: 'update' }],
    });
  });

  it('blocks direct & indirect write paths when period is LOCKED and auto-adjusts automatic COGS/shipping drafts to next OPEN period', async () => {
    const {
      financeService,
      cashAccountsService,
      salesService,
      inventoryService,
      purchasingService,
      transactions,
    } = setupPeriodEnv({ lockNov: true, lockDec: false });

    // 1. Manual createTransaction in locked 2026-11 -> BLOCKED
    await expect(
      financeService.createTransaction({ date: '2026-11-15', type: 'EXPENSE', amount: 50000, cash_account_id: 2 }),
    ).rejects.toThrow(/Kỳ kế toán 2026-11 đã khóa/i);

    // 2. Manual PAYSLIP / SALES_REFUND in locked 2026-11 -> BLOCKED
    await expect(
      financeService.createTransaction({ date: '2026-11-15', type: 'EXPENSE', reference_type: 'PAYSLIP', amount: 500000, cash_account_id: 2 }),
    ).rejects.toThrow(/2026-11 đã khóa/i);
    await expect(
      financeService.createTransaction({ date: '2026-11-15', type: 'EXPENSE', reference_type: 'SALES_REFUND', amount: 50000, cash_account_id: 2 }),
    ).rejects.toThrow(/2026-11 đã khóa/i);

    // 3. Update transaction in locked 2026-11 -> BLOCKED
    await expect(
      financeService.updateTransaction(2, { description: 'Sửa diễn giải trong kỳ khóa' }),
    ).rejects.toThrow(/2026-11 đã khóa/i);

    // 4. Update transaction moving date from OPEN 2026-12 backdated into LOCKED 2026-11 -> BLOCKED
    await expect(
      financeService.updateTransaction(4, { date: '2026-11-28' }),
    ).rejects.toThrow(/2026-11 đã khóa/i);

    // 5. Delete transaction in locked 2026-11 -> BLOCKED
    await expect(financeService.deleteTransaction(2)).rejects.toThrow(/2026-11 đã khóa/i);

    // 6. Approve DRAFT tx #2 keeping locked date (no date passed or locked date) -> BLOCKED
    await expect(financeService.approveTransaction(2, { cash_account_id: 2 })).rejects.toThrow(/2026-11 đã khóa/i);
    await expect(financeService.approveTransaction(2, { date: '2026-11-29', cash_account_id: 2 })).rejects.toThrow(/2026-11 đã khóa/i);

    await expect(financeService.approveTransaction(2, { date: '2026-12-03', cash_account_id: 2 }))
      .rejects.toThrow(/2026-11 đã khóa/i);
    expect(transactions.find(t => t.id === 2)).toMatchObject({ status: 'DRAFT', date: '2026-11-20' });

    // 7. SO receipt (createPayment) in locked 2026-11 -> BLOCKED
    await expect(
      financeService.createPayment({ refCode: 'SO-NOV-1', amount: 100000, date: '2026-11-15', cash_account_id: 2 }),
    ).rejects.toThrow(/2026-11 đã khóa/i);

    // 8. PO payment & Bulk PO payment in locked 2026-11 -> BLOCKED without mutating PO paid_amount
    await expect(
      financeService.createPOPayment({ client_request_id: 'golive-createPOPayment-1', poCode: 'PO-001', amount: 100000, date: '2026-11-15', cash_account_id: 2 }),
    ).rejects.toThrow(/2026-11 đã khóa/i);
    await expect(
      financeService.createBulkPoPayment({ client_request_id: 'golive-createBulkPoPayment-2', po_ids: [30], amount: 100000, date: '2026-11-15', cash_account_id: 2 }),
    ).rejects.toThrow(/2026-11 đã khóa/i);
    expect(purchasingService.updatePayment).not.toHaveBeenCalled();
    expect(purchasingService.updatePaymentById).not.toHaveBeenCalled();

    // 9. Allocate unclassified tx #3 in locked 2026-11 -> BLOCKED
    await expect(
      cashAccountsService.allocateTransactions({ transactionIds: [3], targetAccountId: 2 }),
    ).rejects.toThrow(/2026-11 đã khóa/i);

    // 10. Credit offset in locked 2026-11 -> BLOCKED
    await expect(
      financeService.applyCreditOffset({ orderId: 11, amount: 100000, date: '2026-11-22' }),
    ).rejects.toThrow(/2026-11 đã khóa/i);

    // 11. Batch delivery expense in locked 2026-11 -> BLOCKED
    await expect(
      financeService.createBatchDeliveryExpense([50], { date: '2026-11-28', cash_account_id: 2 }),
    ).rejects.toThrow(/2026-11 đã khóa/i);

    // 12. Automatic delivery shipping expense when delivery_date (2026-11-18) is in locked period -> AUTO-ADJUSTS to 2026-12-01
    const shipRes = await financeService.createOrUpdateDeliveryShippingExpense(50);
    expect(shipRes.success).toBe(true);
    expect(shipRes.transaction?.date).toBe('2026-12-01');
    expect(shipRes.transaction?.description).toContain('Điều chỉnh từ kỳ đã khóa 2026-11');

    // Explicit date in locked period for shipping expense -> BLOCKED
    await expect(
      financeService.createOrUpdateDeliveryShippingExpense(50, { date: '2026-11-18' }),
    ).rejects.toThrow(/2026-11 đã khóa/i);

    // 13. Direct GOODS_ISSUE_PRODUCT without autoAdjust flag in locked period -> BLOCKED
    await expect(
      financeService.createTransaction({ date: '2026-11-20', type: 'EXPENSE', amount: 200000, reference_type: 'GOODS_ISSUE_PRODUCT', reference_code: 'PXK-1' }),
    ).rejects.toThrow(/2026-11 đã khóa/i);

    // 14. Automatic InventoryService.confirmStockExport when today is in a locked period -> AUTO-ADJUSTS to next open period
    jest.useFakeTimers().setSystemTime(new Date('2026-11-28T10:00:00Z'));
    try {
      await inventoryService.confirmStockExport(50);
      const cogsTx = transactions.find((t) => t.reference_type === 'GOODS_ISSUE_PRODUCT' && t.reference_code === 'PXK-NOV-50');
      expect(cogsTx).toBeDefined();
      expect(cogsTx?.date).toBe('2026-12-01');
      expect(cogsTx?.cash_account_id).toBeNull();
      expect(cogsTx?.accounting_note).toContain('Điều chỉnh từ kỳ đã khóa 2026-11');

      // 15. SalesService.posCheckout when current date is in a locked period -> BLOCKED
      await expect(
        salesService.posCheckout(
          { client_request_id: 'REQ-CLOSED-PERIOD', items: [{ product_id: 11, sku: 'SKU-1', quantity: 1 }], payments: [{ method: 'CASH', amount: 50000, cash_account_id: 2 }] },
          { username: 'cashier1' },
        ),
      ).rejects.toThrow(/2026-11 đã khóa/i);
    } finally {
      jest.useRealTimers();
    }
  });
});
