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
