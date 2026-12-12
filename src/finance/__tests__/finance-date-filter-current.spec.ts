jest.mock('sanitize-html', () => jest.fn((s: string) => s));

import { FinanceService } from '../finance.service';
import { monthRangeVN } from '../../common/business-date';

describe('FinanceService — Date Filter & SO Profit Current Behavior (TEST-COV13)', () => {
  function createHarness() {
    const transFind = jest.fn().mockResolvedValue([]);
    const orderFind = jest.fn().mockResolvedValue([]);

    const transRepo: any = {
      find: transFind,
    };
    const orderRepo: any = {
      find: orderFind,
    };
    const productsService: any = {
      getCostBreakdowns: jest.fn().mockResolvedValue({}),
    };
    const salesReturnService: any = {
      getOrderReturnFinancialSummaryMap: jest.fn().mockResolvedValue(new Map()),
    };

    const service: FinanceService = Object.assign(
      Object.create(FinanceService.prototype),
      {
        transRepo,
        orderRepo,
        productsService,
        salesReturnService,
      },
    );

    return { service, transFind, orderFind };
  }

  describe('getAllTransactions & getFinancialReport month/year boundaries', () => {
    it('lọc thu chi tháng 12 lấy hai biên bằng toISOString trên mốc 00:00 giờ tiến trình', async () => {
      const { service, transFind } = createHarness();

      await service.getAllTransactions('2026-12');

      const expectedFrom = new Date(2026, 11, 1).toISOString().split('T')[0];
      const expectedTo = new Date(2026, 12, 0).toISOString().split('T')[0];

      expect(transFind).toHaveBeenCalledTimes(1);
      const callArg = transFind.mock.calls[0][0];
      expect(callArg.where.date.value).toEqual([expectedFrom, expectedTo]);

      // Trên TZ=UTC: hai biên ngày lịch khớp 2026-12-01..2026-12-31
      // Trên TZ=UTC+7: hai biên bị dịch về 2026-11-30..2026-12-30
      if (new Date(2026, 11, 1).getTimezoneOffset() === 0) {
        expect(callArg.where.date.value).toEqual(['2026-12-01', '2026-12-31']);
      } else if (new Date(2026, 11, 1).getTimezoneOffset() === -420) {
        expect(callArg.where.date.value).toEqual(['2026-11-30', '2026-12-30']);
      }
    });

    it('báo cáo tháng 12 lấy biên theo ngày UTC của nửa đêm tiến trình', async () => {
      const { service, transFind } = createHarness();

      await service.getFinancialReport('2026-12');

      const expectedFrom = new Date(2026, 11, 1).toISOString().split('T')[0];
      const expectedTo = new Date(2026, 12, 0).toISOString().split('T')[0];

      expect(transFind).toHaveBeenCalledTimes(1);
      const callArg = transFind.mock.calls[0][0];
      expect(callArg.where.is_accounting).toBe(true);
      expect(callArg.where.date.value).toEqual([expectedFrom, expectedTo]);

      if (new Date(2026, 11, 1).getTimezoneOffset() === 0) {
        expect(callArg.where.date.value).toEqual(['2026-12-01', '2026-12-31']);
      }
    });

    it('báo cáo năm 2026 lấy biên theo ngày UTC của đầu và cuối năm tiến trình', async () => {
      const { service, transFind } = createHarness();

      await service.getFinancialReport(undefined, '2026');

      const expectedFrom = new Date(2026, 0, 1).toISOString().split('T')[0];
      const expectedTo = new Date(2026, 11, 31).toISOString().split('T')[0];

      expect(transFind).toHaveBeenCalledTimes(1);
      const callArg = transFind.mock.calls[0][0];
      expect(callArg.where.is_accounting).toBe(true);
      expect(callArg.where.date.value).toEqual([expectedFrom, expectedTo]);

      if (new Date(2026, 0, 1).getTimezoneOffset() === 0) {
        expect(callArg.where.date.value).toEqual(['2026-01-01', '2026-12-31']);
      } else if (new Date(2026, 0, 1).getTimezoneOffset() === -420) {
        expect(callArg.where.date.value).toEqual(['2025-12-31', '2026-12-30']);
      }
    });

    it.skip('BUG: lọc thu chi và báo cáo tháng/năm phải dùng biên ngày lịch VN từ monthRangeVN, không dịch ngày theo TZ máy chủ', async () => {
      const { service, transFind } = createHarness();
      const range = monthRangeVN('2026-12');

      await service.getAllTransactions('2026-12');
      await service.getFinancialReport('2026-12');

      expect(range.dates).toEqual({ start: '2026-12-01', nextStart: '2027-01-01' });
      expect(transFind.mock.calls[0][0].where.date.value).toEqual(['2026-12-01', '2026-12-31']);
      expect(transFind.mock.calls[1][0].where.date.value).toEqual(['2026-12-01', '2026-12-31']);
    });
  });

  describe('getSOProfitList month boundary on timestamp order_date', () => {
    it('lợi nhuận SO tháng 12 truyền hai chuỗi YYYY-MM-DD vào Between trên timestamp order_date (mất đơn sau 00:00 ngày cuối tháng)', async () => {
      const { service, orderFind } = createHarness();

      await service.getSOProfitList('2026-12');

      const expectedFrom = new Date(2026, 11, 1).toISOString().split('T')[0];
      const expectedTo = new Date(2026, 12, 0).toISOString().split('T')[0];

      expect(orderFind).toHaveBeenCalledTimes(1);
      const callArg = orderFind.mock.calls[0][0];
      expect(callArg.where.order_date.type).toBe('between');
      expect(callArg.where.order_date.value).toEqual([expectedFrom, expectedTo]);

      // Ngay cả khi TZ=UTC, cận trên là chuỗi '2026-12-31' (= 2026-12-31 00:00:00) thay vì < 2027-01-01T00:00:00+07:00
      if (new Date(2026, 11, 1).getTimezoneOffset() === 0) {
        expect(callArg.where.order_date.value).toEqual(['2026-12-01', '2026-12-31']);
      }
    });

    it.skip('BUG: lợi nhuận SO phải lọc timestamp order_date trong nửa khoảng VN [monthRangeVN.timestamps.start, monthRangeVN.timestamps.nextStart) để giữ đủ đơn ngày cuối tháng và đầu ngày VN', async () => {
      const { service, orderFind } = createHarness();
      const range = monthRangeVN('2026-12');

      await service.getSOProfitList('2026-12');

      expect(range.timestamps.start.toISOString()).toBe('2026-11-30T17:00:00.000Z');
      expect(range.timestamps.nextStart.toISOString()).toBe('2026-12-31T17:00:00.000Z');
      const callArg = orderFind.mock.calls[0][0];
      expect(callArg.where.order_date.value).toEqual([
        range.timestamps.start,
        range.timestamps.nextStart,
      ]);
    });
  });
});
