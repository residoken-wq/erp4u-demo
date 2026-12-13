import { CashAccountsService } from '../cash-accounts.service';
import { UNCLASSIFIED_ACCOUNT_CODE } from '../cash-account.utils';
import { CashFlowService } from '../cash-flow.service';
import { FinanceService } from '../finance.service';
import { POStatus } from '../../purchasing/entities/purchase-order.entity';
import { PaymentStatus, SalesOrderStatus } from '../../sales/sales-order.entity';

describe('FIX-RPT2: Cash balance parity with ledger, net receivables after returns, and 7-day PO forecast', () => {
  it('includes active cash_accounts.initial_balance in FinanceService.getSummary, CashFlowService summary & chart to match CashAccountsService.getLedger', async () => {
    const today = new Date().toISOString().split('T')[0];
    const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0];
    const twoDaysAgo = new Date(Date.now() - 2 * 86400000).toISOString().split('T')[0];

    const accounts = [
      { id: 1, code: UNCLASSIFIED_ACCOUNT_CODE, name: 'Chưa phân loại', type: 'UNCLASSIFIED', initial_balance: 0, is_system: true, is_active: true, is_default: false, sort_order: 999 },
      { id: 2, code: 'CASH_MAIN', name: 'Quỹ tiền mặt', type: 'CASH', initial_balance: 1500000, is_system: false, is_active: true, is_default: true, sort_order: 1 },
      { id: 3, code: 'BANK_VCB', name: 'Ngân hàng VCB', type: 'BANK', initial_balance: 2500000, is_system: false, is_active: true, is_default: false, sort_order: 2 },
      { id: 4, code: 'BANK_OLD', name: 'Ngân hàng cũ', type: 'BANK', initial_balance: 9000000, is_system: false, is_active: false, is_default: false, sort_order: 3 },
    ];

    const txs = [
      { id: 9, date: twoDaysAgo, type: 'INCOME', status: 'COMPLETED', amount: 100000, cash_account_id: 2, reference_type: 'SALES' },
      { id: 10, date: yesterday, type: 'INCOME', status: 'COMPLETED', amount: 400000, cash_account_id: 2, reference_type: 'SALES' },
      { id: 11, date: today, type: 'EXPENSE', status: 'COMPLETED', amount: 200000, cash_account_id: 3, reference_type: 'PURCHASE' },
      { id: 12, date: today, type: 'EXPENSE', status: 'COMPLETED', amount: 700000, cash_account_id: null, reference_type: 'GOODS_ISSUE_PRODUCT' },
      { id: 13, date: today, type: 'INCOME', status: 'DRAFT', amount: 300000, cash_account_id: 2, reference_type: 'SALES' },
    ];

    const activeAccountsOnly = accounts.filter((a) => a.is_active);
    const accountRepo: any = {
      find: jest.fn().mockResolvedValue(activeAccountsOnly),
    };
    const cashTransRepo: any = {
      find: jest.fn().mockResolvedValue(txs),
    };
    const cashAccountsService = new CashAccountsService(accountRepo, cashTransRepo);

    const ledger = await cashAccountsService.getLedger({ dateFrom: twoDaysAgo, dateTo: today });

    const financeTransRepo: any = {
      find: jest.fn(async ({ where }: any) =>
        txs.filter((t) => !where?.status || t.status === where.status),
      ),
    };
    const financeService = new FinanceService(
      financeTransRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      cashAccountsService,
    );
    const financeSummary = await financeService.getSummary();

    const makeAggQb = (raw: Record<string, any>) => ({
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue(raw),
    });
    const cashFlowTransRepo: any = {
      createQueryBuilder: jest.fn()
        .mockReturnValueOnce(makeAggQb({ totalIncome: 500000, totalExpense: 200000 }))
        .mockReturnValueOnce(makeAggQb({ todayIncome: 0, todayExpense: 200000 }))
        .mockReturnValueOnce(makeAggQb({ balance: 100000 })),
      find: jest.fn().mockResolvedValue(txs.filter((t) => t.date >= yesterday && t.date <= today && t.status === 'COMPLETED')),
    };
    const cashFlowSalesRepo: any = {
      createQueryBuilder: jest.fn(() => makeAggQb({ expectedIncome: 0, receivablesTotal: 0 })),
    };
    const cashFlowPoRepo: any = {
      createQueryBuilder: jest.fn(() => makeAggQb({ expectedExpense: 0, payablesTotal: 0 })),
    };
    const cashFlowService = new CashFlowService(
      cashFlowTransRepo,
      cashFlowSalesRepo,
      cashFlowPoRepo,
      { getValue: jest.fn().mockResolvedValue(null) } as any,
      cashAccountsService,
      undefined, undefined, { getOutstandingPurchasePayables: async () => [] } as any,
    );

    const cfSummary = await cashFlowService.getCashFlowSummary();
    const cfChart = await cashFlowService.getCashFlowChart(1);

    // Active initial_balance = 1,500,000 + 2,500,000 = 4,000,000 (inactive 9,000,000 excluded)
    // Net COMPLETED cash-flow tx = +500,000 - 200,000 = +300,000 => 4,300,000
    expect(ledger.totals.closing_balance).toBe(4300000);
    expect(financeSummary).toEqual({
      income: 500000,
      expense: 200000,
      balance: 4300000,
    });
    expect(cfSummary.currentBalance).toBe(4300000);
    expect(cfChart[cfChart.length - 1].balance).toBe(4300000);
  });

  it('deducts received/completed sales_returns from order total before paid_amount and never returns negative receivables', async () => {
    const transRepo: any = { createQueryBuilder: jest.fn() };
    const salesOrders = [
      {
        id: 101,
        order_code: 'SO-PARTIAL-RET',
        customer_id: 1,
        customer: { name: 'Khách hàng Demo 01' },
        total_amount: '1000000',
        paid_amount: '300000',
        delivery_date: null,
      },
      {
        id: 102,
        order_code: 'SO-OVER-RET',
        customer_id: 2,
        customer: { name: 'Khách hàng Demo 02' },
        total_amount: '1000000',
        paid_amount: '600000',
        delivery_date: null,
      },
      {
        id: 103,
        order_code: 'SO-FULL-RET',
        customer_id: 2,
        customer: { name: 'Khách hàng Demo 02' },
        total_amount: '500000',
        paid_amount: '0',
        delivery_date: null,
      },
    ];
    const salesRepo: any = {
      find: jest.fn().mockResolvedValue(salesOrders),
    };
    const poRepo: any = { find: jest.fn().mockResolvedValue([]) };
    const salesReturnService: any = {
      getOrderReturnFinancialSummaryMap: jest.fn().mockResolvedValue(
        new Map([
          [101, { returned_amount: 200000, refunded_amount: 0, credited_amount: 0, reversed_cogs: 0 }],
          [102, { returned_amount: 500000, refunded_amount: 0, credited_amount: 0, reversed_cogs: 0 }],
          [103, { returned_amount: 700000, refunded_amount: 0, credited_amount: 0, reversed_cogs: 0 }],
        ]),
      ),
    };

    const service = new CashFlowService(
      transRepo,
      salesRepo,
      poRepo,
      { getValue: jest.fn().mockResolvedValue(null) } as any,
      undefined,
      salesReturnService,
    );

    const receivables = await service.getReceivables();

    expect(salesReturnService.getOrderReturnFinancialSummaryMap).toHaveBeenCalledWith([101, 102, 103]);
    expect(receivables).toHaveLength(2);
    expect(receivables[0]).toMatchObject({
      customer_id: 1,
      total_amount: 800000,
      paid_amount: 300000,
      remaining: 500000,
      orders: [{ order_code: 'SO-PARTIAL-RET', amount: 800000, remaining: 500000, delivery_date: null }],
    });
    // Customer 2: SO-OVER-RET (1M - 500k = 500k; 500k - 600k => clamped 0) + SO-FULL-RET (500k - 700k => clamped 0)
    expect(receivables[1]).toMatchObject({
      customer_id: 2,
      total_amount: 500000,
      paid_amount: 600000,
      remaining: 0,
      orders: [
        { order_code: 'SO-OVER-RET', amount: 500000, remaining: 0, delivery_date: null },
        { order_code: 'SO-FULL-RET', amount: 0, remaining: 0, delivery_date: null },
      ],
    });
  });

  it('filters forecast7Days PO expenses to expected_delivery_date within the next 7 days and excludes POs outside 7 days', async () => {
    const today = new Date().toISOString().split('T')[0];
    const in3Days = new Date(Date.now() + 3 * 86400000).toISOString().split('T')[0];
    const in15Days = new Date(Date.now() + 15 * 86400000).toISOString().split('T')[0];
    const next7 = new Date();
    next7.setDate(next7.getDate() + 7);
    const next7Str = next7.toISOString().split('T')[0];

    const pos = [
      { po_code: 'PO-DUE-SOON', status: POStatus.ORDERED, total_amount: 3000000, paid_amount: 1000000, expected_delivery_date: in3Days },
      { po_code: 'PO-OUTSIDE-7D', status: POStatus.ORDERED, total_amount: 8000000, paid_amount: 0, expected_delivery_date: in15Days },
      { po_code: 'PO-NO-DATE', status: POStatus.CONFIRMED, total_amount: 4000000, paid_amount: 0, expected_delivery_date: null },
    ];

    const makeSimpleQb = (raw: Record<string, any>) => ({
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue(raw),
    });

    const poExpectedQb: any = {
      clauses: [] as Array<{ sql: string; params?: any }>,
      select: jest.fn().mockReturnThis(),
      where: jest.fn((sql: string, params?: any) => {
        poExpectedQb.clauses.push({ sql, params });
        return poExpectedQb;
      }),
      andWhere: jest.fn((sql: string, params?: any) => {
        poExpectedQb.clauses.push({ sql, params });
        return poExpectedQb;
      }),
      getRawOne: jest.fn(async () => {
        const dateFilter = poExpectedQb.clauses.find((c: any) =>
          String(c.sql).includes('po.expected_delivery_date BETWEEN :start AND :end'),
        );
        const filtered = pos.filter((p) => {
          if (![POStatus.CONFIRMED, POStatus.ORDERED, POStatus.DELIVERED].includes(p.status)) return false;
          if (!dateFilter) return true;
          return Boolean(
            p.expected_delivery_date &&
            p.expected_delivery_date >= dateFilter.params.start &&
            p.expected_delivery_date <= dateFilter.params.end,
          );
        });
        const total = filtered.reduce((s, p) => s + (Number(p.total_amount) - Number(p.paid_amount)), 0);
        return { expectedExpense: total };
      }),
    };

    const poPayablesQb = makeSimpleQb({
      payablesTotal: pos.reduce((s, p) => s + (Number(p.total_amount) - Number(p.paid_amount)), 0),
    });

    const salesExpectedQb = makeSimpleQb({ expectedIncome: 5000000 });
    const salesReceivablesQb = makeSimpleQb({ receivablesTotal: 5000000 });

    const transRepo: any = {
      createQueryBuilder: jest.fn()
        .mockReturnValueOnce(makeSimpleQb({ totalIncome: 0, totalExpense: 0 }))
        .mockReturnValueOnce(makeSimpleQb({ todayIncome: 0, todayExpense: 0 })),
    };
    const salesRepo: any = {
      createQueryBuilder: jest.fn()
        .mockReturnValueOnce(salesExpectedQb)
        .mockReturnValueOnce(salesReceivablesQb),
    };
    const poRepo: any = {
      createQueryBuilder: jest.fn()
        .mockReturnValueOnce(poExpectedQb)
        .mockReturnValueOnce(poPayablesQb),
    };

    const service = new CashFlowService(
      transRepo,
      salesRepo,
      poRepo,
      { getValue: jest.fn().mockResolvedValue(null) } as any,
      undefined, undefined, undefined, {
        getOutstandingPurchasePayables: async () => pos.map(order => ({
          order, remaining: Number(order.total_amount) - Number(order.paid_amount),
        })),
      } as any,
    );

    const summary = await service.getCashFlowSummary();

    expect(poExpectedQb.andWhere).toHaveBeenCalledWith(
      'po.expected_delivery_date BETWEEN :start AND :end',
      { start: today, end: next7Str },
    );
    // expectedIncome (5,000,000) - PO-DUE-SOON remaining (2,000,000) = 3,000,000 (PO-OUTSIDE-7D & PO-NO-DATE excluded)
    expect(summary.forecast7Days).toBe(3000000);
    // Total open payables still includes all open POs = 2M + 8M + 4M = 14M
    expect(summary.payablesTotal).toBe(14000000);
    // Sales query uses non-negative sales_returns expression
    expect(salesExpectedQb.select.mock.calls[0][0]).toContain('sales_returns');
    expect(salesExpectedQb.select.mock.calls[0][0]).toContain('GREATEST(0,');
    expect(salesReceivablesQb.select.mock.calls[0][0]).toContain('sales_returns');
    expect(salesReceivablesQb.select.mock.calls[0][0]).toContain('GREATEST(0,');
  });
});
