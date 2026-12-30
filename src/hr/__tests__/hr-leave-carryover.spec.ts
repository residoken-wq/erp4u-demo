import { BadRequestException } from '@nestjs/common';
import { HrService } from '../hr.service';
import { HrController } from '../hr.controller';
import { LeaveStatus, LeaveType } from '../entities/leave-request.entity';

type EntitlementRow = {
    employee_id: number;
    year: number;
    annual_days: number;
    carried_days: number;
};

type LeaveRow = {
    id: number;
    employee_id: number;
    leave_type: LeaveType;
    status: LeaveStatus;
    start_date: string;
    end_date: string;
    days: number;
};

function createLeaveHarness(options?: {
    configs?: Record<string, string | undefined>;
    entitlements?: EntitlementRow[];
    leaves?: LeaveRow[];
    hireDate?: string | null;
}) {
    const configStore: Record<string, string | undefined> = { ...(options?.configs ?? {}) };
    const entitlements = options?.entitlements ?? [];
    const leaves = options?.leaves ?? [];

    const makeRepo = () => ({
        find: jest.fn().mockResolvedValue([]),
        findOne: jest.fn().mockResolvedValue(null),
        create: jest.fn((d) => ({ ...d })),
        save: jest.fn(async (d) => ({ id: d.id ?? 1, ...d })),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
        delete: jest.fn().mockResolvedValue({ affected: 1 }),
    });

    const employeeRepo = makeRepo();
    employeeRepo.findOne.mockImplementation(async ({ where }: any) => {
        if (!where?.id) return null;
        return {
            id: where.id,
            full_name: 'Nhân viên Demo 01',
            hire_date: options?.hireDate ?? null,
        };
    });

    const leaveRepo = makeRepo();
    leaveRepo.find.mockImplementation(async ({ where }: any) => {
        return leaves.filter((l) => {
            if (where?.employee_id && l.employee_id !== where.employee_id) return false;
            if (where?.leave_type && l.leave_type !== where.leave_type) return false;
            if (where?.status && l.status !== where.status) return false;
            return true;
        });
    });

    const entitlementRepo = makeRepo();
    entitlementRepo.findOne.mockImplementation(async ({ where }: any) => {
        return entitlements.find(
            (e) => e.employee_id === where?.employee_id && e.year === where?.year,
        ) ?? null;
    });

    const tenantConfig = {
        get: jest.fn(async (key: string) => configStore[key]),
        set: jest.fn(async (key: string, value: string) => {
            configStore[key] = value;
        }),
    };

    const service = new HrService(
        employeeRepo as any,
        makeRepo() as any,
        leaveRepo as any,
        entitlementRepo as any,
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
        makeRepo() as any,
        makeRepo() as any,
        { get: jest.fn() } as any,
        undefined,
        { getResolvedSmtpConfig: jest.fn(), sendRequiredHtmlMail: jest.fn() } as any,
        undefined,
        tenantConfig as any,
    );

    return { service, configStore, tenantConfig };
}

