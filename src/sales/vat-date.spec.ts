import { SalesService } from './sales.service';

describe('VAT invoice date in email and invoice history', () => {
  const format = SalesService.prototype.formatVatDate;
  it('crosses midnight in Vietnam for both ISO and Date inputs', () => {
    expect(format('2026-11-30T16:59:59.999Z')).toBe('30/11/2026');
    expect(format('2026-11-30T17:00:00.000Z')).toBe('01/12/2026');
    expect(format(new Date('2026-12-31T17:00:00Z'))).toBe('01/01/2027');
  });

  it('preserves calendar values from the provider', () => {
    expect(format('2026-12-01')).toBe('01/12/2026');
    expect(format('1/12/2026')).toBe('01/12/2026');
  });
});

describe('order reporting periods', () => {
  const rows = [
    { order_date: new Date('2026-11-30T16:59:59Z') },
    { order_date: new Date('2026-11-30T17:00:00Z') },
  ];
  const query = {
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(rows),
  };
  const service = Object.assign(Object.create(SalesService.prototype), {
    orderRepo: { createQueryBuilder: () => query },
    loadOrdersPaymentInfo: jest.fn().mockResolvedValue({
      receivables: new Map(rows.map(row => [row, { paidAmount: 0, netAmount: 0, basePaidAmount: 0 }])),
    }),
  });

  it('uses a half-open December in Vietnam', async () => {
    await service.findOrdersByFilters({ year: 2026, month: 12 });
    expect(query.andWhere).toHaveBeenCalledWith('order.order_date >= :start AND order.order_date < :nextStart', {
      start: new Date('2026-11-30T17:00:00Z'), nextStart: new Date('2026-12-31T17:00:00Z'),
    });
  });

  it('uses the VN month even without a year', async () => {
    await service.findOrdersByFilters({ month: 12 });
    expect(service.loadOrdersPaymentInfo).toHaveBeenLastCalledWith([rows[1]]);
  });
});
