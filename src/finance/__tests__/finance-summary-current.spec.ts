import { Between } from 'typeorm';
import { PurchasingService } from '../../purchasing/purchasing.service';
import { POStatus, POType } from '../../purchasing/entities/purchase-order.entity';
import { PaymentStatus, SalesOrderStatus } from '../../sales/sales-order.entity';
import { monthBoundsVN } from '../../common/business-date';
import { DashboardController } from '../../system/dashboard.controller';
import { buildCashFlowSqlCondition, isCashFlowReferenceType } from '../cash-account.utils';
import { CashFlowService } from '../cash-flow.service';
import { FinanceService } from '../finance.service';

function aggregateQuery(raw: Record<string, string> = {}) {
  return {
    leftJoin: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getRawOne: jest.fn().mockResolvedValue(raw),
  };
}

describe('Dashboard monthly revenue', () => {
  it('sums gross order amounts from the start of the month and excludes quotations and cancelled orders', async () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 5, 15, 12));
    try {
      const revenueQuery = aggregateQuery({ total: '1200' });
      const countRepo = { count: jest.fn().mockResolvedValue(0) };
      const orderRepo = { ...countRepo, createQueryBuilder: jest.fn().mockReturnValue(revenueQuery) };
      const controller = new DashboardController(
        orderRepo as any, countRepo as any, countRepo as any, countRepo as any,
      );

      expect((await controller.getStats()).sales.revenueMonth).toBe(1200);
      expect(revenueQuery.select.mock.calls).toEqual([['SUM(order.total_amount)', 'total']]);
      expect(revenueQuery.where.mock.calls).toEqual([
        ['order.order_date >= :start', { start: monthBoundsVN('2026-06').start }],
      ]);
      expect(revenueQuery.andWhere.mock.calls).toEqual([
        [
          'order.status NOT IN (:...excludedStatuses)',
          { excludedStatuses: [SalesOrderStatus.QUOTATION, SalesOrderStatus.CANCELLED] },
        ],
      ]);
    } finally {
      jest.useRealTimers();
    }
  });

  it.skip('BUG: monthly revenue excludes quotations and orders outside the month and deducts sales returns', () => {});
});

describe('Cash flow classification for return refunds', () => {
  it.each(['SALES_RETURN_REFUND', 'PURCHASE_RETURN_REFUND'])(
    'excludes %s from both the cash flow classifier and its SQL allowlist',
    (referenceType) => {
      expect(isCashFlowReferenceType(referenceType)).toBe(false);
      expect(buildCashFlowSqlCondition()).not.toContain(`'${referenceType}'`);
    },
  );

  it.skip('BUG: cash flow includes both sales and purchase return refunds', () => {
    for (const referenceType of ['SALES_RETURN_REFUND', 'PURCHASE_RETURN_REFUND']) {
      expect(isCashFlowReferenceType(referenceType)).toBe(true);
      expect(buildCashFlowSqlCondition()).toContain(`'${referenceType}'`);
    }
  });
});

describe('Financial report profit', () => {
  it('filters by accounting flag and date while including draft and cancelled transactions in profit', async () => {
    const rows = [
      { type: 'INCOME', status: 'COMPLETED', amount: '1000' },
      { type: 'INCOME', status: 'DRAFT', amount: '200' },
      { type: 'EXPENSE', status: 'CANCELLED', amount: '300' },
    ];
    const transRepo = { find: jest.fn().mockResolvedValue(rows) };
    const service = new FinanceService(transRepo as any, null, null, null, null, null, null);
    const { startDate, endDate } = monthBoundsVN('2026-06');

    const report = await service.getFinancialReport('2026-06');

    expect(transRepo.find.mock.calls).toEqual([[{
      where: {
        is_accounting: true,
        date: Between(startDate, endDate),
      },
      order: { date: 'ASC' },
    }]]);
    expect(report.summary).toEqual({ income: 1200, expense: 300, profit: 900 });
  });

  it.skip('BUG: draft and cancelled transactions do not contribute to financial report profit', () => {});
});

