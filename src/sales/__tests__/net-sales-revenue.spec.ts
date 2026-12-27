import { DataSource } from 'typeorm';
import { dateBoundsVN } from '../../common/business-date';
import {
  INTERNAL_PRODUCTION_CUSTOMER_NAME,
  INTERNAL_PRODUCTION_CUSTOMER_PARAM,
  excludeInternalProductionSql,
} from '../internal-production-order';
import { SalesService } from '../sales.service';

describe('SalesService net revenue & analytics internal-order exclusion', () => {
  it('uses sale date for gross revenue and receipt date for returns, including returns of earlier sales', async () => {
    const dataSource = new DataSource({ type: 'postgres' });
    const query = dataSource.createQueryBuilder().from('sales_orders', 'o');
    jest.spyOn(query, 'getRawOne').mockResolvedValue({ total: '-250.00' });
    const service = Object.assign(Object.create(SalesService.prototype), {
      orderRepo: { createQueryBuilder: () => query },
    }) as SalesService;
    const { start, end } = dateBoundsVN('2026-12-01', '2026-12-31');

    expect(await service.getNetSalesRevenue(start, end, 7)).toBe(-250);

    const sql = query.getQuery();
    expect(sql).toContain('SUM(CASE WHEN o.order_date BETWEEN :netSalesStart AND :netSalesEnd THEN o.total_amount ELSE 0 END)');
    expect(sql).toContain('- COALESCE(SUM(returned.amount), 0)');
    expect(sql).toContain('SUM(sr.total_received_amount)');
    expect(sql).toContain('GROUP BY sr.sales_order_id');
    expect(sql).toContain('COALESCE(sr.received_at, sr.completed_at) BETWEEN :netSalesStart AND :netSalesEnd');
    expect(sql).toContain('OR returned.source_id IS NOT NULL');
    expect(sql).toContain('o.status NOT IN (:...revenueExcludedStatuses)');
    expect(sql).toContain(excludeInternalProductionSql('o'));
    expect(sql).toContain('o.assigned_to_id = :revenueOwnerId');
    expect(query.getParameters()).toEqual({
      netSalesStart: start,
      netSalesEnd: end,
      revenueExcludedStatuses: ['QUOTATION', 'CANCELLED'],
      revenueReturnStatuses: ['RECEIVED', 'COMPLETED'],
      [INTERNAL_PRODUCTION_CUSTOMER_PARAM]: INTERNAL_PRODUCTION_CUSTOMER_NAME,
      revenueOwnerId: 7,
    });
  });

  it('excludes internal production orders in calculateTopProductsData via addNetSalesRevenue', async () => {
    const dataSource = new DataSource({ type: 'postgres' });
    const query = dataSource.createQueryBuilder().from('sales_order_items', 'i');
    const innerJoin = jest.spyOn(query, 'innerJoin').mockReturnThis();
    const leftJoin = jest.spyOn(query, 'leftJoin');
    leftJoin.mockImplementation(function (this: any, ...args: any[]) {
      if (typeof args[0] === 'string') return this;
      return DataSource.prototype.createQueryBuilder.call(dataSource).leftJoin.apply(this, args as any);
    });
    jest.spyOn(query, 'getRawMany').mockResolvedValue([
      { sku: 'SP-01', productName: 'Sản phẩm Demo', category: '', totalQuantity: '5', totalRevenue: '500', orderCount: '1' },
    ]);
    const service = Object.assign(Object.create(SalesService.prototype), {
      itemRepo: { createQueryBuilder: () => query },
    }) as any;
    const { start, end } = dateBoundsVN('2026-12-01', '2026-12-31');

    const result = await service.calculateTopProductsData(start, end);

    expect(innerJoin).toHaveBeenCalledWith('i.order', 'o');
    expect(query.getQuery()).toContain(excludeInternalProductionSql('o'));
    expect(query.getParameters()[INTERNAL_PRODUCTION_CUSTOMER_PARAM]).toBe(INTERNAL_PRODUCTION_CUSTOMER_NAME);
    expect(result).toEqual([
      { sku: 'SP-01', productName: 'Sản phẩm Demo', category: '', totalQuantity: 5, totalRevenue: 500, orderCount: 1 },
    ]);
  });
});
