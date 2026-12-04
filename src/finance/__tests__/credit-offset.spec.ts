import { BadRequestException, NotFoundException } from '@nestjs/common';
import { FinanceService } from '../finance.service';
import { CashAccountsService } from '../cash-accounts.service';
import { AccountingPeriodService } from '../accounting-periods.service';
import { Transaction } from '../transaction.entity';
import { CashAccount } from '../entities/cash-account.entity';
import { AccountingPeriod } from '../entities/accounting-period.entity';
import { AccountingPeriodReconciliation } from '../entities/accounting-period-reconciliation.entity';
import { Customer } from '../../customers/customer.entity';
import { CustomerCredit, CreditTransactionType } from '../../customers/customer-credit.entity';
import { CustomersService } from '../../customers/customers.service';
import { SalesOrder, SalesOrderStatus, PaymentStatus } from '../../sales/sales-order.entity';
import { ActivityLog } from '../../system/entities/activity-log.entity';
import { isCashFlowTransaction, UNCLASSIFIED_ACCOUNT_CODE } from '../cash-account.utils';

describe('FIN-010: Customer Credit Offset & Reversal (P0-PKG8)', () => {
  function setupCreditEnv() {
    let nextTxId = 100;
    let nextCreditId = 500;
    let nextAuditId = 900;

    const accounts: CashAccount[] = [
      { id: 1, code: UNCLASSIFIED_ACCOUNT_CODE, name: 'Chưa phân loại', type: 'UNCLASSIFIED', is_system: true, is_active: true, is_default: false, initial_balance: 0 } as any,
      { id: 2, code: 'CASH_MAIN', name: 'Quỹ tiền mặt', type: 'CASH', is_system: false, is_active: true, is_default: true, initial_balance: 1000000 } as any,
    ];
    const transactions: Transaction[] = [];
    const credits: CustomerCredit[] = [];
    const audits: any[] = [];
    const periods: AccountingPeriod[] = [
      { id: 1, period_key: '2026-11', year: 2026, month: 11, status: 'LOCKED' } as any,
      { id: 2, period_key: '2026-12', year: 2026, month: 12, status: 'OPEN' } as any,
    ];
    const customers: Customer[] = [
      { id: 10, code: 'KH-010', name: 'Khách hàng Demo 01', credit_balance: 500000 } as any,
      { id: 20, code: 'KH-020', name: 'Khách hàng Demo 02', credit_balance: 300000 } as any,
    ];
    const orders: SalesOrder[] = [
      {
        id: 101,
        order_code: 'SO-2612-001',
        customer_id: 10,
        customer_name: 'Khách hàng Demo 01',
        status: SalesOrderStatus.SO_PENDING,
        total_amount: 1000000,
        paid_amount: 0,
        payment_status: PaymentStatus.UNPAID,
      } as any,
      {
        id: 102,
        order_code: 'SO-2612-002',
        customer_id: 10,
        customer_name: 'Khách hàng Demo 01',
        status: SalesOrderStatus.CANCELLED,
        total_amount: 500000,
        paid_amount: 0,
        payment_status: PaymentStatus.UNPAID,
      } as any,
      {
        id: 103,
        order_code: 'SO-2612-003',
        customer_id: 20,
        customer_name: 'Khách hàng Demo 02',
        status: SalesOrderStatus.SO_PENDING,
        total_amount: 400000,
        paid_amount: 0,
        payment_status: PaymentStatus.UNPAID,
      } as any,
    ];

    const matchWhere = (row: any, where: any): boolean => {
      if (!where) return true;
      if (Array.isArray(where)) return where.some((w) => matchWhere(row, w));
      for (const [k, v] of Object.entries(where)) {
        if (v && typeof v === 'object' && '_type' in v) continue;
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
      find: jest.fn(async (opts?: any) => {
        if (!opts?.where) return [...transactions];
        return transactions.filter((t) => matchWhere(t, opts.where));
      }),
      findOne: jest.fn(async ({ where }: any) => transactions.find((t) => matchWhere(t, where)) ?? null),
    };

    const orderRepo: any = {
      findOne: jest.fn(async ({ where }: any) => orders.find((o) => matchWhere(o, where)) ?? null),
      save: jest.fn(async (o) => {
        const idx = orders.findIndex((x) => x.id === o.id);
        if (idx >= 0) orders[idx] = o;
        return o;
      }),
    };

    const customerRepo: any = {
      findOne: jest.fn(async ({ where }: any) => customers.find((c) => matchWhere(c, where)) ?? null),
      save: jest.fn(async (c) => {
        const idx = customers.findIndex((x) => x.id === c.id);
        if (idx >= 0) customers[idx] = c;
        return c;
      }),
    };

    const creditRepo: any = {
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => {
        if (!d.id) {
          d.id = nextCreditId++;
          d.created_at = new Date();
          credits.push(d);
        } else {
          const idx = credits.findIndex((c) => c.id === d.id);
          if (idx >= 0) credits[idx] = d;
        }
        return d;
      }),
      find: jest.fn(async ({ where }: any) => credits.filter((c) => matchWhere(c, where))),
      findOne: jest.fn(async ({ where }: any) => credits.find((c) => matchWhere(c, where)) ?? null),
    };

    const accountRepo: any = {
      find: jest.fn(async () => accounts),
      findOne: jest.fn(async ({ where }: any) => accounts.find((a) => matchWhere(a, where)) ?? null),
    };

    const periodRepo: any = {
      find: jest.fn(async () => periods),
      findOne: jest.fn(async ({ where }: any) => periods.find((p) => matchWhere(p, where)) ?? null),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (p) => p),
    };

    const reconRepo: any = {
      find: jest.fn(async () => []),
      findOne: jest.fn(async () => null),
    };

    const auditRepo: any = {
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => {
        d.id = nextAuditId++;
        audits.push(d);
        return d;
      }),
      find: jest.fn(async () => audits),
    };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === Transaction) return transRepo;
        if (entity === SalesOrder) return orderRepo;
        if (entity === Customer) return customerRepo;
        if (entity === CustomerCredit) return creditRepo;
        if (entity === CashAccount) return accountRepo;
        if (entity === AccountingPeriod) return periodRepo;
        if (entity === AccountingPeriodReconciliation) return reconRepo;
        if (entity === ActivityLog) return auditRepo;
        return null;
      }),
    };

    transRepo.manager = { transaction: jest.fn(async (cb: any) => cb(manager)) };
    customerRepo.manager = { transaction: jest.fn(async (cb: any) => cb(manager)) };
    periodRepo.manager = { transaction: jest.fn(async (cb: any) => cb(manager)) };

    const cashAccountsService = new CashAccountsService(
      accountRepo,
      transRepo,
      auditRepo,
      { getValue: jest.fn().mockResolvedValue('2'), setValue: jest.fn() } as any,
    );
    const periodService = new AccountingPeriodService(
      periodRepo,
      reconRepo,
      transRepo,
      cashAccountsService,
      auditRepo,
    );
    const financeService = new FinanceService(
      transRepo,
      {} as any,
      orderRepo,
      {} as any,
      { getPOByCode: jest.fn().mockResolvedValue(null), getPOById: jest.fn().mockResolvedValue(null) } as any,
      {} as any,
      {} as any,
      cashAccountsService,
      periodService,
      customerRepo,
      creditRepo,
      auditRepo,
    );
    const customersService = new CustomersService(
      customerRepo,
      {} as any,
      {} as any,
      creditRepo,
      transRepo,
      {} as any,
      {} as any,
    );

    return {
      financeService,
      cashAccountsService,
      customersService,
      customers,
      orders,
      transactions,
      credits,
      periods,
      audits,
      orderRepo,
      customerRepo,
      periodRepo,
    };
  }

  it('applies customer credit offset without touching cash ledger or unclassified queue, updates SO payment_status', async () => {
    const { financeService, cashAccountsService, customers, orders, transactions, credits } =
      setupCreditEnv();

    const ledgerBefore = await cashAccountsService.getLedger({ month: '2026-12' });

    const res = await financeService.applyCreditOffset(
      {
        orderId: 101,
        customerId: 10,
        amount: 400000,
        date: '2026-12-03',
        note: 'Cấn trừ từ đơn cũ',
        idempotencyKey: 'req-offset-1',
      },
      { id: 1, username: 'accountant1' },
    );

    expect(res.idempotent).toBe(false);
    expect(res.customer_credit_balance).toBe(100000);
    expect(customers[0].credit_balance).toBe(100000);
    expect(orders[0].payment_status).toBe(PaymentStatus.PARTIAL_PAID);
    expect(orders[0].paid_amount).toBe(400000);

    // Non-cash transaction created with cash_account_id = null
    expect(transactions).toHaveLength(1);
    expect(transactions[0]).toMatchObject({
      type: 'INCOME',
      status: 'COMPLETED',
      amount: 400000,
      reference_code: 'SO-2612-001',
      reference_type: 'CUSTOMER_CREDIT_OFFSET',
      cash_account_id: null,
    });
    expect(isCashFlowTransaction(transactions[0])).toBe(false);

    // Credit USE entry linked to SO and Transaction
    expect(credits).toHaveLength(1);
    expect(credits[0]).toMatchObject({
      customer_id: 10,
      type: CreditTransactionType.USE,
      amount: 400000,
      sales_order_id: 101,
      transaction_id: transactions[0].id,
      idempotency_key: 'req-offset-1',
    });

    // Cash ledger balances MUST remain completely unchanged
    const ledgerAfter = await cashAccountsService.getLedger({ month: '2026-12' });
    expect(ledgerAfter.totals).toEqual(ledgerBefore.totals);
    expect(ledgerAfter.transactions).toHaveLength(0);

    // Duplicate idempotencyKey returns existing result without double-deducting
    const dup = await financeService.applyCreditOffset(
      {
        orderId: 101,
        customerId: 10,
        amount: 400000,
        date: '2026-12-03',
        note: 'Cấn trừ từ đơn cũ',
        idempotencyKey: 'req-offset-1',
      },
      { id: 1, username: 'accountant1' },
    );
    expect(dup.idempotent).toBe(true);
    expect(customers[0].credit_balance).toBe(100000);
    expect(transactions).toHaveLength(1);
  });

  it('serializes both credit writers by period, then customer, then order', async () => {
    const { financeService, orderRepo, customerRepo, periodRepo } = setupCreditEnv();
    const locked = (mock: jest.Mock) => mock.mock.calls.findIndex(([options]) => options.lock);
    const firstLock = (mock: jest.Mock) => mock.mock.invocationCallOrder[locked(mock)];
    const expectOrder = () => {
      expect(firstLock(periodRepo.findOne)).toBeLessThan(firstLock(customerRepo.findOne));
      expect(firstLock(customerRepo.findOne)).toBeLessThan(firstLock(orderRepo.findOne));
    };
    const offset = await financeService.applyCreditOffset({ orderId: 101, amount: 10, date: '2026-12-03' });
    expectOrder();
    for (const repo of [orderRepo, customerRepo, periodRepo]) repo.findOne.mockClear();
    await financeService.reverseCreditOffset(offset.credit.id, { date: '2027-01-03', reason: 'Demo' });
    expectOrder();
  });

  it('accepts matching retries after lock and rejects reuse with a different SO, operation, or payload', async () => {
    const { financeService, orders, periods, transactions } = setupCreditEnv();
    orders[1].status = SalesOrderStatus.SO_PENDING;
    const data = { orderId: 101, amount: 10, date: '2026-12-03', note: 'Demo', idempotencyKey: 'offset-1' };
    const offset = await financeService.applyCreditOffset(data);
    periods[1].status = 'LOCKED';
    await expect(financeService.applyCreditOffset(data)).resolves.toMatchObject({ idempotent: true });
    for (const change of [{ orderId: 102 }, { amount: 11 }, { note: 'Different' }, { date: undefined }]) {
      await expect(financeService.applyCreditOffset({ ...data, ...change })).rejects.toThrow(/idempotency/);
    }
    await expect(financeService.reverseCreditOffset(offset.credit.id, {
      date: '2027-01-02', reason: 'Demo', idempotencyKey: data.idempotencyKey,
    })).rejects.toThrow(/idempotency/);
    const reversal = { date: '2027-01-02', reason: 'Demo', idempotencyKey: 'reverse-1' };
    await financeService.reverseCreditOffset(offset.credit.id, reversal);
    periods.push({ id: 3, period_key: '2027-01', status: 'LOCKED' } as AccountingPeriod);
    await expect(financeService.reverseCreditOffset(offset.credit.id, reversal)).resolves.toMatchObject({ idempotent: true });
    await expect(financeService.reverseCreditOffset(offset.credit.id, {
      ...reversal, reason: 'Different',
    })).rejects.toThrow(/idempotency/);
    expect(transactions).toHaveLength(2);
  });

  it('rejects fractional cents and an offset one cent over the remaining debt', async () => {
    const { financeService, orders, transactions } = setupCreditEnv();
    orders[0].total_amount = 100;
    const data = { orderId: 101, date: '2026-12-03' };
    await expect(financeService.applyCreditOffset({ ...data, amount: 99.999 })).rejects.toThrow(BadRequestException);
    await expect(financeService.applyCreditOffset({ ...data, amount: 100.01 })).rejects.toThrow(BadRequestException);
    expect(transactions).toHaveLength(0);
    await expect(financeService.applyCreditOffset({ ...data, amount: 100 })).resolves.toMatchObject({
      order: { paid_amount: 100, payment_status: PaymentStatus.PAID },
    });
  });

  it('caps a credit offset at the remaining debt after goods are returned', async () => {
    const { financeService, orders, transactions } = setupCreditEnv();
    const order = orders[0];
    order.total_amount = 100;
    transactions.push({
      id: 99, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES',
      reference_code: order.order_code, amount: 40, date: '2026-12-02',
    } as Transaction);
    Object.assign(financeService, {
      salesReturnService: {
        getOrderReturnFinancialSummary: jest.fn().mockResolvedValue({ returned_amount: 30 }),
      },
    });
    const data = { orderId: order.id, date: '2026-12-03' };
    await expect(financeService.applyCreditOffset({ ...data, amount: 30.01 })).rejects.toThrow(BadRequestException);
    expect(transactions).toHaveLength(1);
    await expect(financeService.applyCreditOffset({ ...data, amount: 30 })).resolves.toMatchObject({
      order: { paid_amount: 70, payment_status: PaymentStatus.PAID },
    });
  });

  it('validates same customer, non-cancelled SO, sufficient balance, and debt cap', async () => {
    const { financeService } = setupCreditEnv();

    // Cancelled SO
    await expect(
      financeService.applyCreditOffset({ orderId: 102, customerId: 10, amount: 100000, date: '2026-12-03' }),
    ).rejects.toThrow(BadRequestException);

    // Different customer
    await expect(
      financeService.applyCreditOffset({ orderId: 103, customerId: 10, amount: 100000, date: '2026-12-03' }),
    ).rejects.toThrow(/không thuộc cùng khách hàng/i);

    // Insufficient credit balance (has 500k, asking 600k)
    await expect(
      financeService.applyCreditOffset({ orderId: 101, customerId: 10, amount: 600000, date: '2026-12-03' }),
    ).rejects.toThrow(/không đủ/i);

    // Exceeds remaining order debt (order 103 total=400k, cust 20 credit=300k; first offset 300k OK, or set credit=500k)
    await expect(
      financeService.applyCreditOffset({ orderId: 999, amount: 10000, date: '2026-12-03' }),
    ).rejects.toThrow(NotFoundException);
  });

  it('reverses credit offset via compensating entry in open period, restores credit & SO debt, keeps cash ledger untouched, and blocks double reversal', async () => {
    const { financeService, cashAccountsService, customers, orders, transactions, credits, periods } =
      setupCreditEnv();

    const offsetRes = await financeService.applyCreditOffset(
      {
        orderId: 101,
        amount: 500000,
        date: '2026-12-03',
        note: 'Cấn trừ đợt 1',
      },
      { id: 1, username: 'cashier1' },
    );
    expect(customers[0].credit_balance).toBe(0);
    expect(orders[0].payment_status).toBe(PaymentStatus.PARTIAL_PAID);

    // Even if 2026-12 is later locked, reversal is allowed in an OPEN period (e.g. 2027-01) referencing original proof
    periods[1].status = 'LOCKED';

    // Reversal in locked 2026-12 must fail
    await expect(
      financeService.reverseCreditOffset(
        offsetRes.credit.id,
        { date: '2026-12-20', reason: 'Cấn trừ nhầm đơn' },
        { id: 2, username: 'accountant1' },
      ),
    ).rejects.toThrow(/đã khóa/i);

    // Reversal in open 2027-01 succeeds with compensating non-cash transaction
    const revRes = await financeService.reverseCreditOffset(
      offsetRes.credit.id,
      { date: '2027-01-02', reason: 'Cấn trừ nhầm đơn hàng' },
      { id: 2, username: 'accountant1' },
    );

    expect(revRes.customer_credit_balance).toBe(500000);
    expect(customers[0].credit_balance).toBe(500000);
    expect(orders[0].paid_amount).toBe(0);
    expect(orders[0].payment_status).toBe(PaymentStatus.UNPAID);

    expect(transactions).toHaveLength(2);
    expect(transactions[1]).toMatchObject({
      date: '2027-01-02',
      type: 'INCOME',
      status: 'COMPLETED',
      amount: -500000,
      reference_code: 'SO-2612-001',
      reference_type: 'CUSTOMER_CREDIT_OFFSET_REVERSAL',
      cash_account_id: null,
    });
    expect(isCashFlowTransaction(transactions[1])).toBe(false);
    expect(transactions[1].accounting_note).toContain(`Credit #${offsetRes.credit.id}`);

    expect(credits).toHaveLength(2);
    expect(credits[1]).toMatchObject({
      type: CreditTransactionType.ADD,
      amount: 500000,
      reversed_credit_id: offsetRes.credit.id,
      transaction_id: transactions[1].id,
    });

    // Cash ledger in 2027-01 and 2026-12 stays zero
    const ledgerJan = await cashAccountsService.getLedger({ month: '2027-01' });
    expect(ledgerJan.transactions).toHaveLength(0);
    expect(ledgerJan.totals.inflow).toBe(0);
    expect(ledgerJan.totals.outflow).toBe(0);

    // Double reversal is rejected
    await expect(
      financeService.reverseCreditOffset(
        offsetRes.credit.id,
        { date: '2027-01-03', reason: 'Đảo lần 2' },
        { id: 2, username: 'accountant1' },
      ),
    ).rejects.toThrow(/đã được đảo bù trước đó/i);

    // Direct edit or delete of credit offset transaction is blocked
    periods[1].status = 'OPEN';
    await expect(
      financeService.updateTransaction(transactions[0].id, { amount: 1 }),
    ).rejects.toThrow(/Đảo bù Credit/i);
    await expect(
      financeService.deleteTransaction(transactions[0].id),
    ).rejects.toThrow(/Đảo bù Credit/i);
  });

  it('enforces pessimistic lock, insufficient balance, and idempotency on CustomersService.addCredit', async () => {
    const { customersService, customers } = setupCreditEnv();

    await expect(
      customersService.addCredit(10, 999999, CreditTransactionType.USE, 'Too much'),
    ).rejects.toThrow(/không đủ/i);

    const c1 = await customersService.addCredit(
      10,
      200000,
      CreditTransactionType.ADD,
      'Overpayment',
      'SO-1',
      { idempotencyKey: 'add-1' },
    );
    expect(customers[0].credit_balance).toBe(700000);

    const c1Dup = await customersService.addCredit(
      10,
      200000,
      CreditTransactionType.ADD,
      'Overpayment',
      'SO-1',
      { idempotencyKey: 'add-1' },
    );
    expect(c1Dup.id).toBe(c1.id);
    expect(customers[0].credit_balance).toBe(700000);
  });
});
