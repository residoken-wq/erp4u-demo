import { ConflictException } from '@nestjs/common';
import { HrService } from '../hr.service';
import { HrController } from '../hr.controller';
import { HrMeController } from '../hr-me.controller';
import { AttendanceStatus } from '../entities/attendance.entity';
import { CandidateStatus } from '../entities/candidate.entity';
import { InterviewStatus } from '../entities/interview.entity';

describe('HR Vietnam day bounds (LOCALDAY-FIX-2)', () => {
  function createHarness() {
    const makeRepo = () => ({
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      findOneBy: jest.fn().mockResolvedValue(null),
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (d: any) => ({ id: d.id ?? 1, ...d })),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      manager: {
        transaction: jest.fn(),
        query: jest.fn().mockResolvedValue([]),
      },
    });

    const employeeRepo = makeRepo();
    const attendanceRepo = makeRepo();
    const leaveRepo = makeRepo();
    const entitlementRepo = makeRepo();
    const assetRepo = makeRepo();
    const payslipRepo = makeRepo();
    const trainingRepo = makeRepo();
    const shiftRepo = makeRepo();
    const jobPostRepo = makeRepo();
    const candidateRepo = makeRepo();
    const assessmentRepo = makeRepo();
    const interviewRepo = makeRepo();
    const reviewQuestionRepo = makeRepo();
    const reviewCampaignRepo = makeRepo();
    const employeeReviewRepo = makeRepo();
    const activityLogRepo = makeRepo();

    const repoMap = new Map<string, any>([
      ['Employee', employeeRepo],
      ['Attendance', attendanceRepo],
      ['LeaveRequest', leaveRepo],
      ['LeaveEntitlement', entitlementRepo],
      ['AssetAssignment', assetRepo],
      ['Payslip', payslipRepo],
      ['TrainingPlan', trainingRepo],
      ['WorkShift', shiftRepo],
      ['JobPost', jobPostRepo],
      ['Candidate', candidateRepo],
      ['Assessment', assessmentRepo],
      ['Interview', interviewRepo],
      ['ReviewQuestion', reviewQuestionRepo],
      ['ReviewCampaign', reviewCampaignRepo],
      ['EmployeeReview', employeeReviewRepo],
      ['ActivityLog', activityLogRepo],
    ]);

    const txManager = {
      query: jest.fn().mockResolvedValue([]),
      getRepository: jest.fn((entity: any) => repoMap.get(entity.name)),
    };
    attendanceRepo.manager.transaction.mockImplementation(async (cb: any) => cb(txManager));

    const service = new HrService(
      employeeRepo as any,
      attendanceRepo as any,
      leaveRepo as any,
      entitlementRepo as any,
      assetRepo as any,
      payslipRepo as any,
      trainingRepo as any,
      shiftRepo as any,
      jobPostRepo as any,
      candidateRepo as any,
      assessmentRepo as any,
      interviewRepo as any,
      reviewQuestionRepo as any,
      reviewCampaignRepo as any,
      employeeReviewRepo as any,
      activityLogRepo as any,
      { get: jest.fn() } as any,
      undefined,
      {} as any,
    );

    return {
      service,
      employeeRepo,
      attendanceRepo,
      payslipRepo,
      assessmentRepo,
      interviewRepo,
      candidateRepo,
      activityLogRepo,
    };
  }

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('checkIn (VN date, payroll period lock, and VN late threshold)', () => {
    it('uses VN date 2026-04-01 and April payroll period at 2026-03-31T23:00:00Z (06:00 VN)', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-03-31T23:00:00Z'));
      const { service, attendanceRepo, payslipRepo, employeeRepo } = createHarness();
      employeeRepo.findOne.mockResolvedValue({ id: 1, work_shift: null });

      const result = await service.checkIn(1);

      expect(attendanceRepo.findOne).toHaveBeenCalledWith({
        where: { employee_id: 1, date: '2026-04-01' },
        order: { check_in: 'DESC' },
      });
      expect(payslipRepo.find).toHaveBeenCalledWith({
        where: { employee_id: 1, month: 4, year: 2026 },
        lock: { mode: 'pessimistic_write' },
        order: { id: 'ASC' },
      });
      expect(attendanceRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          employee_id: 1,
          date: '2026-04-01',
          status: AttendanceStatus.PRESENT,
        }),
      );
      expect((result as any).date).toBe('2026-04-01');
    });

    it('blocks checkIn when April payroll is paid at 06:00 01/04 VN even if March was open', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-03-31T23:00:00Z'));
      const { service, payslipRepo } = createHarness();
      payslipRepo.find.mockResolvedValue([{ employee_id: 1, month: 4, year: 2026, is_paid: true }]);

      await expect(service.checkIn(1)).rejects.toThrow(ConflictException);
    });

    it('evaluates work_shift late threshold in VN time (08:00 + tolerance)', async () => {
      jest.useFakeTimers();
      const { service, employeeRepo } = createHarness();
      employeeRepo.findOne.mockResolvedValue({
        id: 1,
        work_shift: { start_time: '08:00', late_tolerance_minutes: 0 },
      });

      // 08:00 VN on 2026-04-01 -> PRESENT
      jest.setSystemTime(new Date('2026-04-01T01:00:00Z'));
      const onTime = await service.checkIn(1);
      expect((onTime as any).status).toBe(AttendanceStatus.PRESENT);

      // 09:15 VN on 2026-04-01 -> LATE (would wrongly be PRESENT if shiftStart used UTC 08:00)
      jest.setSystemTime(new Date('2026-04-01T02:15:00Z'));
      const late = await service.checkIn(1);
      expect((late as any).status).toBe(AttendanceStatus.LATE);
    });

    it('evaluates default 09:00 VN late threshold when employee has no work_shift', async () => {
      jest.useFakeTimers();
      const { service, employeeRepo } = createHarness();
      employeeRepo.findOne.mockResolvedValue({ id: 2, work_shift: null });

      // 08:59:59 VN -> PRESENT
      jest.setSystemTime(new Date('2026-04-01T01:59:59Z'));
      const beforeNine = await service.checkIn(2);
      expect((beforeNine as any).status).toBe(AttendanceStatus.PRESENT);

      // 09:00:00 VN -> LATE
      jest.setSystemTime(new Date('2026-04-01T02:00:00Z'));
      const atNine = await service.checkIn(2);
      expect((atNine as any).status).toBe(AttendanceStatus.LATE);
    });
  });

  describe('checkOut (matching VN date key)', () => {
    it('queries the same VN date 2026-04-01 as checkIn at 2026-03-31T23:00:00Z and 14:00 VN', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-03-31T23:00:00Z'));
      const { service, attendanceRepo, payslipRepo } = createHarness();
      const checkInAt = new Date('2026-03-31T23:00:00Z');
      attendanceRepo.findOne.mockResolvedValue({
        id: 10,
        employee_id: 1,
        date: '2026-04-01',
        check_in: checkInAt,
        check_out: null,
      });
      payslipRepo.find.mockResolvedValue([]);

      jest.setSystemTime(new Date('2026-04-01T07:00:00Z')); // 14:00 VN 01/04
      const res = await service.checkOut(1);

      expect(attendanceRepo.findOne).toHaveBeenCalledWith({
        where: { employee_id: 1, date: '2026-04-01' },
        order: { check_in: 'DESC' },
      });
      expect((res as any).work_hours).toBe(8);
    });
  });

  describe('leave balance default year & approveInterview default schedule', () => {
    it('defaults leave balance year using VN year across New Year UTC boundary (05:00 01/01/2027 VN)', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-31T22:00:00Z'));

      const hrServiceMock = {
        findEmployeeByUserId: jest.fn().mockResolvedValue({ id: 42 }),
        getLeaveBalance: jest.fn().mockResolvedValue({ year: 2027, remaining: 12 }),
      };
      const meCtrl = new HrMeController(hrServiceMock as any);
      const hrCtrl = new HrController(hrServiceMock as any, {} as any);

      await meCtrl.getMyLeaveBalance({ user: { id: 9 } });
      expect(hrServiceMock.getLeaveBalance).toHaveBeenCalledWith(42, 2027);

      await hrCtrl.getLeaveBalance('42');
      expect(hrServiceMock.getLeaveBalance).toHaveBeenLastCalledWith(42, 2027);
    });

    it('defaults approveInterview schedule to VN date + 3 days at 14:00+07:00', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-03-31T23:00:00Z')); // 06:00 01/04/2026 VN
      const { service, assessmentRepo, interviewRepo } = createHarness();
      assessmentRepo.findOne.mockResolvedValue({
        id: 5,
        candidate_id: 88,
        candidate: { id: 88, status: CandidateStatus.ASSESSED, job_post: { title: 'Dev' } },
      });

      await service.approveInterview(5, { id: 1, username: 'hr' });

      expect(interviewRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          candidate_id: 88,
          scheduled_at: new Date('2026-04-04T14:00:00+07:00'),
          result_status: InterviewStatus.PENDING,
        }),
      );
    });
  });
});
