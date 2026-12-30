import { HrService } from '../hr.service';
import { Attendance } from '../entities/attendance.entity';
import { LeaveRequest, LeaveStatus } from '../entities/leave-request.entity';
import { Payslip } from '../entities/payslip.entity';
import { ReviewStatus } from '../entities/employee-review.entity';
import { CampaignStatus } from '../entities/review-campaign.entity';

describe('HR state guards', () => {
    const repository = () => ({
        find: jest.fn().mockResolvedValue([]),
        findOne: jest.fn(),
        save: jest.fn(async value => value),
        update: jest.fn(),
        delete: jest.fn(),
    });

    let service: HrService;
    let attendance: ReturnType<typeof repository>;
    let leave: ReturnType<typeof repository>;
    let payslip: ReturnType<typeof repository>;
    let review: ReturnType<typeof repository>;
    const workday = { employee_id: 1, date: '2026-12-01' };
    const request = {
        employee_id: 1, start_date: '2026-11-30', end_date: '2026-12-02', status: LeaveStatus.PENDING,
    };

    beforeEach(() => {
        attendance = repository();
        leave = repository();
        payslip = repository();
        const manager = {
            query: jest.fn(),
            getRepository: (entity: any) => {
                if (entity === Attendance) return attendance;
                if (entity === LeaveRequest) return leave;
                if (entity === Payslip) return payslip;
                return payslip;
            },
            transaction: (callback: any) => callback(manager),
        };
        Object.assign(attendance, { manager });
        Object.assign(leave, { manager });
        Object.assign(payslip, { manager });
        review = repository();
        service = Object.assign(Object.create(HrService.prototype), {
            defaultedPayslipIds: new Set<number>(),
            attendanceRepo: attendance, leaveRepo: leave, payslipRepo: payslip, employeeReviewRepo: review,
            logger: { debug: jest.fn() },
        });
    });

    it('blocks edits and deletion of a paid payslip', async () => {
        payslip.findOne.mockResolvedValue({ is_paid: true });
        await expect(service.updatePayslip(1, { base_salary: 100 })).rejects.toThrow();
        await expect(service.deletePayslip(1)).rejects.toThrow();
        expect(payslip.update).not.toHaveBeenCalled();
        expect(payslip.delete).not.toHaveBeenCalled();
    });

    it('allows editing and deleting a draft and ignores direct state changes', async () => {
        payslip.findOne.mockResolvedValue({ is_paid: false });
        await service.updatePayslip(1, { is_paid: true, is_approved: true, note: 'Demo' });
        await service.deletePayslip(1);
        expect(payslip.update).toHaveBeenCalledWith(1, { note: 'Demo' });
        expect(payslip.delete).toHaveBeenCalled();
    });

    it('blocks attendance updates, deletions and checkout in a paid month', async () => {
        attendance.findOne.mockResolvedValue(workday);
        payslip.find.mockResolvedValue([{ month: 12, year: 2026, is_paid: true }]);
        await expect(service.updateAttendance(1, {})).rejects.toThrow();
        await expect(service.deleteAttendance(1)).rejects.toThrow();
        await expect(service.checkOut(1)).rejects.toThrow();
        expect(attendance.update).not.toHaveBeenCalled();
        expect(attendance.delete).not.toHaveBeenCalled();
        expect(attendance.save).not.toHaveBeenCalled();
    });

    it('allows attendance changes in an open month and blocks moves into a paid month', async () => {
        attendance.findOne.mockResolvedValue(workday);
        payslip.find.mockResolvedValue([{ month: 1, year: 2027, is_paid: true }]);
        await service.updateAttendance(1, { work_hours: 2 });
        await service.deleteAttendance(1);
        expect(attendance.update).toHaveBeenCalledTimes(1);
        expect(attendance.delete).toHaveBeenCalledTimes(1);
        await expect(service.updateAttendance(1, { date: new Date(2027, 0, 1) })).rejects.toThrow();
        expect(attendance.update).toHaveBeenCalledTimes(1);
    });

    it('checks every calendar month spanned by leave before processing or deleting it', async () => {
        leave.findOne.mockResolvedValue(request);
        payslip.find.mockResolvedValue([{ month: 12, year: 2026, is_paid: true }]);
        await expect(service.approveLeave(1, 2, true)).rejects.toThrow();
        await expect(service.deleteLeave(1)).rejects.toThrow();
        expect(payslip.find).toHaveBeenCalledWith({
            where: { employee_id: 1 },
            lock: { mode: 'pessimistic_write' },
            order: { id: 'ASC' },
        });
        expect(leave.save).not.toHaveBeenCalled();
        expect(leave.delete).not.toHaveBeenCalled();
    });

    it.each([true, false])('processes pending leave when approved=%s and the period is open', async approved => {
        leave.findOne.mockResolvedValue({ ...request });
        await service.deleteLeave(1);
        await expect(service.approveLeave(1, 2, approved)).resolves.toMatchObject({
            status: approved ? LeaveStatus.APPROVED : LeaveStatus.REJECTED,
        });
        expect(leave.delete).toHaveBeenCalledWith(1);
    });

    it.each([LeaveStatus.APPROVED, LeaveStatus.REJECTED])('preserves a final leave decision (%s)', async status => {
        leave.findOne.mockResolvedValue({ ...request, status });
        await expect(service.approveLeave(1, 2, status === LeaveStatus.REJECTED)).rejects.toThrow();
        await expect(service.deleteLeave(1)).rejects.toThrow();
        await expect(service.approveLeave(1, 2, status === LeaveStatus.APPROVED)).resolves.toMatchObject({ status });
        expect(leave.save).not.toHaveBeenCalled();
        expect(leave.delete).not.toHaveBeenCalled();
    });

    it.each([
        [CampaignStatus.DRAFT, ReviewStatus.PENDING],
        [CampaignStatus.COMPLETED, ReviewStatus.PENDING],
        [CampaignStatus.ACTIVE, ReviewStatus.SUBMITTED],
    ])('blocks submission in campaign %s with review status %s', async (status, reviewStatus) => {
        review.findOne.mockResolvedValue({ campaign: { status }, status: reviewStatus });
        await expect(service.submitEmployeeReview(1, {})).rejects.toThrow();
        expect(review.save).not.toHaveBeenCalled();
    });

    it('accepts a pending review in an active campaign', async () => {
        review.findOne.mockResolvedValue({
            campaign: { status: CampaignStatus.ACTIVE }, status: ReviewStatus.PENDING,
            reviewee: { full_name: 'Nhân viên Demo 01' },
        });
        await expect(service.submitEmployeeReview(1, {})).resolves.toMatchObject({ status: ReviewStatus.SUBMITTED });
    });
});
