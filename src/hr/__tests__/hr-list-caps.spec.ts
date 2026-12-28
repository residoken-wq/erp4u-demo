import { Between, In, LessThan, MoreThanOrEqual, Not } from 'typeorm';
import { HrController } from '../hr.controller';
import { HrService } from '../hr.service';
import { LeaveStatus } from '../entities/leave-request.entity';

describe('HR list queries', () => {
    const req = { user: { userId: 22, groupId: 1 } };
    function setup(sensitive = true) {
        const service = Object.create(HrService.prototype);
        const controller = new HrController(service, { hasAny: async () => sensitive } as any);
        return { service, controller };
    }

    it('filters by both period fields, preserving amounts and the unfiltered array', async () => {
        const { service, controller } = setup();
        const rows = [
            { id: 1, employee_id: 1, month: 1, year: 2026, net_salary: '123.45' },
            { id: 2, employee_id: 2, month: 1, year: 2026, net_salary: '0.00' },
            { id: 3, employee_id: 1, month: 1, year: 2025, net_salary: '21.50' },
            { id: 4, employee_id: 1, month: 2, year: 2026, net_salary: '78.00' },
        ];
        service.payslipRepo = {
            find: ({ where }) => rows.filter(row => Object.keys(where).every(k => row[k] === where[k])),
        };
        const filtered = await controller.findPayslips(req, undefined, '1', '2026');
        expect(filtered).toHaveLength(2);
        expect(filtered).toMatchObject(rows.slice(0, 2));
        expect(await controller.findPayslips(req)).toMatchObject(rows);
        const own = setup(false);
        own.service.payslipRepo = service.payslipRepo;
        own.service.findEmployeeByUserId = async () => ({ id: 2 });
        expect(await own.controller.findPayslips(req, undefined, '1', '2026')).toMatchObject([rows[1]]);
    });

    it('lọc khoảng kỳ lương vắt qua năm, giữ phạm vi nhân viên và số tiền', async () => {
        const { service, controller } = setup();
        const rows = [
            { id: 1, employee_id: 1, month: 12, year: 2025, net_salary: '10.00' },
            { id: 2, employee_id: 2, month: 1, year: 2026, net_salary: '20.00' },
            { id: 3, employee_id: 1, month: 2, year: 2026, net_salary: '30.00' },
            { id: 4, employee_id: 1, month: 11, year: 2025, net_salary: '40.00' },
        ];
        const match = (row, where) => Object.keys(where).every(k => row[k] === where[k]);
        service.payslipRepo = {
            find: ({ where }) => rows.filter(row => Array.isArray(where) ? where.some(w => match(row, w)) : match(row, where)),
        };
        const ranged = await controller.findPayslips(req, undefined, undefined, undefined, '2025-12', '2026-01');
        expect(ranged.map(r => r.id)).toEqual([1, 2]);
        expect(ranged.map(r => r.net_salary)).toEqual(['10.00', '20.00']);
        const own = setup(false);
        own.service.payslipRepo = service.payslipRepo;
        own.service.findEmployeeByUserId = async () => ({ id: 1 });
        expect((await own.controller.findPayslips(req, undefined, undefined, undefined, '2025-11', '2026-02')).map(r => r.id)).toEqual([1, 3, 4]);
    });

    it('keeps pending requests and fills remaining slots with the newest processed rows', async () => {
        const { service, controller } = setup(false);
        const pending = { id: 1, created_at: new Date(0), status: LeaveStatus.PENDING };
        const rows = Array.from({ length: 499 }, (_, i) => ({
            id: i + 2, created_at: new Date(i + 1), approved_by: { id: 9, email: 'demo@example.com' },
        }));
        service.leaveRepo = {
            find: jest.fn().mockResolvedValue([pending]),
            findAndCount: jest.fn().mockResolvedValue([rows, 600]),
        };
        const page = await controller.findAllLeaves(undefined, '2026', '1', req);
        if (Array.isArray(page)) throw Error('Expected limited list');
        expect(page).toMatchObject({ total: 601, truncated: true, limit: 500, locked_leave_ids: [] });
        expect(page.items[499]).toBe(pending);
        expect(page.items[0].approved_by).not.toHaveProperty('email');
        expect(service.leaveRepo.findAndCount).toHaveBeenCalledWith(expect.objectContaining({
            take: 499, order: { created_at: 'DESC', id: 'DESC' },
            where: expect.objectContaining({ start_date: Between('2026-01-01', '2026-12-31') }),
        }));
    });

    it('never caps pending requests, including when filtering by status', async () => {
        const { service } = setup();
        const pending = Array.from({ length: 501 }, (_, id) => ({ id, status: LeaveStatus.PENDING }));
        service.leaveRepo = { find: async () => pending, count: async () => 2 };
        expect(await service.findLimitedLeaves()).toEqual({ items: pending, limit: 500, total: 503, truncated: true });
        expect(await service.findLimitedLeaves(LeaveStatus.PENDING)).toEqual({
            items: pending, limit: 500, total: 501, truncated: false,
        });
    });

    it('reserves candidate slots for every non-terminal status within the job', async () => {
        const { service, controller } = setup();
        const active = { id: 1, applied_at: new Date(0) };
        const rows = Array.from({ length: 499 }, (_, id) => ({ id: id + 2, applied_at: new Date(id + 1) }));
        service.candidateRepo = {
            find: jest.fn().mockResolvedValue([active]),
            findAndCount: jest.fn().mockResolvedValue([rows, 600]),
        };
        const page = await controller.findCandidates('7', '1');
        expect(service.candidateRepo.find).toHaveBeenCalledWith(expect.objectContaining({
            where: { job_post_id: 7, status: Not(In(['HIRED', 'REJECTED'])) }, relations: ['job_post'],
        }));
        expect(service.candidateRepo.findAndCount).toHaveBeenCalledWith({
            where: { job_post_id: 7, status: In(['HIRED', 'REJECTED']) }, relations: ['job_post'],
            take: 499, order: { applied_at: 'DESC', id: 'DESC' },
        });
        expect(page).toEqual({ items: [...rows.reverse(), active], total: 601, truncated: true, limit: 500 });
    });

    it('keeps interviews from midnight VN and fills with the latest history in calendar order', async () => {
        jest.useFakeTimers().setSystemTime(new Date('2026-01-02T16:59:00Z'));
        try {
            const { service, controller } = setup();
            const start = new Date('2026-01-01T17:00:00Z');
            const today = { id: 500, scheduled_at: start };
            const past = Array.from({ length: 499 }, (_, i) => ({ id: 499 - i }));
            service.interviewRepo = {
                find: jest.fn().mockResolvedValue([today]),
                findAndCount: jest.fn().mockResolvedValue([past, 501]),
            };
            const page = await controller.findInterviews('4', '1');
            expect(service.interviewRepo.find).toHaveBeenCalledWith({
                where: { candidate_id: 4, scheduled_at: MoreThanOrEqual(start) }, relations: ['candidate'],
                order: { scheduled_at: 'ASC', id: 'ASC' },
            });
            expect(service.interviewRepo.findAndCount).toHaveBeenCalledWith({
                where: { candidate_id: 4, scheduled_at: LessThan(start) }, relations: ['candidate'],
                take: 499, order: { scheduled_at: 'DESC', id: 'DESC' },
            });
            expect(page).toEqual({ items: [...Array.from({ length: 499 }, (_, i) => ({ id: i + 1 })), today],
                total: 502, limit: 500, truncated: true });
        } finally {
            jest.useRealTimers();
        }
    });

    it.each(['findCandidates', 'findInterviews'] as const)('%s preserves arrays and never caps open rows', async method => {
        const { service, controller } = setup();
        const rows = Array.from({ length: 501 }, (_, id) => ({ id }));
        const repo = { find: jest.fn().mockResolvedValue(rows), count: jest.fn().mockResolvedValue(2) };
        service.candidateRepo = service.interviewRepo = repo;
        expect(await controller[method]()).toBe(rows);
        expect(await controller[method](undefined, '1')).toEqual({ items: rows, total: 503, limit: 500, truncated: true });
    });

    it.each(['findAllAssets', 'findTrainingPlans'] as const)('%s keeps employee scope and opts in to limits', async method => {
        const { service, controller } = setup();
        const rows = Array.from({ length: 501 }, (_, id) => ({ id }));
        const repo = { find: async () => rows, findAndCount: jest.fn().mockResolvedValue([rows.slice(0, 500), 501]) };
        service.assetRepo = service.trainingRepo = repo;
        expect(await controller[method]()).toBe(rows);
        expect(await controller[method]('7', '1')).toMatchObject({ total: 501, limit: 500, truncated: true });
        expect(repo.findAndCount).toHaveBeenCalledWith(expect.objectContaining({ where: { employee_id: 7 }, take: 500 }));
    });
});

describe('parsePayslipPeriodRange', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { parsePayslipPeriodRange } = require('../hr.controller');

    it('không tham số → không lọc khoảng', () => {
        expect(parsePayslipPeriodRange(undefined, undefined)).toBeUndefined();
    });

    it('chuyển YYYY-MM thành chỉ số tháng, cho phép vắt qua năm', () => {
        expect(parsePayslipPeriodRange('2025-11', '2026-02')).toEqual({ from: 2025 * 12 + 10, to: 2026 * 12 + 1 });
    });

    it('từ chối định dạng sai, đảo ngược hoặc quá 36 tháng', () => {
        expect(() => parsePayslipPeriodRange('2026-13', '2026-12')).toThrow();
        expect(() => parsePayslipPeriodRange('2026-05', '2026-04')).toThrow();
        expect(() => parsePayslipPeriodRange('2020-01', '2023-01')).toThrow();
        expect(() => parsePayslipPeriodRange('2026-01', undefined)).toThrow();
    });
});
