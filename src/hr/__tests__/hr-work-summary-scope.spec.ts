import { ForbiddenException } from '@nestjs/common';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { HrController } from '../hr.controller';
import { HrService } from '../hr.service';

describe('GET hr/payslips/work-summary scope', () => {
    function setup(canViewSensitive: boolean, ownEmployeeId: number | null) {
        const service = {
            findEmployeeByUserId: jest.fn().mockResolvedValue(ownEmployeeId ? { id: ownEmployeeId } : null),
            getPayslipWorkSummary: jest.fn().mockResolvedValue({ actual_work_days: 26 }),
        } as unknown as HrService;
        const cache = { hasAny: jest.fn().mockResolvedValue(canViewSensitive) } as unknown as PermissionCacheService;
        const hr = new HrController(service, cache);
        const req = { user: { userId: 22, groupId: 1 } };
        return { hr, service, req };
    }

    it('lets HR_SENSITIVE users read any employee', async () => {
        const { hr, service, req } = setup(true, 2);
        await expect(hr.getPayslipWorkSummary(req, '7', '6', '2026')).resolves.toEqual({ actual_work_days: 26 });
        expect(service.getPayslipWorkSummary).toHaveBeenCalledWith(7, 6, 2026, undefined);
    });

    it('lets other users read only their own record', async () => {
        const { hr, service, req } = setup(false, 2);
        await expect(hr.getPayslipWorkSummary(req, '2', '6', '2026', '26')).resolves.toEqual({ actual_work_days: 26 });
        expect(service.getPayslipWorkSummary).toHaveBeenCalledWith(2, 6, 2026, 26);
    });

    it('rejects other employees and users without an employee profile', async () => {
        const other = setup(false, 2);
        await expect(other.hr.getPayslipWorkSummary(other.req, '7', '6', '2026')).rejects.toBeInstanceOf(ForbiddenException);
        expect(other.service.getPayslipWorkSummary).not.toHaveBeenCalled();

        const none = setup(false, null);
        await expect(none.hr.getPayslipWorkSummary(none.req, '2', '6', '2026')).rejects.toBeInstanceOf(ForbiddenException);
    });
});