describe('Phép năm & chuyển phép cuối năm (SET-3)', () => {
    it('không chuyển (mặc định): giữ nguyên logic cũ và không hết hạn 31/03', async () => {
        const { service } = createLeaveHarness({
            entitlements: [
                { employee_id: 1, year: 2025, annual_days: 12, carried_days: 0 },
                { employee_id: 1, year: 2026, annual_days: 12, carried_days: 0 },
            ],
            leaves: [
                { id: 1, employee_id: 1, leave_type: LeaveType.ANNUAL, status: LeaveStatus.APPROVED, start_date: '2025-05-10', end_date: '2025-05-13', days: 4 },
                { id: 2, employee_id: 1, leave_type: LeaveType.ANNUAL, status: LeaveStatus.APPROVED, start_date: '2026-02-01', end_date: '2026-02-02', days: 2 },
            ],
        });

        const bal = await service.getLeaveBalance(1, 2026, '2026-06-01');
        expect(bal).toEqual({
            year: 2026,
            annual_days: 12,
            carried_days: 0,
            total_days: 12,
            used_days: 2,
            remaining_days: 10,
        });
    });

    it('chuyển tối đa 5 ngày khi năm trước còn 8 → chuyển 5', async () => {
        const { service } = createLeaveHarness({
            configs: { HR_LEAVE_CARRYOVER_ENABLED: 'true', HR_LEAVE_CARRYOVER_MAX_DAYS: '5' },
            entitlements: [
                { employee_id: 1, year: 2025, annual_days: 12, carried_days: 0 },
            ],
            leaves: [
                { id: 1, employee_id: 1, leave_type: LeaveType.ANNUAL, status: LeaveStatus.APPROVED, start_date: '2025-05-01', end_date: '2025-05-04', days: 4 },
            ],
        });

        // Chưa có bản ghi entitlement 2026 vẫn ra annual 12 + carried 5
        const bal = await service.getLeaveBalance(1, 2026, '2026-02-15');
        expect(bal).toMatchObject({
            year: 2026,
            annual_days: 12,
            carried_days: 5,
            total_days: 17,
            used_days: 0,
            remaining_days: 17,
            carryover_enabled: true,
            carryover_deadline: '2026-03-31',
        });
    });

    it('chuyển tối đa 5 ngày khi năm trước còn 3 → chuyển 3; còn âm → 0', async () => {
        const h1 = createLeaveHarness({
            configs: { HR_LEAVE_CARRYOVER_ENABLED: 'true', HR_LEAVE_CARRYOVER_MAX_DAYS: '5' },
            entitlements: [{ employee_id: 1, year: 2025, annual_days: 12, carried_days: 0 }],
            leaves: [
                { id: 1, employee_id: 1, leave_type: LeaveType.ANNUAL, status: LeaveStatus.APPROVED, start_date: '2025-06-01', end_date: '2025-06-09', days: 9 },
            ],
        });
        const bal3 = await h1.service.getLeaveBalance(1, 2026, '2026-02-15');
        expect(bal3.carried_days).toBe(3);
        expect(bal3.remaining_days).toBe(15);

        const h2 = createLeaveHarness({
            configs: { HR_LEAVE_CARRYOVER_ENABLED: 'true', HR_LEAVE_CARRYOVER_MAX_DAYS: '5' },
            entitlements: [{ employee_id: 1, year: 2025, annual_days: 12, carried_days: 0 }],
            leaves: [
                { id: 2, employee_id: 1, leave_type: LeaveType.ANNUAL, status: LeaveStatus.APPROVED, start_date: '2025-06-01', end_date: '2025-06-14', days: 14 },
            ],
        });
        const balNeg = await h2.service.getLeaveBalance(1, 2026, '2026-02-15');
        expect(balNeg.carried_days).toBe(0);
        expect(balNeg.remaining_days).toBe(12);
    });

    it('dùng 2 ngày trước 31/03 trừ phép chuyển trước; sau 31/03 phần chuyển chưa dùng hết hiệu lực', async () => {
        const { service } = createLeaveHarness({
            configs: { HR_LEAVE_CARRYOVER_ENABLED: 'true', HR_LEAVE_CARRYOVER_MAX_DAYS: '5' },
            entitlements: [{ employee_id: 1, year: 2025, annual_days: 12, carried_days: 0 }],
            leaves: [
                { id: 1, employee_id: 1, leave_type: LeaveType.ANNUAL, status: LeaveStatus.APPROVED, start_date: '2025-05-01', end_date: '2025-05-04', days: 4 },
                { id: 2, employee_id: 1, leave_type: LeaveType.ANNUAL, status: LeaveStatus.APPROVED, start_date: '2026-02-10', end_date: '2026-02-11', days: 2 },
            ],
        });

        const beforeDeadline = await service.getLeaveBalance(1, 2026, '2026-03-31');
        expect(beforeDeadline).toMatchObject({
            annual_days: 12,
            carried_days: 5,
            carried_used_days: 2,
            carried_remaining_days: 3,
            carried_expired_days: 0,
            used_days: 2,
            remaining_days: 15,
        });

        const afterDeadline = await service.getLeaveBalance(1, 2026, '2026-04-01');
        expect(afterDeadline).toMatchObject({
            annual_days: 12,
            carried_days: 5,
            carried_used_days: 2,
            carried_remaining_days: 0,
            carried_expired_days: 3,
            used_days: 2,
            total_days: 14,
            remaining_days: 12,
        });
    });

    it('đơn nghỉ vắt qua năm (30/12 → 02/01) chia số ngày đúng vào từng năm', async () => {
        const { service } = createLeaveHarness({
            configs: { HR_LEAVE_CARRYOVER_ENABLED: 'true', HR_LEAVE_CARRYOVER_MAX_DAYS: '5' },
            entitlements: [{ employee_id: 1, year: 2025, annual_days: 12, carried_days: 0 }],
            leaves: [
                // 4 ngày: 30/12, 31/12 (2025) + 01/01, 02/01 (2026) -> mỗi năm 2 ngày; nửa ngày cuối -> 2 + 1.5
                { id: 1, employee_id: 1, leave_type: LeaveType.ANNUAL, status: LeaveStatus.APPROVED, start_date: '2025-12-30', end_date: '2026-01-02', days: 3.5 },
            ],
        });

        const bal2025 = await service.getLeaveBalance(1, 2025, '2025-12-31');
        expect(bal2025.used_days).toBe(2);
        expect(bal2025.remaining_days).toBe(10);

        // 2026 carried = min(5, 10) = 5; 1.5 ngày đầu năm 2026 trừ vào phép chuyển
        const bal2026Before = await service.getLeaveBalance(1, 2026, '2026-02-01');
        expect(bal2026Before).toMatchObject({
            annual_days: 12,
            carried_days: 5,
            used_days: 1.5,
            carried_used_days: 1.5,
            carried_remaining_days: 3.5,
            remaining_days: 15.5,
        });

        const bal2026After = await service.getLeaveBalance(1, 2026, '2026-04-10');
        expect(bal2026After).toMatchObject({
            carried_expired_days: 3.5,
            remaining_days: 12,
        });
    });

    it('bản ghi leave_entitlements có carried_days nhập tay > 0 thì theo số nhập tay', async () => {
        const { service } = createLeaveHarness({
            configs: { HR_LEAVE_CARRYOVER_ENABLED: 'true', HR_LEAVE_CARRYOVER_MAX_DAYS: '5' },
            entitlements: [
                { employee_id: 1, year: 2025, annual_days: 12, carried_days: 0 },
                { employee_id: 1, year: 2026, annual_days: 12, carried_days: 7 },
            ],
            leaves: [
                { id: 1, employee_id: 1, leave_type: LeaveType.ANNUAL, status: LeaveStatus.APPROVED, start_date: '2025-05-01', end_date: '2025-05-10', days: 10 },
            ],
        });

        // 2025 chỉ còn 2 ngày, nhưng 2026 nhập tay carried_days = 7 → dùng 7
        const bal = await service.getLeaveBalance(1, 2026, '2026-02-01');
        expect(bal.carried_days).toBe(7);
        expect(bal.carried_is_manual).toBe(true);
        expect(bal.remaining_days).toBe(19);
    });

    it('endpoint và service lưu/đọc cấu hình chuyển phép kiểm tra giá trị hợp lệ', async () => {
        const { service, configStore } = createLeaveHarness();
        const controller = new HrController(service, {} as any);

        await expect(controller.getLeaveCarryoverConfig()).resolves.toEqual({
            enabled: false,
            max_days: 0,
            deadline_month: 3,
            deadline_day: 31,
        });

        await expect(controller.saveLeaveCarryoverConfig({ enabled: true, max_days: -1 })).rejects.toThrow(BadRequestException);

        const saved = await controller.saveLeaveCarryoverConfig({ enabled: true, max_days: 5 });
        expect(saved).toEqual({
            enabled: true,
            max_days: 5,
            deadline_month: 3,
            deadline_day: 31,
        });
        expect(configStore.HR_LEAVE_CARRYOVER_ENABLED).toBe('true');
        expect(configStore.HR_LEAVE_CARRYOVER_MAX_DAYS).toBe('5');
    });
});
