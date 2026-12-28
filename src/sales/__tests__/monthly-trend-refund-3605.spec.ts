jest.mock('sanitize-html', () => jest.fn((s: string) => s));

import { SalesService } from '../sales.service';
import { monthBoundsVN } from '../../common/business-date';

describe('SalesService paid revenue across KPI and monthly trends', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-15T05:00:00Z'));
  });
  afterEach(() => { jest.useRealTimers(); });

  function voucher(reference_type: string, amount: string, date = '2026-01-01', reference_code = 'SO-DEMO-01') {
    return {
      reference_type, amount, date, reference_code, status: 'COMPLETED',
      type: reference_type === 'SALES' ? 'INCOME' : 'EXPENSE',
    };
  }

  function setup(rows: ReturnType<typeof voucher>[]) {
    const orders = [
      { order_code: 'SO-DEMO-01', status: 'COMPLETED', assigned_to_id: 7 },
      { order_code: 'SO-DEMO-02', status: 'COMPLETED', assigned_to_id: 8 },
      { order_code: 'SO-DEMO-03', status: 'CANCELLED', assigned_to_id: 7 },
      { order_code: 'SO-DEMO-04', status: 'QUOTATION', assigned_to_id: 7 },
    ];
    const query = {
      select: jest.fn().mockReturnThis(), addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([]),
    };
    const orderRepo = {
      createQueryBuilder: () => query,
      find: jest.fn(({ where }) => orders.filter(o => !where.assigned_to_id || o.assigned_to_id === where.assigned_to_id)),
    };
    const find = jest.fn(({ where }) => {
      const [start, end] = where[0].date.value;
      return rows.filter(row => row.date >= start && row.date <= end);
    });
    const service: SalesService = Object.assign(Object.create(SalesService.prototype), {
      orderRepo, transRepo: { find }, getNetSalesRevenue: jest.fn().mockResolvedValue(0), getNetSalesRevenueByMonth: jest.fn().mockResolvedValue(new Map()),
    });
    const january = monthBoundsVN('2026-01');
    const kpi = (id?: number) => service['sumOrderPaidRevenueInRange'](january.start, january.end, id);
    const trend = (id?: number) => service['calculateMonthlyTrendData'](id);
    return { kpi, trend, find };
  }

  it.each([
    { income: '0', direct: '300', returned: '0', expected: -300 },
    { income: '0', direct: '0', returned: '300', expected: -300 },
    { income: '100', direct: '20', returned: '15', expected: 65 },
    { income: '10', direct: '20', returned: '15', expected: -25 },
    { income: '0.30', direct: '0.10', returned: '0.07', expected: 0.13 },
  ])('reports $expected for income $income and refunds $direct + $returned', async ({ income, direct, returned, expected }) => {
    const { kpi, trend } = setup([
      voucher('SALES', '1000', '2025-12-31'),
      voucher('SALES', income),
      voucher('SALES_REFUND', direct),
      voucher('SALES_RETURN_REFUND', returned, '2026-01-31'),
    ].filter(row => row.amount !== '0'));
    for (const id of [undefined, 7]) {
      await expect(kpi(id)).resolves.toBe(expected);
      const months = await trend(id);
      expect(months).toContainEqual(expect.objectContaining({ month: '2025-12', paidRevenue: 1000 }));
      expect(months).toContainEqual(expect.objectContaining({ month: '2026-01', paidRevenue: expected }));
    }
  });

  it('excludes cancelled, quotation and unknown orders and scopes allocations to the employee', async () => {
    const split = {
      ...voucher('SALES', '100'),
      allocations: [{ refCode: 'SO-DEMO-01', amount: 40 }, { refCode: 'SO-DEMO-02', amount: 60 }],
    };
    const { kpi, trend, find } = setup([
      split, voucher('SALES', '200', '2026-01-01', 'SO-DEMO-03'),
      voucher('SALES_REFUND', '30', '2026-01-01', 'SO-DEMO-04'),
      voucher('SALES_RETURN_REFUND', '20', '2026-01-01', 'UNKNOWN'),
    ]);
    await expect(kpi()).resolves.toBe(100);
    await expect(kpi(7)).resolves.toBe(40);
    expect((await trend())[11].paidRevenue).toBe(100);
    expect((await trend(7))[11].paidRevenue).toBe(40);
    const { where } = find.mock.calls[3][0];
    expect(where).toHaveLength(4);
    expect(where[0].reference_code.value).toEqual(['SO-DEMO-01']);
    for (const condition of where) {
      expect(condition.status).toBe('COMPLETED');
      expect(condition.date.value).toEqual(['2025-02-01', '2026-01-31']);
      if (condition.type === 'EXPENSE') {
        expect(condition.reference_type.value).toEqual(['SALES_REFUND', 'SALES_RETURN_REFUND']);
      }
    }
    expect(where.map(condition => condition.type)).toEqual(['INCOME', 'INCOME', 'EXPENSE', 'EXPENSE']);
  });
});
