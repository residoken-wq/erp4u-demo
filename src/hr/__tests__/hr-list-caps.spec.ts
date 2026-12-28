import { Between } from 'typeorm';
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