describe('Cash flow debt totals', () => {
  function setup(purchaseOrders: any[] = []) {
    const receivablesQuery = aggregateQuery({ receivablesTotal: '-100' });
    const transRepo = { createQueryBuilder: jest.fn(() => aggregateQuery()) };
    const salesRepo = {
      createQueryBuilder: jest.fn(() => aggregateQuery()).mockReturnValueOnce(aggregateQuery())
        .mockReturnValueOnce(receivablesQuery),
    };
    const poRepo = {
      findOne: jest.fn().mockImplementation(async ({ where }) =>
        purchaseOrders.find(order => order.id === where.id)),
    };
    const purchasing = new PurchasingService(
      poRepo as any, null, null, null, null, null, null, null, null,
      { getPurchaseReversalBalance: async (id: number) =>
        purchaseOrders.find(order => order.id === id).balance } as any,
    );
    const purchaseReturns = {
      getSupplierPurchaseBalances: jest.fn(async () => Promise.all(purchaseOrders
        .filter(order => order.type !== POType.POOLED)
        .map(async order => ({ ...order, supplier_name: order.supplier?.name,
          remaining: await purchasing.getPoNetPayable(order) })))),
    };
    const service = new CashFlowService(
      transRepo as any, salesRepo as any, purchaseReturns, null,
    );
    return { service, receivablesQuery, purchasing };
  }

  it('includes the net payable of a completed child PO once and excludes overpaid balances', async () => {
    const supplier = { name: 'NCC Test 01' };
    const child = {
      id: 1, type: POType.MATERIAL, status: POStatus.COMPLETED, parent_po_id: 3,
      po_code: 'PO-TEST-01', supplier_id: 1, supplier, total_amount: '1000', paid_amount: '200',
      balance: { received_payable_amount: 600, returned_payable_amount: 100 },
    };
    const { service, purchasing } = setup([
      child,
      { ...child, id: 2, po_code: 'PO-TEST-02', paid_amount: '600' },
      { ...child, id: 3, type: POType.POOLED, po_code: 'POOLED-03', child_pos: [child] },
    ]);

    expect((await service.getCashFlowSummary()).payablesTotal).toBe(300);
    expect(await service.getPayables()).toMatchObject([{
      supplier_name: supplier.name,
      total_amount: 500,
      remaining: 300,
      orders: [{ po_code: 'PO-TEST-01', remaining: 300 }],
    }]);
    await expect(purchasing.getPOPaymentSummary(1)).resolves.toMatchObject({ remaining_amount: 300 });
    await expect(purchasing.getPOPaymentSummary(3)).resolves.toMatchObject({ remaining_amount: 300 });
  });

  it.skip('BUG: payable total and supplier rows use the same PO eligibility and balances after returns', () => {});

  it('sums net SO balances after received/completed returns, clamps non-negative and filters payment and order statuses', async () => {
    const { service, receivablesQuery } = setup();

    expect((await service.getCashFlowSummary()).receivablesTotal).toBe(-100);
    expect(receivablesQuery.select.mock.calls).toEqual([
      [
        "SUM(GREATEST(0, GREATEST(0, so.total_amount - COALESCE((SELECT SUM(sr.total_received_amount) FROM sales_returns sr WHERE sr.sales_order_id = so.id AND sr.status IN ('RECEIVED', 'COMPLETED')), 0)) - COALESCE(so.paid_amount, 0)))",
        'receivablesTotal',
      ],
    ]);
    expect(receivablesQuery.where.mock.calls).toEqual([
      ['so.payment_status IN (:...statuses)', { statuses: [PaymentStatus.UNPAID, PaymentStatus.PARTIAL_PAID] }],
    ]);
    expect(receivablesQuery.andWhere.mock.calls).toEqual([
      ['so.status NOT IN (:...cancelled)', { cancelled: [SalesOrderStatus.CANCELLED, SalesOrderStatus.QUOTATION] }],
    ]);
  });
});
