import { ExecutionContext } from '@nestjs/common';
import { firstValueFrom, of } from 'rxjs';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { User } from '../users/entities/user.entity';
import { Employee } from './entities/employee.entity';
import { Payslip } from './entities/payslip.entity';
import { Reflector } from '@nestjs/core';
import { HrController } from './hr.controller';
import { HrService } from './hr.service';
import { HrSensitiveInterceptor, SKIP_HR_SENSITIVE_KEY } from './hr-sensitive.interceptor';

function createResponse(canViewSensitive: boolean, handler: Function = () => undefined) {
    const self = Object.assign(new Employee(), { id: 1, user_id: 11, base_salary: 100 });
    const other = Object.assign(new Employee(), {
        id: 2, user_id: 22, base_salary: 200, phone: '0900000001',
        user: Object.assign(new User(), { id: 22, username: 'demo', email: 'demo@example.com' }),
    });
    const payslip = Object.assign(new Payslip(), { id: 3, employee_id: 2, employee: other, base_salary: 200 });
    const context = {
        switchToHttp: () => ({ getRequest: () => ({ user: { id: 11, groupId: 1 } }) }),
        getHandler: () => handler,
        getClass: () => HrController,
    } as unknown as ExecutionContext;
    const cache = { hasAny: jest.fn().mockResolvedValue(canViewSensitive) } as unknown as PermissionCacheService;
    const interceptor = new HrSensitiveInterceptor(cache, new Reflector());
    return interceptor.intercept(context, { handle: () => of({ self, nested: { other }, payslip }) })
        .then(stream => firstValueFrom(stream));
}

describe('HrSensitiveInterceptor', () => {
    it('retains self-service fields and filters nested employee and payroll data', async () => {
        const response = await createResponse(false);
        expect(response.self.base_salary).toBe(100);
        expect(response.nested.other).toMatchObject({ id: 2, user: { username: 'demo' } });
        expect(response.nested.other).not.toHaveProperty('base_salary');
        expect(response.nested.other).not.toHaveProperty('phone');
        expect(response.nested.other.user).not.toHaveProperty('email');
        expect(response.payslip).toEqual({ id: 3, employee_id: 2 });
    });

    it('returns sensitive data to an authorized reader', async () => {
        const response = await createResponse(true);
        expect(response.nested.other.base_salary).toBe(200);
        expect(response.payslip.base_salary).toBe(200);
    });

    it('leaves payroll payment routes for finance unfiltered', async () => {
        const reflector = new Reflector();
        expect(reflector.get(SKIP_HR_SENSITIVE_KEY, HrController.prototype.findApprovedPayslips)).toBe(true);
        expect(reflector.get(SKIP_HR_SENSITIVE_KEY, HrController.prototype.payPayslip)).toBe(true);
        expect(reflector.get(SKIP_HR_SENSITIVE_KEY, HrController.prototype.findPayslips)).toBeUndefined();

        const response = await createResponse(false, HrController.prototype.findApprovedPayslips);
        expect(response.payslip.base_salary).toBe(200);
        expect(response.nested.other.base_salary).toBe(200);
    });
});

describe('HrController.createEmployee linked user', () => {
    function makeController(canViewSensitive: boolean) {
        const hrService = { createEmployee: jest.fn(async (data) => ({ id: 1, ...data })) } as unknown as HrService;
        const cache = { hasAny: jest.fn().mockResolvedValue(canViewSensitive) } as unknown as PermissionCacheService;
        return { controller: new HrController(hrService, cache), hrService };
    }
    const req = { user: { id: 11, groupId: 1 } };

    it('requires HR_SENSITIVE:view when user_id is provided', async () => {
        const { controller, hrService } = makeController(false);
        await expect(controller.createEmployee({ full_name: 'Nhân viên Test 01', user_id: 22 }, req))
            .rejects.toThrow('HR_SENSITIVE');
        expect(hrService.createEmployee).not.toHaveBeenCalled();
    });

    it('allows creation without a linked user', async () => {
        const { controller, hrService } = makeController(false);
        await controller.createEmployee({ full_name: 'Nhân viên Test 01', user_id: null }, req);
        expect(hrService.createEmployee).toHaveBeenCalled();
    });

    it('allows a linked user for HR_SENSITIVE readers', async () => {
        const { controller, hrService } = makeController(true);
        await controller.createEmployee({ full_name: 'Nhân viên Test 01', user_id: 22 }, req);
        expect(hrService.createEmployee).toHaveBeenCalledWith({ full_name: 'Nhân viên Test 01', user_id: 22 });
    });
});
