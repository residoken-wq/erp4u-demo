jest.mock('sanitize-html', () => jest.fn((s: string) => s));

import { SalesService } from '../sales.service';
import { monthBoundsVN } from '../../common/business-date';

describe('SalesService.calculateMonthlyTrendData — thực thu sau hoàn tiền (36-05)', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-15T05:00:00Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function query(rows: { date: string; amount: string; reference_type: string }[]) {
    return {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue(rows),
    };
  }

  function setup(refundDate = '2026-01-10') {
    const income = query([{ date: '2026-01-03', amount: '100000', reference_type: 'SALES' }]);
    const refunds = query([{ date: refundDate, amount: '25000', reference_type: 'SALES_RETURN_REFUND' }]);
    const transRepo = {
      createQueryBuilder: jest.fn().mockReturnValueOnce(income).mockReturnValueOnce(refunds),
    };
    const assignedPaid = jest.fn().mockResolvedValue(42000);
    const service: SalesService = Object.assign(Object.create(SalesService.prototype), {
      orderRepo: { createQueryBuilder: () => query([]) },
      transRepo,
      getNetSalesRevenue: jest.fn().mockResolvedValue(0),
      sumOrderPaidRevenueInRange: assignedPaid,
    });
    const trend = (assignedToId?: number) => service['calculateMonthlyTrendData'](assignedToId);
    return { trend, income, refunds, transRepo, assignedPaid };
  }

  it('trừ SALES_RETURN_REFUND khỏi thu INCOME cùng tháng', async () => {
    const { trend, income } = setup();
    const months = await trend();
    expect(income.where).toHaveBeenCalledWith('t.type = :txType', { txType: 'INCOME' });
    expect(months).toContainEqual(expect.objectContaining({ month: '2026-01', paidRevenue: 75000 }));
  });

  it('chỉ trừ khoản hoàn ngày cuối năm vào tháng 12, giữ nguyên thu tháng 1', async () => {
    const { trend } = setup('2025-12-31');
    const months = await trend();
    expect(months).toContainEqual(expect.objectContaining({ month: '2025-12', paidRevenue: -25000 }));
    expect(months).toContainEqual(expect.objectContaining({ month: '2026-01', paidRevenue: 100000 }));
  });

  it('chỉ truy vấn hai loại phiếu chi hoàn tiền đã hoàn tất trong 12 tháng', async () => {
    const { trend, refunds } = setup();
    await trend();
    expect(refunds.where).toHaveBeenCalledWith('t.type = :txType', { txType: 'EXPENSE' });
    expect(refunds.andWhere).toHaveBeenCalledWith('t.reference_type IN (:...types)', {
      types: ['SALES_REFUND', 'SALES_RETURN_REFUND'],
    });
    expect(refunds.andWhere).toHaveBeenCalledWith('t.status = :status', { status: 'COMPLETED' });
    expect(refunds.andWhere).toHaveBeenCalledWith('t.date BETWEEN :start AND :end', {
      start: '2025-02-01', end: '2026-01-31',
    });
  });

  it('dùng thực thu từng tháng theo nhân viên, bỏ qua truy vấn thu và hoàn chung', async () => {
    const { trend, transRepo, assignedPaid } = setup();
    const months = await trend(7);
    const january = monthBoundsVN('2026-01');
    expect(assignedPaid).toHaveBeenCalledTimes(12);
    expect(assignedPaid).toHaveBeenCalledWith(january.start, january.end, 7);
    expect(transRepo.createQueryBuilder).not.toHaveBeenCalled();
    expect(months).toContainEqual(expect.objectContaining({ month: '2026-01', paidRevenue: 42000 }));
  });
});
