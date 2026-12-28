jest.mock('sanitize-html', () => jest.fn((s: string) => s));

import * as ExcelJS from 'exceljs';
import { SalesService } from '../../sales/sales.service';
import { UploadService } from '../../upload/upload.service';
import { HrService } from '../../hr/hr.service';
import { LeaveStatus, LeaveType } from '../../hr/entities/leave-request.entity';

describe('UTC-FIX3: VN month/date keys across Sales, Upload, HR (TZ-independent)', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  describe('1. SalesService forecast & monthly trend month keys at 00:30 VN on 1st of month', () => {
    function createSalesServiceMock() {
      const orderQuery = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([]),
      };
      return Object.assign(Object.create(SalesService.prototype), {
        FORECAST_WEIGHTS: { NEW: 0.1 },
        customerRepo: { find: jest.fn().mockResolvedValue([]) },
        orderRepo: {
          createQueryBuilder: () => orderQuery,
          find: jest.fn().mockResolvedValue([]),
        },
        transRepo: { find: jest.fn().mockResolvedValue([]) },
        getNetSalesRevenue: jest.fn().mockResolvedValue(0),
        getNetSalesRevenueByMonth: jest.fn().mockResolvedValue(new Map()),
      }) as SalesService;
    }

    it('uses VN month (2027-01) at 2026-12-31T17:30:00.000Z (00:30 VN on 2027-01-01)', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-31T17:30:00.000Z'));
      const service = createSalesServiceMock();

      const forecast = await (service as any).calculateForecastData();
      expect(forecast.map((m: any) => m.month)).toEqual([
        '2026-10',
        '2026-11',
        '2026-12',
        '2027-01',
        '2027-02',
        '2027-03',
      ]);
      expect(forecast.map((m: any) => m.label)).toEqual([
        'T10',
        'T11',
        'T12',
        'T1 (hiện tại)',
        'T2 (dự báo)',
        'T3 (dự báo)',
      ]);

      const trend = await (service as any).calculateMonthlyTrendData();
      expect(trend).toHaveLength(12);
      expect(trend[0].month).toBe('2026-02');
      expect(trend[0].label).toBe('T2/26');
      expect(trend[11].month).toBe('2027-01');
      expect(trend[11].label).toBe('T1/27');
    });

    it('uses VN month (2026-03) at 2026-02-28T17:30:00.000Z (00:30 VN on 2026-03-01)', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-02-28T17:30:00.000Z'));
      const service = createSalesServiceMock();

      const forecast = await (service as any).calculateForecastData();
      expect(forecast.map((m: any) => m.month)).toEqual([
        '2025-12',
        '2026-01',
        '2026-02',
        '2026-03',
        '2026-04',
        '2026-05',
      ]);

      const trend = await (service as any).calculateMonthlyTrendData();
      expect(trend[0].month).toBe('2025-04');
      expect(trend[11].month).toBe('2026-03');
    });
  });

  describe('2. UploadService.parseDateOnly Excel Date & string parsing', () => {
    const uploadService = Object.create(UploadService.prototype) as UploadService;

    it('parses ExcelJS UTC Date, serial number, and string formats to YYYY-MM-DD', async () => {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Sheet1');
      ws.addRow(['as_of_date']);
      ws.addRow([new Date(Date.UTC(2026, 2, 1))]); // 2026-03-01T00:00:00.000Z
      const buffer = Buffer.from(await wb.xlsx.writeBuffer());

      const parsed = await (uploadService as any).readExcelSheet(buffer, true);
      const cellValue = parsed.rows[0].values.as_of_date;
      expect(cellValue).toBeInstanceOf(Date);
      expect((uploadService as any).parseDateOnly(cellValue, parsed.date1904)).toBe('2026-03-01');

      // Excel 1900 serial for 2026-03-01: (Date.UTC(2026,2,1)/86400000) + 25569 = 46082
      expect((uploadService as any).parseDateOnly(46082, false)).toBe('2026-03-01');
      expect((uploadService as any).parseDateOnly('01/03/2026', false)).toBe('2026-03-01');
      expect((uploadService as any).parseDateOnly('2026-03-01', false)).toBe('2026-03-01');
    });
  });

  describe('3. HrService leave date range key expansion', () => {
    const hrService = Object.create(HrService.prototype) as HrService;

    it('expands unpaid and paid leave date keys across boundary 00:30 VN (T17:30:00Z prev day)', () => {
      const unpaidLeave = {
        status: LeaveStatus.APPROVED,
        leave_type: LeaveType.UNPAID,
        start_date: new Date('2026-02-28T17:30:00.000Z'), // 2026-03-01 00:30 VN
        end_date: '2026-03-02',
      } as any;

      const keys = (hrService as any).expandLeaveDateKeys(
        [unpaidLeave],
        '2026-02-28' /* kỳ gồm 28/02: cắt UTC nhầm sẽ lộ ra */,
        '2026-03-31',
      ) as Set<string>;
      expect(Array.from(keys)).toEqual(['2026-03-01', '2026-03-02']);

      const paidLeave = {
        status: LeaveStatus.APPROVED,
        leave_type: LeaveType.ANNUAL,
        start_date: new Date('2026-02-28T17:30:00.000Z'), // 2026-03-01 00:30 VN
        end_date: '2026-03-03',
        days: 3,
      } as any;

      const dailyMap = new Map<string, number>([['2026-03-02', 1]]);
      const paidDays = (hrService as any).countPaidLeaveDaysWithoutAttendance(
        [paidLeave],
        '2026-02-28',
        '2026-03-31',
        dailyMap,
        new Set(['2026-03-03']),
      );
      expect(paidDays).toBe(1);
    });
  });

  describe('4. SalesService.normalizeShiftBusinessDate (POS shift business_date)', () => {
    const salesService = Object.create(SalesService.prototype) as SalesService;

    it('converts 00:30 VN boundary Date (T17:30:00Z prev day) and local Date to VN business date', () => {
      expect((salesService as any).normalizeShiftBusinessDate(new Date('2026-02-28T17:30:00.000Z'))).toBe('2026-03-01');
      expect((salesService as any).normalizeShiftBusinessDate(new Date('2026-12-31T17:30:00.000Z'))).toBe('2027-01-01');
      expect((salesService as any).normalizeShiftBusinessDate(new Date(2026, 2, 1))).toBe('2026-03-01');
      expect((salesService as any).normalizeShiftBusinessDate('2026-02-28T17:30:00Z')).toBe('2026-03-01');
      expect((salesService as any).normalizeShiftBusinessDate('2026-03-01')).toBe('2026-03-01');
      expect((salesService as any).normalizeShiftBusinessDate(null)).toBe('');
      expect((salesService as any).normalizeShiftBusinessDate(undefined)).toBe('');
      expect((salesService as any).normalizeShiftBusinessDate(new Date(NaN))).toBe('');
    });

    it('allows POS checkout at 00:30 VN when shift.business_date is a Date at 17:30Z previous UTC day', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-02-28T17:30:00.000Z')); // 2026-03-01 00:30 VN

      const shift = {
        id: 71,
        shift_code: 'CA-DEMO-01',
        cashier_id: 1,
        status: 'OPEN',
        business_date: new Date('2026-02-28T17:30:00.000Z'),
      };
      const manager = {
        getRepository: jest.fn().mockReturnValue({
          findOne: jest.fn().mockResolvedValue(shift),
        }),
      } as any;
      const scopedSales = Object.assign(Object.create(SalesService.prototype), {
        systemService: { getValue: jest.fn().mockResolvedValue('true') },
      });

      // #620 thêm tham số ngày thao tác (manager, dto, currentDate, actor); hỗ trợ cả hai chữ ký để gộp theo thứ tự nào cũng đúng.
      const resolveShift = (scopedSales as any).resolvePosShiftForCheckoutInTx;
      const args = resolveShift.length >= 4
        ? [manager, { pos_shift_id: 71 }, '2026-03-01', { id: 1 }]
        : [manager, { pos_shift_id: 71 }, { id: 1 }];
      const resolvedShiftId = await resolveShift.apply(scopedSales, args);
      expect(resolvedShiftId).toBe(71);
    });
  });
});
