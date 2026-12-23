import { BadRequestException } from '@nestjs/common';
import { HrService } from '../hr.service';
import { Attendance, AttendanceStatus } from '../entities/attendance.entity';
import { LeaveStatus, LeaveType } from '../entities/leave-request.entity';
import { AttendanceCalcType } from '../entities/work-shift.entity';
import { Employee } from '../entities/employee.entity';

describe('GOLIVE-FIX17: HR attendance break deduction, daily payroll summary & deductions', () => {
  let service: HrService;
  let mockEmployeeRepo: any;
  let mockAttendanceRepo: any;
  let mockLeaveRepo: any;
  let mockPayslipRepo: any;

  const makeRepo = () => ({
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn((data) => ({ ...data })),
    save: jest.fn(async (data) => ({ id: data.id || 1, ...data })),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
  });

  beforeEach(() => {
    mockEmployeeRepo = makeRepo();
    mockAttendanceRepo = makeRepo();
    mockLeaveRepo = makeRepo();
    mockPayslipRepo = makeRepo();

    const manager = {
      query: jest.fn(),
      getRepository: (entity: any) => {
        if (entity === Attendance) return mockAttendanceRepo;
        if (entity === Employee) return mockEmployeeRepo;
        return mockPayslipRepo;
      },
      transaction: async (callback: any) => callback(manager),
    };
    mockPayslipRepo.manager = manager;
    mockAttendanceRepo.manager = manager;

    service = new HrService(
      mockEmployeeRepo,
      mockAttendanceRepo,
      mockLeaveRepo,
      makeRepo() as any,
      makeRepo() as any,
      mockPayslipRepo,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      { get: jest.fn() } as any,
      undefined,
      { sendMail: jest.fn().mockResolvedValue(true) } as any,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('35-10: HOURLY break deduction in attendance work_hours', () => {
    // Mốc giờ dựng tường minh theo +07:00 để kết quả không phụ thuộc múi giờ máy chạy test.
    const vn = (h: number, m: number) =>
      new Date(`2026-06-10T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+07:00`);
    const hourlyShift = {
      calc_type: AttendanceCalcType.HOURLY,
      break_start: '12:00',
      break_end: '13:00',
      work_hours: 8,
    };

    it('subtracts full break overlap when HOURLY shift covers break_start..break_end', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(vn(17, 0));

      mockAttendanceRepo.findOne.mockResolvedValue({
        id: 10,
        employee_id: 1,
        date: new Date(2026, 5, 10),
        check_in: vn(8, 0),
        check_out: null,
      });
      mockEmployeeRepo.findOne.mockResolvedValue({ id: 1, work_shift: hourlyShift });

      const res = await service.checkOut(1);
      expect((res as any).work_hours).toBe(8);
      expect((res as any).break_hours).toBe(1);
    });

    it('subtracts partial break overlap and never goes negative', () => {
      const partial = service.calculateAttendanceWorkHours(
        vn(8, 0),
        vn(12, 30),
        hourlyShift,
      );
      expect(partial).toBe(4);

      const insideBreak = service.calculateAttendanceWorkHours(
        vn(12, 15),
        vn(12, 45),
        hourlyShift,
      );
      expect(insideBreak).toBe(0);

      const noOverlap = service.calculateAttendanceWorkHours(
        vn(13, 0),
        vn(17, 30),
        hourlyShift,
      );
      expect(noOverlap).toBe(4.5);

      const inverted = service.calculateAttendanceWorkHours(
        vn(17, 0),
        vn(16, 0),
        hourlyShift,
      );
      expect(inverted).toBe(0);
    });

    it('does not subtract break when shift has no break configured', () => {
      const noBreak = service.calculateAttendanceWorkHours(
        vn(8, 0),
        vn(17, 0),
        { calc_type: AttendanceCalcType.HOURLY, break_start: null as any, break_end: null as any },
      );
      expect(noBreak).toBe(9);

      const partialConfig = service.calculateAttendanceWorkHours(
        vn(8, 0),
        vn(17, 0),
        { calc_type: AttendanceCalcType.HOURLY, break_start: '12:00', break_end: '' as any },
      );
      expect(partialConfig).toBe(9);
    });

    it('separates actual worked hours and deducted break hours on HOURLY summary and payslip', async () => {
      mockEmployeeRepo.findOne.mockResolvedValue({ id: 1, work_shift: hourlyShift });
      mockAttendanceRepo.find.mockResolvedValue([
        // 08:00-17:00 VN -> 8h làm, 1h nghỉ đã trừ
        { id: 1, employee_id: 1, date: '2026-06-01', check_in: vn(8, 0), check_out: vn(17, 0), work_hours: 8, break_hours: 1 },
        // 13:30-17:30 VN -> 4h làm, 0h nghỉ (không chạm khoảng nghỉ)
        { id: 2, employee_id: 1, date: '2026-06-02', check_in: vn(13, 30), check_out: vn(17, 30), work_hours: 4, break_hours: 0 },
        // 08:00-12:30 VN -> 4h làm, 0.5h nghỉ đã trừ
        { id: 3, employee_id: 1, date: '2026-06-03', check_in: vn(8, 0), check_out: vn(12, 30), work_hours: 4, break_hours: 0.5 },
      ]);
      mockLeaveRepo.find.mockResolvedValue([]);

      const summary = await service.getPayslipWorkSummary(1, 6, 2026);
      expect(summary.actual_work_days).toBe(16);
      expect(summary.break_hours).toBe(1.5);

      const payslip = await service.createPayslip({
        employee_id: 1,
        month: 6,
        year: 2026,
        base_salary: 50000,
        include_insurance: false,
      });
      expect(payslip.actual_work_days).toBe(16);
      expect(payslip.break_hours).toBe(1.5);
      expect(payslip.actual_salary).toBe(800000);
    });

    it('keeps attendance break_hours from check-out time even if shift break config changes later, and preserves null for legacy records', async () => {
      // Ca đã đổi giờ nghỉ sang 12:00-14:00, nhưng bản ghi chấm công cũ đã lưu work_hours=8, break_hours=1 lúc 12:00-13:00
      mockEmployeeRepo.findOne.mockResolvedValue({
        id: 1,
        work_shift: { ...hourlyShift, break_start: '12:00', break_end: '14:00' },
      });
      mockAttendanceRepo.find.mockResolvedValue([
        { id: 1, employee_id: 1, date: '2026-06-01', check_in: vn(8, 0), check_out: vn(17, 0), work_hours: 8, break_hours: 1 },
      ]);
      mockLeaveRepo.find.mockResolvedValue([]);

      const summary = await service.getPayslipWorkSummary(1, 6, 2026);
      expect(summary.actual_work_days).toBe(8);
      expect(summary.break_hours).toBe(1);

      // Bản ghi cũ có break_hours = null -> phiếu lương giữ break_hours = null (chưa có dữ liệu), không đoán 0
      mockAttendanceRepo.find.mockResolvedValue([
        { id: 2, employee_id: 1, date: '2026-06-02', check_in: vn(8, 0), check_out: vn(17, 0), work_hours: 8, break_hours: null },
      ]);
      const legacySummary = await service.getPayslipWorkSummary(1, 6, 2026);
      expect(legacySummary.actual_work_days).toBe(8);
      expect(legacySummary.break_hours).toBeNull();

      const legacyPayslip = await service.createPayslip({
        employee_id: 1,
        month: 6,
        year: 2026,
        base_salary: 50000,
        include_insurance: false,
      });
      expect(legacyPayslip.break_hours).toBeNull();
    });

    it('returns break_hours = 0 when HOURLY shift has no break or attendance never touches break', async () => {
      mockEmployeeRepo.findOne.mockResolvedValue({
        id: 2,
        work_shift: { calc_type: AttendanceCalcType.HOURLY, break_start: null, break_end: null, work_hours: 8 },
      });
      mockAttendanceRepo.find.mockResolvedValue([
        { id: 1, employee_id: 2, date: '2026-06-01', check_in: vn(8, 0), check_out: vn(17, 0), work_hours: 9, break_hours: 0 },
      ]);
      mockLeaveRepo.find.mockResolvedValue([]);

      const summary = await service.getPayslipWorkSummary(2, 6, 2026);
      expect(summary.actual_work_days).toBe(9);
      expect(summary.break_hours).toBe(0);
    });

    it('does not subtract break for DAILY shift', () => {
      const dailyHours = service.calculateAttendanceWorkHours(
        vn(8, 0),
        vn(17, 0),
        { ...hourlyShift, calc_type: AttendanceCalcType.DAILY },
      );
      expect(dailyHours).toBe(9);
    });

    it('recomputes work_hours and break_hours with break deduction in createAttendance and updateAttendance', async () => {
      mockEmployeeRepo.findOne.mockResolvedValue({ id: 1, work_shift: hourlyShift });
      const created = await service.createAttendance({
        employee_id: 1,
        date: '2026-06-10' as any,
        check_in: vn(8, 0),
        check_out: vn(17, 0),
        work_hours: 9,
        break_hours: 99,
      });
      expect(created.work_hours).toBe(8);
      expect(created.break_hours).toBe(1);

      mockAttendanceRepo.findOne.mockResolvedValueOnce({
        id: 22,
        employee_id: 1,
        date: '2026-06-10',
        check_in: vn(8, 0),
        check_out: vn(17, 0),
      });
      await service.updateAttendance(22, {
        check_out: vn(12, 30),
      });
      expect(mockAttendanceRepo.update).toHaveBeenCalledWith(
        22,
        expect.objectContaining({ work_hours: 4, break_hours: 0.5 }),
      );

      mockAttendanceRepo.findOne.mockResolvedValueOnce({
        id: 23,
        employee_id: 1,
        date: '2026-06-10',
        check_in: vn(8, 0),
        check_out: vn(17, 0),
        work_hours: 8,
        break_hours: 1,
      });
      await service.updateAttendance(23, {
        check_out: null as any,
      });
      expect(mockAttendanceRepo.update).toHaveBeenCalledWith(
        23,
        expect.objectContaining({ work_hours: 0, break_hours: null }),
      );
    });
  });

  describe('35-10: DAILY payslip work days from attendance & unpaid leave + OT info', () => {
    it('uses attendance days without double-deducting UNPAID leave days that have no attendance', async () => {
      mockEmployeeRepo.findOne.mockResolvedValue({
        id: 1,
        work_shift: { calc_type: AttendanceCalcType.DAILY, work_days_per_week: 6, work_hours: 8 },
      });
      mockAttendanceRepo.find.mockResolvedValue([
        { id: 1, employee_id: 1, date: '2026-06-01', status: AttendanceStatus.PRESENT, work_hours: 8 },
        { id: 2, employee_id: 1, date: '2026-06-01', status: AttendanceStatus.LATE, work_hours: 2 },
        { id: 3, employee_id: 1, date: '2026-06-02', status: AttendanceStatus.LATE, work_hours: 9.5 },
        { id: 4, employee_id: 1, date: '2026-06-03', status: AttendanceStatus.HALF_DAY, work_hours: 4 },
        { id: 5, employee_id: 1, date: '2026-06-04', status: AttendanceStatus.ABSENT, work_hours: 0 },
      ]);
      mockLeaveRepo.find.mockResolvedValue([
        {
          id: 1,
          employee_id: 1,
          leave_type: LeaveType.UNPAID,
          status: LeaveStatus.APPROVED,
          start_date: '2026-06-05',
          end_date: '2026-06-05',
          days: 1,
        },
        {
          id: 2,
          employee_id: 1,
          leave_type: LeaveType.UNPAID,
          status: LeaveStatus.PENDING,
          start_date: '2026-06-06',
          end_date: '2026-06-06',
          days: 1,
        },
      ]);

      // Attendance days: Jun 1 (1, capped from 2 records) + Jun 2 (1) + Jun 3 (0.5) + Jun 4 (0) = 2.5
      // Approved UNPAID leave on Jun 5 has no attendance -> already excluded, no extra deduction = 2.5
      // OT info: (9.5 - 8) = 1.5 hours (informational only, no pay added)
      const payslip = await service.createPayslip({
        employee_id: 1,
        month: 6,
        year: 2026,
        base_salary: 2600000,
        standard_work_days: 26,
        include_insurance: false,
      });

      expect(payslip.actual_work_days).toBe(2.5);
      expect(payslip.work_days_source).toBe('ATTENDANCE');
      expect(payslip.overtime_hours).toBe(1.5);
      // 2,600,000 / 26 * 2.5 = 250,000 (no OT pay added)
      expect(payslip.actual_salary).toBe(250000);
      expect(payslip.gross_income).toBe(250000);
    });

    it('removes attendance on a day covered by approved UNPAID leave (overlap only)', async () => {
      mockEmployeeRepo.findOne.mockResolvedValue({
        id: 5,
        work_shift: { calc_type: AttendanceCalcType.DAILY, work_days_per_week: 6, work_hours: 8 },
      });
      mockAttendanceRepo.find.mockResolvedValue([
        { id: 11, employee_id: 5, date: '2026-06-01', status: AttendanceStatus.PRESENT, work_hours: 8 },
        { id: 12, employee_id: 5, date: '2026-06-02', status: AttendanceStatus.PRESENT, work_hours: 8 },
        { id: 13, employee_id: 5, date: '2026-06-03', status: AttendanceStatus.HALF_DAY, work_hours: 4 },
      ]);
      mockLeaveRepo.find.mockResolvedValue([
        {
          id: 21, employee_id: 5, leave_type: LeaveType.UNPAID, status: LeaveStatus.APPROVED,
          start_date: '2026-06-02', end_date: '2026-06-04', days: 3,
        },
      ]);
      const summary = await service.getPayslipWorkSummary(5, 6, 2026, 26);
      // 2.5 attendance days, Jun 2 (1) + Jun 3 (0.5) overlap leave -> 1
      expect(summary.actual_work_days).toBe(1);
      expect(summary.work_days_source).toBe('ATTENDANCE');
    });

    it('falls back to standard_work_days when employee has no attendance records in period', async () => {
      mockEmployeeRepo.findOne.mockResolvedValue({
        id: 2,
        work_shift: { calc_type: AttendanceCalcType.DAILY, work_days_per_week: 6, work_hours: 8 },
      });
      mockAttendanceRepo.find.mockResolvedValue([]);
      mockLeaveRepo.find.mockResolvedValue([]);

      const payslip = await service.createPayslip({
        employee_id: 2,
        month: 6,
        year: 2026,
        base_salary: 10000000,
        include_insurance: false,
      });

      // June 2026 Mon-Sat = 26 days
      expect(payslip.standard_work_days).toBe(26);
      expect(payslip.actual_work_days).toBe(26);
      expect(payslip.work_days_source).toBe('STANDARD_FALLBACK');
      expect(payslip.overtime_hours).toBe(0);
      expect(payslip.actual_salary).toBe(10000000);
    });

    it('clips cross-month approved UNPAID leaves when falling back to standard_work_days', async () => {
      mockEmployeeRepo.findOne.mockResolvedValue({
        id: 3,
        work_shift: { calc_type: AttendanceCalcType.DAILY, work_days_per_week: 6, work_hours: 8 },
      });
      mockAttendanceRepo.find.mockResolvedValue([]);
      mockLeaveRepo.find.mockResolvedValue([
        {
          id: 7,
          employee_id: 3,
          leave_type: LeaveType.UNPAID,
          status: LeaveStatus.APPROVED,
          start_date: '2026-06-29',
          end_date: '2026-07-02',
          days: 4,
        },
      ]);

      const summary = await service.getPayslipWorkSummary(3, 6, 2026, 26);
      // June 29 + June 30 = 2 days in June
      expect(summary.unpaid_leave_days).toBe(2);
      expect(summary.actual_work_days).toBe(24);
      expect(summary.work_days_source).toBe('STANDARD_FALLBACK');
    });

    it('sums HOURLY attendance work_hours and records HOURLY_ATTENDANCE source', async () => {
      mockEmployeeRepo.findOne.mockResolvedValue({
        id: 4,
        work_shift: { calc_type: AttendanceCalcType.HOURLY, work_hours: 8 },
      });
      mockAttendanceRepo.find.mockResolvedValue([
        { id: 1, employee_id: 4, date: '2026-06-01', work_hours: 8 },
        { id: 2, employee_id: 4, date: '2026-06-02', work_hours: 10 },
      ]);

      const summary = await service.getPayslipWorkSummary(4, 6, 2026);
      expect(summary.actual_work_days).toBe(18);
      expect(summary.overtime_hours).toBe(2);
      expect(summary.work_days_source).toBe('HOURLY_ATTENDANCE');
    });
  });

  describe('35-11: Non-negative validation & server-side recalculation', () => {
    it.each([
      { union_fee: -1000 },
      { tax_income: -500 },
      { other_deductions: -1 },
      { union_fee: 'abc' as any },
      { bonus: -100 },
      { allowance_meal: -50 },
      { allowance_transport: -10 },
      { allowance_phone: -5 },
    ])('rejects invalid or negative financial field %o on create and update', async (badInput) => {
      const base = {
        employee_id: 1,
        month: 6,
        year: 2026,
        base_salary: 10000000,
        standard_work_days: 26,
        actual_work_days: 26,
      };
      await expect(service.createPayslip({ ...base, ...badInput })).rejects.toMatchObject({
        status: 400,
        message: 'Các khoản phụ cấp, thưởng và khấu trừ phải là số không âm.',
      });

      mockPayslipRepo.findOne.mockResolvedValueOnce({ id: 50, ...base });
      await expect(service.updatePayslip(50, badInput)).rejects.toMatchObject({
        status: 400,
        message: 'Các khoản phụ cấp, thưởng và khấu trừ phải là số không âm.',
      });
    });

    it('ignores client-supplied net_salary/actual_salary/gross_income on create and update', async () => {
      mockEmployeeRepo.findOne.mockResolvedValue({
        id: 1,
        work_shift: { calc_type: AttendanceCalcType.DAILY },
      });

      const created = await service.createPayslip({
        employee_id: 1,
        month: 6,
        year: 2026,
        base_salary: 10000000,
        standard_work_days: 26,
        actual_work_days: 26,
        include_insurance: false,
        union_fee: 100000,
        tax_income: 500000,
        other_deductions: 200000,
        net_salary: 99999999,
        actual_salary: 99999999,
        gross_income: 99999999,
      });
      expect(created.actual_salary).toBe(10000000);
      expect(created.gross_income).toBe(10000000);
      expect(created.net_salary).toBe(9200000);

      // Update with ONLY forged net_salary and note -> net_salary is stripped, only note updates
      mockPayslipRepo.findOne.mockResolvedValueOnce({
        id: 77,
        employee_id: 1,
        month: 6,
        year: 2026,
        net_salary: 9200000,
        is_paid: false,
        is_approved: false,
      });
      await service.updatePayslip(77, { net_salary: 99999999, note: 'Kiểm tra' });
      expect(mockPayslipRepo.update).toHaveBeenCalledWith(77, { note: 'Kiểm tra' });

      // Update deduction field -> server recalculates net_salary and ignores forged net_salary
      mockPayslipRepo.findOne.mockResolvedValueOnce({
        id: 77,
        employee_id: 1,
        month: 6,
        year: 2026,
        base_salary: 10000000,
        standard_work_days: 26,
        actual_work_days: 26,
        include_insurance: false,
        union_fee: 100000,
        tax_income: 500000,
        other_deductions: 200000,
        is_paid: false,
        is_approved: false,
      });
      const updated = await service.updatePayslip(77, {
        other_deductions: 300000,
        net_salary: 99999999,
      });
      expect(updated.net_salary).toBe(9100000);
    });
  });
});
