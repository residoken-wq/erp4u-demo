import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { HrService } from '../hr.service';
import { Attendance, AttendanceStatus } from '../entities/attendance.entity';
import { LeaveRequest, LeaveStatus, LeaveType } from '../entities/leave-request.entity';
import { AttendanceCalcType } from '../entities/work-shift.entity';
import { Employee } from '../entities/employee.entity';
import { PAYSLIP_PERIOD_UNIQUE_INDEX } from '../entities/payslip.entity';
import { HR_PAYROLL_PERIOD_LOCK_NAMESPACE } from '../../common/advisory-lock-keys';

describe('HrService Payroll, Leave & Attendance (Unit Tests / TEST-COV6)', () => {
  let service: HrService;
  let mockEmployeeRepo: any;
  let mockAttendanceRepo: any;
  let mockLeaveRepo: any;
  let mockEntitlementRepo: any;
  let mockPayslipRepo: any;
  let mockShiftRepo: any;
  let payrollLock: jest.Mock;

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
    mockEntitlementRepo = makeRepo();
    mockPayslipRepo = makeRepo();
    payrollLock = jest.fn();
    const manager = {
      query: payrollLock,
      getRepository: entity => {
        if (entity === Attendance) return mockAttendanceRepo;
        if (entity === LeaveRequest) return mockLeaveRepo;
        if (entity === Employee) return mockEmployeeRepo;
        return mockPayslipRepo;
      },
      transaction: async callback => callback(manager),
    };
    mockPayslipRepo.manager = manager;
    mockAttendanceRepo.manager = manager;
    mockLeaveRepo.manager = manager;
    mockShiftRepo = makeRepo();

    service = new HrService(
      mockEmployeeRepo,
      mockAttendanceRepo,
      mockLeaveRepo,
      mockEntitlementRepo,
      makeRepo() as any, // assetRepo
      mockPayslipRepo,
      makeRepo() as any, // trainingRepo
      mockShiftRepo,
      makeRepo() as any, // jobPostRepo
      makeRepo() as any, // candidateRepo
      makeRepo() as any, // assessmentRepo
      makeRepo() as any, // interviewRepo
      makeRepo() as any, // reviewQuestionRepo
      makeRepo() as any, // reviewCampaignRepo
      makeRepo() as any, // employeeReviewRepo
      makeRepo() as any, // activityLogRepo
      { get: jest.fn() } as any,
      undefined,
      { sendMail: jest.fn().mockResolvedValue(true) } as any,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('WorkShift & Employee basics', () => {
    it('performs shift CRUD operations', async () => {
      mockShiftRepo.find.mockResolvedValue([{ id: 1, name: 'Ca hành chính' }]);
      await expect(service.findAllShifts()).resolves.toEqual([{ id: 1, name: 'Ca hành chính' }]);

      const created = await service.createShift({ name: 'Ca sáng', start_time: '08:00' });
      expect(created.name).toBe('Ca sáng');

      mockShiftRepo.findOne.mockResolvedValue({ id: 1, name: 'Ca tối' });
      await expect(service.updateShift(1, { name: 'Ca tối' })).resolves.toEqual({ id: 1, name: 'Ca tối' });

      await expect(service.deleteShift(1)).resolves.toEqual({ affected: 1 });
    });

    it('throws NotFoundException when employee does not exist and handles employee CRUD', async () => {
      mockEmployeeRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.findOneEmployee(404)).rejects.toThrow(
        new NotFoundException('Employee not found'),
      );

      mockEmployeeRepo.find.mockResolvedValue([{ id: 1, full_name: 'Nhân viên Test 01' }]);
      await expect(service.findAllEmployees()).resolves.toHaveLength(1);

      mockEmployeeRepo.findOne.mockResolvedValue({ id: 1, user_id: 9, full_name: 'Nhân viên Test 01' });
      await expect(service.findEmployeeByUserId(9)).resolves.toMatchObject({ id: 1 });

      const emp = await service.createEmployee({ full_name: 'Nhân viên Test 02' });
      expect(emp.full_name).toBe('Nhân viên Test 02');

      const updated = await service.updateEmployee(1, { full_name: 'Nhân viên Test 01' });
      expect(updated.id).toBe(1);

      await expect(service.deleteEmployee(1)).resolves.toEqual({ affected: 1 });
    });
  });

  describe('Attendance (checkIn, checkOut, CRUD)', () => {
    it('blocks new check-in and manual records for a paid employee and month', async () => {
      jest.useFakeTimers().setSystemTime(new Date(2026, 5, 10, 8, 10));
      mockPayslipRepo.find.mockResolvedValue([{ is_paid: false }, { is_paid: true }]);

      await expect(service.checkIn(1)).rejects.toThrow(ConflictException);
      const juneDate = '2026-06-10' as unknown as Date;
      await expect(service.createAttendance({ employee_id: 1, date: juneDate })).rejects.toThrow(ConflictException);
      expect(mockPayslipRepo.find).toHaveBeenCalledTimes(2);
      expect(mockPayslipRepo.find).toHaveBeenCalledWith({
        where: { employee_id: 1, month: 6, year: 2026 },
        lock: { mode: 'pessimistic_write' },
        order: { id: 'ASC' },
      });
      expect(mockAttendanceRepo.save).not.toHaveBeenCalled();

      mockPayslipRepo.find.mockResolvedValue([{ is_paid: false }]);
      const julyDate = '2026-07-01' as unknown as Date;
      await expect(service.createAttendance({ employee_id: 1, date: julyDate })).resolves.toMatchObject({
        employee_id: 1,
        date: julyDate,
      });
      expect(mockPayslipRepo.find).toHaveBeenLastCalledWith({
        where: { employee_id: 1, month: 7, year: 2026 },
        lock: { mode: 'pessimistic_write' },
        order: { id: 'ASC' },
      });
    });

    it('returns active session message if employee already checked in today without checkout', async () => {
      const active = { id: 10, employee_id: 1, check_in: new Date(), check_out: null };
      mockAttendanceRepo.findOne.mockResolvedValue(active);

      const res = await service.checkIn(1);

      expect(res).toEqual({
        message: 'Đang trong ca làm việc (chưa check-out)',
        attendance: active,
      });
      expect(mockAttendanceRepo.save).not.toHaveBeenCalled();
    });

    it('marks checkIn as PRESENT when within work_shift tolerance and LATE when past tolerance', async () => {
      jest.useFakeTimers();
      mockAttendanceRepo.findOne.mockResolvedValue(null);
      mockEmployeeRepo.findOne.mockResolvedValue({
        id: 1,
        work_shift: { start_time: '08:00', late_tolerance_minutes: 15 },
      });

      // 08:10 VN time => within 08:15 => PRESENT
      jest.setSystemTime(new Date('2026-06-10T08:10:00+07:00'));
      const onTime = await service.checkIn(1);
      expect((onTime as any).status).toBe(AttendanceStatus.PRESENT);

      // 08:20 VN time => past 08:15 => LATE
      jest.setSystemTime(new Date('2026-06-10T08:20:00+07:00'));
      const late = await service.checkIn(1);
      expect((late as any).status).toBe(AttendanceStatus.LATE);
    });

    it('uses 9 AM fallback when employee has no work_shift', async () => {
      jest.useFakeTimers();
      mockAttendanceRepo.findOne.mockResolvedValue(null);
      mockEmployeeRepo.findOne.mockResolvedValue({ id: 2, work_shift: null });

      jest.setSystemTime(new Date('2026-06-10T09:05:00+07:00'));
      const res = await service.checkIn(2);
      expect((res as any).status).toBe(AttendanceStatus.LATE);
    });

    it('checkOut throws NotFoundException when no check-in record exists today', async () => {
      mockAttendanceRepo.findOne.mockResolvedValue(null);

      await expect(service.checkOut(1)).rejects.toThrow(
        new NotFoundException('No check-in record for today'),
      );
    });

    it('checkOut returns message if already checked out today', async () => {
      const done = { id: 12, employee_id: 1, check_in: new Date(), check_out: new Date() };
      mockAttendanceRepo.findOne.mockResolvedValue(done);

      await expect(service.checkOut(1)).resolves.toEqual({
        message: 'Already checked out today',
        attendance: done,
      });
    });

    it('checkOut calculates work_hours rounded to 2 decimal places', async () => {
      jest.useFakeTimers();
      const checkInTime = new Date(2026, 5, 10, 8, 0, 0);
      const checkOutTime = new Date(2026, 5, 10, 12, 30, 0);
      jest.setSystemTime(checkOutTime);

      mockAttendanceRepo.findOne.mockResolvedValue({
        id: 15,
        employee_id: 1,
        date: new Date(2026, 5, 10),
        check_in: checkInTime,
        check_out: null,
      });
      mockPayslipRepo.find.mockResolvedValue([]);

      const res = await service.checkOut(1);
      expect((res as any).work_hours).toBe(4.5);
    });

    it('filters findAttendances by employeeId and month/year', async () => {
      await service.findAttendances(3, 6, 2026);
      expect(mockAttendanceRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ employee_id: 3, date: expect.anything() }),
        }),
      );
    });

    it('throws NotFoundException on updateAttendance when record missing', async () => {
      mockAttendanceRepo.findOne.mockResolvedValue(null);
      await expect(service.updateAttendance(999, { note: 'Test' })).rejects.toThrow(
        new NotFoundException('Không tìm thấy chấm công.'),
      );
    });
  });

  describe('Leave requests & leave balance', () => {
    it('createLeave computes days from start_date..end_date, clamps minimum to 0.5, and forces PENDING', async () => {
      const res1 = await service.createLeave({
        employee_id: 1,
        start_date: '2026-06-01' as any,
        end_date: '2026-06-03' as any,
        status: LeaveStatus.APPROVED,
      });
      expect(res1.days).toBe(3);
      expect(res1.status).toBe(LeaveStatus.PENDING);

      const res2 = await service.createLeave({
        employee_id: 1,
        days: 0.1,
      });
      expect(res2.days).toBe(0.5);
    });

    it('approveLeave handles missing, idempotency, conflict, approve, and reject with reason', async () => {
      mockLeaveRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.approveLeave(404, 1, true)).rejects.toThrow(
        new NotFoundException('Leave request not found'),
      );

      const alreadyApproved = {
        id: 2,
        employee_id: 1,
        start_date: '2026-06-01',
        end_date: '2026-06-01',
        status: LeaveStatus.APPROVED,
      };
      mockLeaveRepo.findOne.mockResolvedValueOnce(alreadyApproved);
      await expect(service.approveLeave(2, 9, true)).resolves.toEqual(alreadyApproved);
      expect(mockLeaveRepo.save).not.toHaveBeenCalled();

      mockLeaveRepo.findOne.mockResolvedValueOnce({ ...alreadyApproved });
      await expect(service.approveLeave(2, 9, false, 'Trễ')).rejects.toThrow(
        new ConflictException('Đơn nghỉ phép đã được xử lý.'),
      );

      const pending = {
        id: 3,
        employee_id: 1,
        start_date: '2026-06-02',
        end_date: '2026-06-02',
        status: LeaveStatus.PENDING,
      };
      mockLeaveRepo.findOne.mockResolvedValueOnce(pending);
      const rejected = await service.approveLeave(3, 9, false, 'Thiếu người trực');
      expect(rejected.status).toBe(LeaveStatus.REJECTED);
      expect(rejected.reject_reason).toBe('Thiếu người trực');
      expect(rejected.approved_by_id).toBe(9);
    });

    it('deleteLeave blocks non-pending requests and deletes pending ones', async () => {
      mockLeaveRepo.findOne.mockResolvedValueOnce({
        id: 4,
        status: LeaveStatus.APPROVED,
        employee_id: 1,
        start_date: '2026-06-01',
        end_date: '2026-06-01',
      });
      await expect(service.deleteLeave(4)).rejects.toThrow(
        new ConflictException('Đơn nghỉ phép đã được xử lý.'),
      );

      mockLeaveRepo.findOne.mockResolvedValueOnce({
        id: 5,
        status: LeaveStatus.PENDING,
        employee_id: 1,
        start_date: '2026-06-01',
        end_date: '2026-06-01',
      });
      await expect(service.deleteLeave(5)).resolves.toEqual({ affected: 1 });
      expect(mockLeaveRepo.delete).toHaveBeenCalledWith(5);
    });

    it('createEntitlement updates existing record or inserts new one', async () => {
      mockEntitlementRepo.findOne
        .mockResolvedValueOnce({ id: 20, employee_id: 1, year: 2026 })
        .mockResolvedValueOnce({ id: 20, employee_id: 1, year: 2026, annual_days: 14, carried_days: 2 });

      const updated = await service.createEntitlement({
        employee_id: 1,
        year: 2026,
        annual_days: 14,
        carried_days: 2,
      });
      expect(mockEntitlementRepo.update).toHaveBeenCalledWith(20, { annual_days: 14, carried_days: 2 });
      expect(updated.annual_days).toBe(14);

      mockEntitlementRepo.findOne.mockResolvedValueOnce(null);
      const created = await service.createEntitlement({
        employee_id: 2,
        year: 2026,
        annual_days: 12,
        carried_days: 0,
      });
      expect(mockEntitlementRepo.save).toHaveBeenCalled();
      expect(created.annual_days).toBe(12);
    });

    it('getLeaveBalance defaults to 12 annual days when no entitlement and filters approved leaves by year', async () => {
      mockEntitlementRepo.findOne.mockResolvedValueOnce(null);
      mockLeaveRepo.find.mockResolvedValueOnce([
        { start_date: '2026-03-10', days: 1.5, leave_type: LeaveType.ANNUAL, status: LeaveStatus.APPROVED },
        { start_date: '2025-12-20', days: 5, leave_type: LeaveType.ANNUAL, status: LeaveStatus.APPROVED },
      ]);

      const bal = await service.getLeaveBalance(1, 2026);
      expect(bal).toEqual({
        year: 2026,
        annual_days: 12,
        carried_days: 0,
        total_days: 12,
        used_days: 1.5,
        remaining_days: 10.5,
      });
    });
  });

  describe('Payslip calculation & updates', () => {
    it('35-03A: rejects a second creation for the same employee, month and year', async () => {
      const period = { employee_id: 1, month: 6, year: 2026 };
      const draft = { ...period, base_salary: 2600000, actual_work_days: 20 };
      const first = await service.createPayslip(draft);
      expect(first).toMatchObject(period);
      mockPayslipRepo.findOne.mockResolvedValueOnce(first);

      await expect(service.createPayslip({ ...draft, bonus: 100000 })).rejects.toThrow(ConflictException);
      expect(mockPayslipRepo.findOne).toHaveBeenLastCalledWith({ where: period });
      expect(mockPayslipRepo.save).toHaveBeenCalledTimes(1);
    });

    it('locks the employee and period before checking for a duplicate payslip', async () => {
      mockPayslipRepo.findOne.mockResolvedValue({ id: 20, is_approved: false, is_paid: false });

      await expect(service.createPayslip({ employee_id: 1, month: 6, year: 2026 }))
        .rejects.toThrow(ConflictException);

      expect(payrollLock).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock'), [
        HR_PAYROLL_PERIOD_LOCK_NAMESPACE, '1:2026:6',
      ]);
      expect(mockPayslipRepo.findOne).toHaveBeenCalledWith({ where: { employee_id: 1, month: 6, year: 2026 } });
      expect(payrollLock.mock.invocationCallOrder[0]).toBeLessThan(mockPayslipRepo.findOne.mock.invocationCallOrder[0]);
      expect(mockPayslipRepo.save).not.toHaveBeenCalled();
    });

    it('returns a conflict if the database rejects a concurrent edit to an occupied period', async () => {
      mockPayslipRepo.findOne.mockResolvedValue({ id: 20, employee_id: 1, month: 6, year: 2026 });
      const duplicate = Object.assign(new Error('duplicate payslip'), {
        code: '23505', constraint: PAYSLIP_PERIOD_UNIQUE_INDEX,
      });
      mockPayslipRepo.update.mockRejectedValue(new QueryFailedError('UPDATE payslips', [], duplicate));

      await expect(service.updatePayslip(20, { month: 7 })).rejects.toThrow(ConflictException);
    });

    it('calculates DAILY payslip with rounding to 1000, insurance on base_salary, and net_salary', async () => {
      mockEmployeeRepo.findOne.mockResolvedValue({
        id: 1,
        work_shift: { calc_type: AttendanceCalcType.DAILY },
      });

      const payslip = await service.createPayslip({
        employee_id: 1,
        month: 6,
        year: 2026,
        base_salary: 10000000,
        standard_work_days: 26,
        actual_work_days: 24,
        allowance_meal: 500000,
        allowance_transport: 300000,
        allowance_phone: 200000,
        bonus: 1000000,
        union_fee: 100000,
        tax_income: 200000,
        other_deductions: 50000,
      });

      // 10,000,000 / 26 * 24 = 9,230,769.23 -> 9,231,000
      expect(payslip.actual_salary).toBe(9231000);
      expect(payslip.gross_income).toBe(11231000);
      expect(payslip.bhxh_company).toBe(1750000);
      expect(payslip.bhyt_company).toBe(300000);
      expect(payslip.bhtn_company).toBe(100000);
      expect(payslip.bhxh_employee).toBe(800000);
      expect(payslip.bhyt_employee).toBe(150000);
      expect(payslip.bhtn_employee).toBe(100000);
      // Net: 11,231,000 - (800,000 + 150,000 + 100,000 + 100,000 + 200,000 + 50,000) = 9,831,000
      expect(payslip.net_salary).toBe(9831000);
    });

    it('calculates HOURLY payslip using raw pre-rounding salary as insurance base', async () => {
      mockEmployeeRepo.findOne.mockResolvedValue({
        id: 2,
        work_shift: { calc_type: AttendanceCalcType.HOURLY },
      });

      const payslip = await service.createPayslip({
        employee_id: 2,
        month: 6,
        year: 2026,
        base_salary: 50000,
        actual_work_days: 100.01, // raw 5,000,500 -> actual_salary rounds to 5,001,000
      });

      expect(payslip.actual_salary).toBe(5001000);
      expect(payslip.bhxh_company).toBe(Math.round(5000500 * 0.175));
      expect(payslip.bhxh_employee).toBe(Math.round(5000500 * 0.08));
      expect(payslip.bhyt_employee).toBe(Math.round(5000500 * 0.015));
      expect(payslip.bhtn_employee).toBe(Math.round(5000500 * 0.01));
    });

    it('sets all insurance fields to 0 when include_insurance is false and handles 0 work days', async () => {
      const payslip = await service.createPayslip({
        employee_id: 1,
        month: 6,
        year: 2026,
        base_salary: 0,
        actual_work_days: 0,
        include_insurance: false,
        bonus: 500000,
        union_fee: 50000,
      });

      expect(payslip.actual_salary).toBe(0);
      expect(payslip.gross_income).toBe(500000);
      expect(payslip.bhxh_company).toBe(0);
      expect(payslip.bhyt_company).toBe(0);
      expect(payslip.bhtn_company).toBe(0);
      expect(payslip.bhxh_employee).toBe(0);
      expect(payslip.bhyt_employee).toBe(0);
      expect(payslip.bhtn_employee).toBe(0);
      expect(payslip.net_salary).toBe(450000);
    });

    it('updatePayslip throws NotFoundException when missing and recalculates when base_salary changes', async () => {
      mockPayslipRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.updatePayslip(404, { bonus: 100000 })).rejects.toThrow(
        new NotFoundException('Không tìm thấy phiếu lương.'),
      );

      const existing = {
        id: 8,
        employee_id: 1,
        base_salary: 10000000,
        standard_work_days: 26,
        actual_work_days: 26,
        include_insurance: false,
        is_paid: false,
      };
      mockPayslipRepo.findOne.mockResolvedValue(existing);
      mockEmployeeRepo.findOne.mockResolvedValue({ id: 1, work_shift: null });

      const updated = await service.updatePayslip(8, { base_salary: 13000000 });
      expect(updated.actual_salary).toBe(13000000);
      expect(updated.net_salary).toBe(13000000);
    });

    it('recalculates payslip when actual_work_days is updated to 0', async () => {
      const existing = {
        id: 9,
        employee_id: 1,
        base_salary: 10000000,
        standard_work_days: 26,
        actual_work_days: 20,
        include_insurance: false,
        is_paid: false,
      };
      mockPayslipRepo.findOne.mockResolvedValue(existing);

      const updated = await service.updatePayslip(9, { actual_work_days: 0 });
      expect(updated.actual_salary).toBe(0);
      expect(updated.net_salary).toBe(0);
    });

    it('recalculates gross_income and net_salary when allowance, bonus, standard_work_days or deductions change', async () => {
      const existing = {
        id: 10,
        employee_id: 1,
        base_salary: 10000000,
        standard_work_days: 26,
        actual_work_days: 26,
        actual_salary: 10000000,
        allowance_meal: 500000,
        allowance_transport: 200000,
        allowance_phone: 100000,
        bonus: 0,
        gross_income: 10800000,
        include_insurance: true,
        bhxh_employee: 800000,
        bhyt_employee: 150000,
        bhtn_employee: 100000,
        union_fee: 100000,
        tax_income: 0,
        other_deductions: 0,
        net_salary: 9650000,
        is_paid: false,
      };
      mockPayslipRepo.findOne.mockResolvedValue(existing);
      mockEmployeeRepo.findOne.mockResolvedValue({
        id: 1,
        full_name: 'Nhân viên Test 01',
        work_shift: { calc_type: AttendanceCalcType.DAILY },
      });

      const updatedMeal = await service.updatePayslip(10, { allowance_meal: 900000 });
      expect(updatedMeal.gross_income).toBe(11200000);
      expect(updatedMeal.net_salary).toBe(10050000);

      const updatedDeduction = await service.updatePayslip(10, { tax_income: 300000, bonus: 500000 });
      expect(updatedDeduction.gross_income).toBe(11300000);
      expect(updatedDeduction.net_salary).toBe(9850000);

      const updatedStandard = await service.updatePayslip(10, { standard_work_days: 20 });
      // 10,000,000 / 20 * 26 = 13,000,000 -> gross = 13,800,000, net = 12,650,000
      expect(updatedStandard.actual_salary).toBe(13000000);
      expect(updatedStandard.gross_income).toBe(13800000);
      expect(updatedStandard.net_salary).toBe(12650000);
    });

    it('recalculates gross_income and net_salary when allowance is reset to 0', async () => {
      const existing = {
        id: 11,
        employee_id: 1,
        base_salary: 10000000,
        standard_work_days: 26,
        actual_work_days: 26,
        actual_salary: 10000000,
        allowance_meal: 500000,
        allowance_transport: 300000,
        allowance_phone: 200000,
        bonus: 1000000,
        gross_income: 12000000,
        include_insurance: false,
        bhxh_employee: 0,
        bhyt_employee: 0,
        bhtn_employee: 0,
        union_fee: 0,
        tax_income: 0,
        other_deductions: 0,
        net_salary: 12000000,
        is_paid: false,
      };
      mockPayslipRepo.findOne.mockResolvedValue(existing);
      mockEmployeeRepo.findOne.mockResolvedValue({
        id: 1,
        full_name: 'Nhân viên Test 01',
        work_shift: { calc_type: AttendanceCalcType.DAILY },
      });

      const updated = await service.updatePayslip(11, {
        allowance_meal: 0,
        allowance_transport: 0,
      });
      expect(updated.gross_income).toBe(11200000);
      expect(updated.net_salary).toBe(11200000);
    });

    it('sets all insurance contributions to 0 and recalculates net_salary when include_insurance becomes false', async () => {
      const existing = {
        id: 12,
        employee_id: 1,
        base_salary: 10000000,
        standard_work_days: 26,
        actual_work_days: 26,
        actual_salary: 10000000,
        allowance_meal: 500000,
        allowance_transport: 0,
        allowance_phone: 0,
        bonus: 0,
        gross_income: 10500000,
        include_insurance: true,
        bhxh_company: 1750000,
        bhyt_company: 300000,
        bhtn_company: 100000,
        bhxh_employee: 800000,
        bhyt_employee: 150000,
        bhtn_employee: 100000,
        union_fee: 100000,
        tax_income: 0,
        other_deductions: 0,
        net_salary: 9350000,
        is_paid: false,
      };
      mockPayslipRepo.findOne.mockResolvedValue(existing);
      mockEmployeeRepo.findOne.mockResolvedValue({
        id: 1,
        full_name: 'Nhân viên Test 01',
        work_shift: { calc_type: AttendanceCalcType.DAILY },
      });

      const updated = await service.updatePayslip(12, { include_insurance: false });
      expect(updated.bhxh_company).toBe(0);
      expect(updated.bhyt_company).toBe(0);
      expect(updated.bhtn_company).toBe(0);
      expect(updated.bhxh_employee).toBe(0);
      expect(updated.bhyt_employee).toBe(0);
      expect(updated.bhtn_employee).toBe(0);
      expect(updated.gross_income).toBe(10500000);
      expect(updated.net_salary).toBe(10400000);
    });

    it('rejects editing salary calculation fields on a paid payslip with ConflictException', async () => {
      mockPayslipRepo.findOne.mockResolvedValue({
        id: 13,
        employee_id: 1,
        base_salary: 10000000,
        is_paid: true,
      });

      await expect(service.updatePayslip(13, { allowance_meal: 500000 })).rejects.toThrow(
        ConflictException,
      );
      await expect(service.updatePayslip(13, { include_insurance: false })).rejects.toThrow(
        ConflictException,
      );
      expect(mockPayslipRepo.save).not.toHaveBeenCalled();
      expect(mockPayslipRepo.update).not.toHaveBeenCalled();
    });

    it('findPayslips & findOnePayslip query repository with filters', async () => {
      await service.findPayslips(1, 6, 2026);
      expect(mockPayslipRepo.find).toHaveBeenCalledWith({
        where: { employee_id: 1, month: 6, year: 2026 },
        relations: ['employee'],
        order: { year: 'DESC', month: 'DESC' },
      });

      mockPayslipRepo.findOne.mockResolvedValue({ id: 1 });
      await expect(service.findOnePayslip(1)).resolves.toEqual({ id: 1, standard_work_days_defaulted: false });
    });
  });
});
