import { SalesService, TOP_CATEGORY_EXPR } from '../sales.service';

describe('calculateTopCategoriesData — nhóm danh mục trống', () => {
  it('dùng cùng một biểu thức chuẩn hoá NULL/chuỗi rỗng cho SELECT và GROUP BY', async () => {
    const calls: { select: string[]; groupBy: string[] } = { select: [], groupBy: [] };
    const qb: any = {
      select: jest.fn((expr: string) => { calls.select.push(expr); return qb; }),
      addSelect: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      leftJoin: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      groupBy: jest.fn((expr: string) => { calls.groupBy.push(expr); return qb; }),
      orderBy: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      getRawMany: jest.fn(async () => [
        { category: 'Chưa phân loại', totalQuantity: '3', totalRevenue: '300', orderCount: '2' },
      ]),
    };
    const service = Object.assign(Object.create(SalesService.prototype), {
      itemRepo: { createQueryBuilder: () => qb },
      addNetSalesRevenue: jest.fn(() => 'TRUE'),
    }) as any;

    const rows = await service.calculateTopCategoriesData(new Date('2026-12-01'), new Date('2026-12-31'));

    expect(TOP_CATEGORY_EXPR).toContain("NULLIF(TRIM(p.category), '')");
    expect(calls.select[0]).toBe(TOP_CATEGORY_EXPR);
    expect(calls.groupBy).toEqual([TOP_CATEGORY_EXPR]);
    expect(rows).toEqual([{ category: 'Chưa phân loại', totalQuantity: 3, totalRevenue: 300, orderCount: 2 }]);
  });
});
