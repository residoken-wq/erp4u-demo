import { aggregateBuilder } from './finance-aggregate.mock';
import { Between } from 'typeorm';
import { PurchasingService } from '../../purchasing/purchasing.service';
import { POStatus, POType } from '../../purchasing/entities/purchase-order.entity';
import { monthBoundsVN } from '../../common/business-date';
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
  it('includes only posted transactions and loads their categories', async () => {
    const rows = [
      { type: 'INCOME', status: 'COMPLETED', is_accounting: true, amount: '1000', category: { name: 'Thu Test' } },
      { type: 'EXPENSE', status: 'COMPLETED', is_accounting: true, amount: '300', category: { name: 'Chi Test' } },
      { type: 'INCOME', status: 'DRAFT', is_accounting: true, amount: '200' },
      { type: 'EXPENSE', status: 'CANCELLED', is_accounting: true, amount: '300' },
      { type: 'INCOME', status: 'COMPLETED', is_accounting: false, amount: '500' },
    ];
    const transRepo = {
      createQueryBuilder: aggregateBuilder(rows),
      find: jest.fn(async ({ where }) => rows.filter(row =>
        row.is_accounting === where.is_accounting && row.status === where.status)),
    };
    const service = new FinanceService(transRepo as any, null, null, null, null, null, null);
    const { startDate, endDate } = monthBoundsVN('2026-06');

    const report = await service.getFinancialReport('2026-06');

    expect(transRepo.find).not.toHaveBeenCalled();
    const qb = transRepo.createQueryBuilder.mock.results[0].value;
    expect(qb.where).toHaveBeenCalledWith({ is_accounting: true, status: 'COMPLETED', date: Between(startDate, endDate) });
    expect(qb.leftJoinAndSelect).toHaveBeenCalledWith('t.category', 'category');
    expect(qb.getQuery()).toContain('SUM(t.amount) OVER');
    expect(report.transactions.map(row => row.category?.name)).toEqual(['Thu Test', 'Chi Test']);
    expect(report.summary).toEqual({ income: 1000, expense: 300, profit: 700 });
  });
});

describe('Cash flow debt totals', () => {
  function setup(purchaseOrders: any[] = [], salesOrders: any[] = []) {
    const transRepo = { createQueryBuilder: jest.fn(() => aggregateQuery()) };
    const salesRepo = { find: jest.fn().mockResolvedValue(salesOrders) };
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
    return { service, purchasing };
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

  it('matches the sum of customer receivable rows and clamps overpaid orders', async () => {
    const { service } = setup([], [
      { customer_id: 1, order_code: 'SO-TEST-1', total_amount: 100, paid_amount: 200 },
      { customer_id: 1, order_code: 'SO-TEST-2', total_amount: 300, paid_amount: 150 },
    ]);
    expect((await service.getCashFlowSummary()).receivablesTotal).toBe(150);
    expect((await service.getReceivables())[0].remaining).toBe(150);
  });
});
