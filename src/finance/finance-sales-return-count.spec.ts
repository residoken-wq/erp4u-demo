import { FinanceController } from './finance.controller';
import { SalesReturnService } from '../sales/sales-return.service';

describe('GET finance/sales-returns count_only', () => {
  const rows = [
    { status: 'RECEIVED', owner: 1, return_code: 'DEMO_1' },
    { status: 'RECEIVED', owner: 2, return_code: 'DEMO21' },
    { status: 'COMPLETED', owner: 1, customer_name: 'Khách hàng Demo 01' },
    { status: 'APPROVED', owner: 1, order_code: 'SO-DEMO' },
  ];

  it.each([
    [false, 'RECEIVED', '', 2],
    [true, 'RECEIVED', '', 1],
    [true, 'ALL', '', 2],
    [false, undefined, '', 3],
    [false, 'ALL', ' demo_1 ', 1],
    [true, undefined, ' KHÁCH ', 1],
    [true, 'RECEIVED', 'DEMO21', 0],
  ] as const)('restricted=%s status=%s search=%s', async (restricted, status, search, expected) => {
    const user = { id: 1 };
    const predicate = jest.fn().mockResolvedValue(restricted
      ? { sql: 'owner.seller_id = :id', parameters: { id: user.id } }
      : null);
    const matching = (options: any) =>
      rows.filter(row => options.where.status.value.includes(row.status));
    const repo = {
      find: jest.fn(matching),
      count: jest.fn(options => matching(options).length),
      createQueryBuilder: jest.fn(() => {
        let selected = rows;
        return {
          setFindOptions(options: any) { selected = matching(options); return this; },
          innerJoin(table: string, alias: string, condition: string) {
            expect([table, alias, condition]).toEqual(['sales_orders', 'owner', 'owner.id = sr.sales_order_id']);
            return this;
          },
          andWhere(sql: string, params: { id: number }) {
            expect(sql).toBe('owner.seller_id = :id');
            selected = selected.filter(row => row.owner === params.id);
            return this;
          },
          getMany: () => selected,
          getCount: () => selected.length,
        };
      }),
    };
    const enrich = jest.fn(list => list);
    const service = Object.assign(Object.create(SalesReturnService.prototype), {
      returnRepo: repo, ownerScope: { predicate }, enrichReturnsWithAccountingData: enrich,
    });
    const controller = new FinanceController({} as any, service);
    const list = await controller.listSalesReturnsForFinance(status, search, { user });
    expect(list).toHaveLength(expected);
    const result = await controller.listSalesReturnsForFinance(status, search, { user }, '1');
    expect(result).toEqual({ count: (list as unknown[]).length });
    expect(predicate).toHaveBeenCalledTimes(2);
    expect(predicate).toHaveBeenNthCalledWith(2, user, 'owner');
    expect(enrich).toHaveBeenCalledTimes(1);
    if (!restricted && !search) expect(repo.count).toHaveBeenCalledTimes(1);
  });
});
