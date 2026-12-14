import { DataSource } from 'typeorm';
import { dateBoundsVN } from '../../common/business-date';
import { SalesService } from '../sales.service';

describe('SalesService net revenue', () => {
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
    expect(sql).toContain('o.assigned_to_id = :revenueOwnerId');
    expect(query.getParameters()).toEqual({
      netSalesStart: start,
      netSalesEnd: end,
      revenueExcludedStatuses: ['QUOTATION', 'CANCELLED'],
      revenueReturnStatuses: ['RECEIVED', 'COMPLETED'],
      revenueOwnerId: 7,
    });
  });
});
