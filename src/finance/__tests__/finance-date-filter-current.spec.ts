import { aggregateBuilder } from './finance-aggregate.mock';
jest.mock('sanitize-html', () => jest.fn((s: string) => s));

import { FinanceService } from '../finance.service';
import { monthBoundsVN, yearBoundsVN } from '../../common/business-date';

describe('FinanceService — Date Filter & SO Profit VN Boundaries (FIX-RPT1)', () => {
  const originalTz = process.env.TZ;

  afterEach(() => {
    if (originalTz === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = originalTz;
    }
  });
  function createHarness() {
    const transFind = jest.fn().mockResolvedValue([]);
    const orderFind = jest.fn().mockResolvedValue([]);

    const transRepo: any = {
      find: transFind,
      createQueryBuilder: aggregateBuilder([]),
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

    return { service, transFind, orderFind, builders: transRepo.createQueryBuilder.mock.results };
  }

  describe('getAllTransactions & getFinancialReport month/year boundaries', () => {
    it.each(['UTC', 'Asia/Ho_Chi_Minh'])(
      'lọc thu chi và báo cáo tháng/năm dùng chuỗi YYYY-MM-DD thuần không dịch theo TZ (%s)',
      async (tz) => {
        process.env.TZ = tz;
        const { service, transFind, builders } = createHarness();

        await service.getAllTransactions('2026-01');
        await service.getAllTransactions('2028-02');
        await service.getFinancialReport('2026-12');
        await service.getFinancialReport(undefined, '2026');

        expect(transFind.mock.calls[0][0].where.date.value).toEqual(['2026-01-01', '2026-01-31']);
        expect(transFind.mock.calls[1][0].where.date.value).toEqual(['2028-02-01', '2028-02-29']);
        expect(builders[0].value.getParameters().is_accounting).toBe(true);
        expect(builders[0].value.getParameters().date.value).toEqual(['2026-12-01', '2026-12-31']);
        expect(builders[1].value.getParameters().date.value).toEqual(
          [yearBoundsVN(2026).startDate, yearBoundsVN(2026).endDate],
        );
      },
    );
  });

  describe('getSOProfitList month boundary on timestamp order_date', () => {
    it.each(['UTC', 'Asia/Ho_Chi_Minh'])(
      'lợi nhuận SO lọc timestamp order_date theo biên ngày VN [00:00:00.000+07:00, 23:59:59.999+07:00] trên TZ=%s',
      async (tz) => {
        process.env.TZ = tz;
        const { service, orderFind } = createHarness();
        const range = monthBoundsVN(2026, 12);

        await service.getSOProfitList('2026-12');

        expect(range.start.toISOString()).toBe('2026-11-30T17:00:00.000Z');
        expect(range.end.toISOString()).toBe('2026-12-31T16:59:59.999Z');
        const callArg = orderFind.mock.calls[0][0];
        expect(callArg.where.order_date.type).toBe('between');
        expect(callArg.where.order_date.value).toEqual([range.start, range.end]);
      },
    );
  });
});
