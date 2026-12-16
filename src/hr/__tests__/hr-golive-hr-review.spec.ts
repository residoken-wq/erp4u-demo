import { BadRequestException } from '@nestjs/common';
import { HrService } from '../hr.service';
import { Attendance, AttendanceStatus } from '../entities/attendance.entity';
import { LeaveStatus, LeaveType } from '../entities/leave-request.entity';
import { AttendanceCalcType } from '../entities/work-shift.entity';
import { Employee } from '../entities/employee.entity';

describe('GOLIVE-HR-REVIEW-FIX: paid leave, dual work-day numbers, VN break window, OT, cleared check-out', () => {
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
  const dailyShift = {
    calc_type: AttendanceCalcType.DAILY,
    work_days_per_week: 6,
    work_hours: 8,
    break_start: '12:00',
    break_end: '13:00',
  };
  const vnAt = (date: string, clock: string) => new Date(`${date}T${clock}:00+07:00`);

  describe('paid leave in ATTENDANCE mode', () => {
    it('adds approved paid leave on dates without positive attendance and keeps UNPAID overlap rule', async () => {
      mockEmployeeRepo.findOne.mockResolvedValue({ id: 1, full_name: 'Nhân viên Test 01', work_shift: dailyShift });
      mockAttendanceRepo.find.mockResolvedValue([
        { id: 1, employee_id: 1, date: '2026-06-01', status: AttendanceStatus.PRESENT, work_hours: 8 },
        { id: 2, employee_id: 1, date: '2026-06-02', status: AttendanceStatus.PRESENT, work_hours: 8 },
        { id: 3, employee_id: 1, date: '2026-06-03', status: AttendanceStatus.HALF_DAY, work_hours: 4 },
        { id: 4, employee_id: 1, date: '2026-06-04', status: AttendanceStatus.ABSENT, work_hours: 0 },
      ]);
      mockLeaveRepo.find.mockResolvedValue([
        // ANNUAL Jun 2..5 (4 ngày): Jun 2 đã có công -> không cộng; Jun 3 nửa ngày còn thiếu; Jun 4, Jun 5 đủ ngày
        { id: 1, employee_id: 1, leave_type: LeaveType.ANNUAL, status: LeaveStatus.APPROVED, start_date: '2026-06-02', end_date: '2026-06-05', days: 4 },
        // SICK nửa ngày Jun 8
        { id: 2, employee_id: 1, leave_type: LeaveType.SICK, status: LeaveStatus.APPROVED, start_date: '2026-06-08', end_date: '2026-06-08', days: 0.5 },
        // MATERNITY khai 2 ngày trên khoảng 4 ngày lịch -> tối đa 2
        { id: 3, employee_id: 1, leave_type: LeaveType.MATERNITY, status: LeaveStatus.APPROVED, start_date: '2026-06-15', end_date: '2026-06-18', days: 2 },
        // OTHER trùng ngày UNPAID -> không cộng
        { id: 4, employee_id: 1, leave_type: LeaveType.OTHER, status: LeaveStatus.APPROVED, start_date: '2026-06-20', end_date: '2026-06-20', days: 1 },
        { id: 5, employee_id: 1, leave_type: LeaveType.UNPAID, status: LeaveStatus.APPROVED, start_date: '2026-06-20', end_date: '2026-06-20', days: 1 },
        // Đơn chưa duyệt không được tính
        { id: 6, employee_id: 1, leave_type: LeaveType.ANNUAL, status: LeaveStatus.PENDING, start_date: '2026-06-22', end_date: '2026-06-22', days: 1 },
      ]);

      const summary = await service.getPayslipWorkSummary(1, 6, 2026, 26);
      // Chấm công: 1 + 1 + 0.5 + 0 = 2.5; nghỉ có lương: 0.5 + 1 + 1 + 0.5 + 2 = 5
      expect(summary.attendance_days).toBe(2.5);
      expect(summary.paid_leave_days).toBe(5);
      expect(summary.actual_work_days).toBe(7.5);
      expect(summary.attendance_based_days).toBe(7.5);
      expect(summary.work_days_source).toBe('ATTENDANCE');
      expect(mockLeaveRepo.find).toHaveBeenCalledWith({
        where: { employee_id: 1, status: LeaveStatus.APPROVED },
      });
    });

    it('clips a cross-month paid leave to the period and never exceeds its declared days', async () => {
      mockEmployeeRepo.findOne.mockResolvedValue({ id: 2, work_shift: dailyShift });
      mockAttendanceRepo.find.mockResolvedValue([
        { id: 1, employee_id: 2, date: '2026-06-01', status: AttendanceStatus.PRESENT, work_hours: 8 },
      ]);
      mockLeaveRepo.find.mockResolvedValue([
        { id: 1, employee_id: 2, leave_type: LeaveType.ANNUAL, status: LeaveStatus.APPROVED, start_date: '2026-06-29', end_date: '2026-07-03', days: 5 },
        { id: 2, employee_id: 2, leave_type: LeaveType.SICK, status: LeaveStatus.APPROVED, start_date: '2026-05-25', end_date: '2026-06-10', days: 3 },
      ]);
      const summary = await service.getPayslipWorkSummary(2, 6, 2026, 26);
      // ANNUAL: Jun 29, 30 = 2; SICK: khai 3 ngày (< 17 ngày lịch) -> tối đa 3 trong kỳ (Jun 2..4)
      expect(summary.paid_leave_days).toBe(5);
      expect(summary.actual_work_days).toBe(6);
    });

    it('leaves STANDARD_FALLBACK unchanged when there is no attendance', async () => {
      mockEmployeeRepo.findOne.mockResolvedValue({ id: 3, work_shift: dailyShift });
      mockAttendanceRepo.find.mockResolvedValue([]);
      mockLeaveRepo.find.mockResolvedValue([
        { id: 1, employee_id: 3, leave_type: LeaveType.ANNUAL, status: LeaveStatus.APPROVED, start_date: '2026-06-02', end_date: '2026-06-03', days: 2 },
        { id: 2, employee_id: 3, leave_type: LeaveType.UNPAID, status: LeaveStatus.APPROVED, start_date: '2026-06-10', end_date: '2026-06-10', days: 1 },
      ]);
      const summary = await service.getPayslipWorkSummary(3, 6, 2026, 26);
      expect(summary.work_days_source).toBe('STANDARD_FALLBACK');
      expect(summary.actual_work_days).toBe(25);
      expect(summary.standard_based_days).toBe(25);
      expect(summary.attendance_based_days).toBe(2);
    });
  });

  describe('attendance_based_days vs standard_based_days', () => {
    it('returns both numbers when a single stray attendance row switches to ATTENDANCE mode', async () => {
      mockEmployeeRepo.findOne.mockResolvedValue({ id: 4, work_shift: dailyShift });
      mockAttendanceRepo.find.mockResolvedValue([
        { id: 1, employee_id: 4, date: '2026-06-01', status: AttendanceStatus.PRESENT, work_hours: 8 },
      ]);
      mockLeaveRepo.find.mockResolvedValue([]);
      const summary = await service.getPayslipWorkSummary(4, 6, 2026, 26);
      expect(summary.work_days_source).toBe('ATTENDANCE');
      expect(summary.actual_work_days).toBe(1);
      expect(summary.attendance_based_days).toBe(1);
      expect(summary.standard_based_days).toBe(26);
    });

    it('standard_based_days deducts unpaid leave, ABSENT days and half of HALF_DAY days without double counting', async () => {
      mockEmployeeRepo.findOne.mockResolvedValue({ id: 5, work_shift: dailyShift });
      mockAttendanceRepo.find.mockResolvedValue([
        { id: 1, employee_id: 5, date: '2026-06-01', status: AttendanceStatus.ABSENT, work_hours: 0 },
        { id: 2, employee_id: 5, date: '2026-06-02', status: AttendanceStatus.HALF_DAY, work_hours: 4 },
        { id: 3, employee_id: 5, date: '2026-06-03', status: AttendanceStatus.HALF_DAY, work_hours: 4 },
        { id: 4, employee_id: 5, date: '2026-06-03', status: AttendanceStatus.HALF_DAY, work_hours: 4 },
        // ABSENT trùng ngày nghỉ không lương: chỉ trừ một lần (qua nghỉ không lương)
        { id: 5, employee_id: 5, date: '2026-06-10', status: AttendanceStatus.ABSENT, work_hours: 0 },
      ]);
      mockLeaveRepo.find.mockResolvedValue([
        { id: 1, employee_id: 5, leave_type: LeaveType.UNPAID, status: LeaveStatus.APPROVED, start_date: '2026-06-10', end_date: '2026-06-11', days: 2 },
      ]);
      const summary = await service.getPayslipWorkSummary(5, 6, 2026, 26);
      // 26 - 2 (không lương) - 1 (ABSENT Jun 1) - 0.5 (HALF_DAY Jun 2) = 22.5
      expect(summary.standard_based_days).toBe(22.5);
      // Chấm công: 0 + 0.5 + 1 + 0 = 1.5
      expect(summary.attendance_based_days).toBe(1.5);
      expect(summary.actual_work_days).toBe(1.5);
    });

    it('never returns a negative standard_based_days and returns null for HOURLY shifts', async () => {
      mockEmployeeRepo.findOne.mockResolvedValue({ id: 6, work_shift: dailyShift });
      mockAttendanceRepo.find.mockResolvedValue([]);
      mockLeaveRepo.find.mockResolvedValue([
        { id: 1, employee_id: 6, leave_type: LeaveType.UNPAID, status: LeaveStatus.APPROVED, start_date: '2026-06-01', end_date: '2026-06-30', days: 30 },
      ]);
      const summary = await service.getPayslipWorkSummary(6, 6, 2026, 26);
      expect(summary.standard_based_days).toBe(0);

      mockEmployeeRepo.findOne.mockResolvedValue({ id: 7, work_shift: { ...dailyShift, calc_type: AttendanceCalcType.HOURLY } });
      mockAttendanceRepo.find.mockResolvedValue([
        { id: 1, employee_id: 7, date: '2026-06-01', work_hours: 6 },
      ]);
      const hourly = await service.getPayslipWorkSummary(7, 6, 2026, 26);
      expect(hourly.standard_based_days).toBeNull();
      expect(hourly.attendance_based_days).toBe(6);
    });
  });

  describe('break window on the Vietnam business date', () => {
    const hourlyShift = { calc_type: AttendanceCalcType.HOURLY, break_start: '12:00', break_end: '13:00' };

    it('deducts the 12:00-13:00 +07:00 break regardless of process TZ', () => {
      const originalTz = process.env.TZ;
      try {
        for (const tz of ['UTC', 'America/New_York', 'Asia/Ho_Chi_Minh']) {
          process.env.TZ = tz;
          // 08:00-17:00 VN = 01:00Z-10:00Z
          expect(service.calculateAttendanceWorkHours(
            new Date('2026-06-10T01:00:00.000Z'),
            new Date('2026-06-10T10:00:00.000Z'),
            hourlyShift,
          )).toBe(8);
          // 00:30-05:00 VN (17:30Z hôm trước): không chạm giờ nghỉ trưa VN
          expect(service.calculateAttendanceWorkHours(
            new Date('2026-06-09T17:30:00.000Z'),
            new Date('2026-06-09T22:00:00.000Z'),
            hourlyShift,
          )).toBe(4.5);
          // 12:30-14:00 VN: trùng 30 phút
          expect(service.calculateAttendanceWorkHours(
            new Date('2026-06-10T05:30:00.000Z'),
            new Date('2026-06-10T07:00:00.000Z'),
            hourlyShift,
          )).toBe(1);
        }
      } finally {
        if (originalTz === undefined) delete process.env.TZ;
        else process.env.TZ = originalTz;
      }
    });

    it('handles an overnight break window on the VN business date', () => {
      const night = { calc_type: AttendanceCalcType.HOURLY, break_start: '23:30', break_end: '00:30' };
      // 22:00 Jun 10 -> 06:00 Jun 11 VN = 15:00Z -> 23:00Z
      expect(service.calculateAttendanceWorkHours(
        new Date('2026-06-10T15:00:00.000Z'),
        new Date('2026-06-10T23:00:00.000Z'),
        night,
      )).toBe(7);
    });
  });

  describe('overtime for DAILY shifts', () => {
    it('deducts the shift break overlap before comparing to shift work_hours', async () => {
      mockEmployeeRepo.findOne.mockResolvedValue({ id: 8, work_shift: dailyShift });
      mockAttendanceRepo.find.mockResolvedValue([
        // 08:00-17:00 VN, lưu 9h thô -> trừ 1h nghỉ = 8h, không làm thêm
        { id: 1, employee_id: 8, date: '2026-06-01', status: AttendanceStatus.PRESENT, work_hours: 9, check_in: vnAt('2026-06-01', '08:00'), check_out: vnAt('2026-06-01', '17:00') },
        // 08:00-19:00 VN, lưu 11h -> 10h, làm thêm 2h
        { id: 2, employee_id: 8, date: '2026-06-02', status: AttendanceStatus.PRESENT, work_hours: 11, check_in: vnAt('2026-06-02', '08:00'), check_out: vnAt('2026-06-02', '19:00') },
        // Không có giờ vào/ra: dùng work_hours như cũ
        { id: 3, employee_id: 8, date: '2026-06-03', status: AttendanceStatus.PRESENT, work_hours: 8.5 },
      ]);
      mockLeaveRepo.find.mockResolvedValue([]);
      const summary = await service.getPayslipWorkSummary(8, 6, 2026, 26);
      expect(summary.overtime_hours).toBe(2.5);
    });

    it('does not deduct the break twice for HOURLY shifts (work_hours already net)', async () => {
      mockEmployeeRepo.findOne.mockResolvedValue({ id: 9, work_shift: { ...dailyShift, calc_type: AttendanceCalcType.HOURLY } });
      mockAttendanceRepo.find.mockResolvedValue([
        { id: 1, employee_id: 9, date: '2026-06-01', work_hours: 10, check_in: vnAt('2026-06-01', '08:00'), check_out: vnAt('2026-06-01', '19:00') },
      ]);
      mockLeaveRepo.find.mockResolvedValue([]);
      const summary = await service.getPayslipWorkSummary(9, 6, 2026, 26);
      expect(summary.overtime_hours).toBe(2);
    });
  });

  describe('updateAttendance with cleared check_out', () => {
    it('resets work_hours to 0 when check_out is cleared to null', async () => {
      mockAttendanceRepo.findOne.mockResolvedValueOnce({
        id: 30,
        employee_id: 1,
        date: '2026-06-10',
        check_in: vnAt('2026-06-10', '08:00'),
        check_out: vnAt('2026-06-10', '17:00'),
        work_hours: 9,
      });
      await service.updateAttendance(30, { check_out: null as any });
      expect(mockAttendanceRepo.update).toHaveBeenCalledWith(
        30,
        expect.objectContaining({ check_out: null, work_hours: 0 }),
      );
    });

    it('leaves work_hours alone when neither check_in nor check_out changes', async () => {
      mockAttendanceRepo.findOne.mockResolvedValueOnce({
        id: 31, employee_id: 1, date: '2026-06-10',
        check_in: vnAt('2026-06-10', '08:00'), check_out: null, work_hours: 0,
      });
      await service.updateAttendance(31, { notes: 'Ghi chú test' } as any);
      expect(mockAttendanceRepo.update).toHaveBeenCalledWith(31, { notes: 'Ghi chú test' });
    });
  });
});
