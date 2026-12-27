import { BadRequestException } from '@nestjs/common';
import { CustomerOpeningBalancesService } from '../../customers/customer-opening-balances.service';
import { CashAccountsService } from '../../finance/cash-accounts.service';
import { SalesController } from '../../sales/sales.controller';
import { SalesService } from '../../sales/sales.service';

describe('Vietnam business dates in finance and sales', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-03-31T23:00:00Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('posts orders to the ledger on their Vietnam date', async () => {
    const orders = [
      { id: 1, order_code: 'A', order_date: new Date('2026-03-31T16:59:59Z'), total_amount: 10 },
      { id: 2, order_code: 'B', order_date: new Date(), total_amount: 20 },
      { id: 3, order_code: 'C', order_date: '2026-03-31T17:00:00Z', total_amount: 30 },
    ];
    const manager = {
      getRepository: (entity: string | Function) => ({
        findOne: async () => typeof entity !== 'string' && entity.name === 'Customer' ? { id: 1 } : null,
        find: async () => entity === 'SalesOrder' ? orders : [],
      }),
    };
    const service = new CustomerOpeningBalancesService({ manager } as any, {} as any);
    const ledger = await service.getLedger(1, '2026-04-01', '2026-04-01');
    expect(ledger).toMatchObject({
      opening_balance: 10, total_debit: 50, closing_balance: 60,
      rows: [
        { date: '2026-04-01', ref_code: 'B' },
        { date: '2026-04-01', ref_code: 'C' },
      ],
    });
  });

  it.each([
    ['2026-03-31T17:00:00Z', 2026, 4],
    ['2026-12-31T17:00:00Z', 2027, 1],
  ] as const)('looks up scorecard targets for the Vietnam month starting at %s', async (start, year, month) => {
    const query = {
      select: jest.fn().mockReturnThis(), addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(), getRawMany: async () => [], getMany: async () => [],
    };
    const repo = { createQueryBuilder: () => query, find: async () => [] };
    const find = jest.fn().mockResolvedValue([
      { user_id: 1, year, month, target_revenue: 100 },
      { user_id: 1, year, month: Number(month) + 1, target_revenue: 999 },
    ]);
    const service = Object.assign(Object.create(SalesService.prototype), {
      userRepo: { find: async () => [{ id: 1 }] }, targetRepo: { find },
      orderRepo: repo, customerRepo: repo, addNetSalesRevenue: jest.fn(),
    });
    const result = await service.calculateScorecardData(new Date(start), new Date(Date.parse(start) + 86400000));
    // Chỉ tiêu tra theo năm VN rồi chỉ cộng các tháng VN nằm trong kỳ (tháng khác không tính)
    expect(find).toHaveBeenCalledWith(expect.objectContaining({ where: { year } }));
    expect(result).toMatchObject([{ userId: 1, targetRevenue: 100 }]);
  });

  it('defaults sales targets to the Vietnam year', () => {
    jest.setSystemTime(new Date('2026-12-31T23:00:00Z'));
    const getTargets = jest.fn();
    const controller = Object.assign(Object.create(SalesController.prototype), { s: { getTargets } });
    controller.getTargets();
    expect(getTargets).toHaveBeenCalledWith(2027);
  });

  it('defaults the cash ledger to April and honors an explicit leap month', () => {
    const service = Object.create(CashAccountsService.prototype);
    expect(service.resolvePeriodDates({})).toEqual({
      month: '2026-04', dateFrom: '2026-04-01', dateTo: '2026-04-30',
    });
    expect(service.resolvePeriodDates({ month: '2024-02' })).toEqual({
      month: '2024-02', dateFrom: '2024-02-01', dateTo: '2024-02-29',
    });
    expect(() => service.resolvePeriodDates({ month: '2026-13' })).toThrow(BadRequestException);
  });
});
