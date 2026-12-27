import { DataSource } from 'typeorm';
import { SalesService, TOP_CATEGORY_EXPR, TOP_PRODUCT_CATEGORY_EXPR } from '../sales.service';

describe('calculateTopCategoriesData & calculateTopProductsData — danh mục từ category_link', () => {
  it('Top Danh mục: join category_link, ưu tiên cat.name → p.category → Chưa phân loại, group theo (cat.id, expr) để không gộp nhầm danh mục trùng tên', async () => {
    const dataSource = new DataSource({ type: 'postgres' });
    const qb = dataSource.createQueryBuilder().from('sales_order_items', 'i');
    const leftJoinSpy = jest.spyOn(qb, 'leftJoin').mockImplementation(function (this: any, ...args: any[]) {
      if (typeof args[0] === 'string') return this;
      return DataSource.prototype.createQueryBuilder.call(dataSource).leftJoin.apply(this, args as any);
    });
    jest.spyOn(qb, 'innerJoin').mockReturnThis();
    jest.spyOn(qb, 'getRawMany').mockResolvedValue([
      { categoryId: 10, category: 'Dưa Huỳnh Long', totalQuantity: '12', totalRevenue: '2400000', orderCount: '3' },
      { categoryId: 11, category: 'Dưa Huỳnh Long', totalQuantity: '4', totalRevenue: '800000', orderCount: '1' },
      { categoryId: null, category: 'Danh mục cũ', totalQuantity: '2', totalRevenue: '300000', orderCount: '1' },
      { categoryId: null, category: 'Chưa phân loại', totalQuantity: '3', totalRevenue: '300000', orderCount: '2' },
    ]);

    const service = Object.assign(Object.create(SalesService.prototype), {
      itemRepo: { createQueryBuilder: () => qb },
    }) as any;

    const rows = await service.calculateTopCategoriesData(new Date('2026-12-01'), new Date('2026-12-31'));

    expect(TOP_CATEGORY_EXPR).toBe(
      "COALESCE(NULLIF(TRIM(cat.name), ''), NULLIF(TRIM(p.category), ''), 'Chưa phân loại')",
    );
    expect(leftJoinSpy).toHaveBeenCalledWith('i.product', 'p');
    expect(leftJoinSpy).toHaveBeenCalledWith('p.category_link', 'cat');

    const sql = qb.getQuery();
    expect(sql).toContain('cat.id');
    expect(sql).toContain(TOP_CATEGORY_EXPR);
    expect(sql).toContain('GROUP BY cat.id');

    expect(rows).toEqual([
      { categoryId: 10, category: 'Dưa Huỳnh Long', totalQuantity: 12, totalRevenue: 2400000, orderCount: 3 },
      { categoryId: 11, category: 'Dưa Huỳnh Long', totalQuantity: 4, totalRevenue: 800000, orderCount: 1 },
      { categoryId: null, category: 'Danh mục cũ', totalQuantity: 2, totalRevenue: 300000, orderCount: 1 },
      { categoryId: null, category: 'Chưa phân loại', totalQuantity: 3, totalRevenue: 300000, orderCount: 2 },
    ]);
  });

  it('Top Sản phẩm: join category_link, trả tên danh mục từ category_link và fallback chuỗi cũ hoặc rỗng', async () => {
    const dataSource = new DataSource({ type: 'postgres' });
    const qb = dataSource.createQueryBuilder().from('sales_order_items', 'i');
    const leftJoinSpy = jest.spyOn(qb, 'leftJoin').mockImplementation(function (this: any, ...args: any[]) {
      if (typeof args[0] === 'string') return this;
      return DataSource.prototype.createQueryBuilder.call(dataSource).leftJoin.apply(this, args as any);
    });
    jest.spyOn(qb, 'innerJoin').mockReturnThis();
    jest.spyOn(qb, 'getRawMany').mockResolvedValue([
      { sku: 'DHL-01', productName: 'Dưa Huỳnh Long A', category: 'Dưa Huỳnh Long', totalQuantity: '10', totalRevenue: '2000000', orderCount: '2' },
      { sku: 'OLD-01', productName: 'SP cũ', category: 'Danh mục cũ', totalQuantity: '1', totalRevenue: '100000', orderCount: '1' },
      { sku: 'NONE-01', productName: 'SP chưa gắn', category: '', totalQuantity: '1', totalRevenue: '50000', orderCount: '1' },
    ]);

    const service = Object.assign(Object.create(SalesService.prototype), {
      itemRepo: { createQueryBuilder: () => qb },
    }) as any;

    const rows = await service.calculateTopProductsData(new Date('2026-12-01'), new Date('2026-12-31'));

    expect(TOP_PRODUCT_CATEGORY_EXPR).toBe(
      "COALESCE(NULLIF(TRIM(cat.name), ''), NULLIF(TRIM(p.category), ''), '')",
    );
    expect(leftJoinSpy).toHaveBeenCalledWith('i.product', 'p');
    expect(leftJoinSpy).toHaveBeenCalledWith('p.category_link', 'cat');

    const sql = qb.getQuery();
    expect(sql).toContain(TOP_PRODUCT_CATEGORY_EXPR);

    expect(rows).toEqual([
      { sku: 'DHL-01', productName: 'Dưa Huỳnh Long A', category: 'Dưa Huỳnh Long', totalQuantity: 10, totalRevenue: 2000000, orderCount: 2 },
      { sku: 'OLD-01', productName: 'SP cũ', category: 'Danh mục cũ', totalQuantity: 1, totalRevenue: 100000, orderCount: 1 },
      { sku: 'NONE-01', productName: 'SP chưa gắn', category: '', totalQuantity: 1, totalRevenue: 50000, orderCount: 1 },
    ]);
  });
});
