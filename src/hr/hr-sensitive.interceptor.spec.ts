import { ExecutionContext } from '@nestjs/common';
import { firstValueFrom, of } from 'rxjs';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { User } from '../users/entities/user.entity';
import { Employee } from './entities/employee.entity';
import { Payslip } from './entities/payslip.entity';
import { HrSensitiveInterceptor } from './hr-sensitive.interceptor';

function createResponse(canViewSensitive: boolean) {
    const self = Object.assign(new Employee(), { id: 1, user_id: 11, base_salary: 100 });
    const other = Object.assign(new Employee(), {
        id: 2, user_id: 22, base_salary: 200, phone: '0900000001',
        user: Object.assign(new User(), { id: 22, username: 'demo', email: 'demo@example.com' }),
    });
    const payslip = Object.assign(new Payslip(), { id: 3, employee_id: 2, employee: other, base_salary: 200 });
    const context = {
        switchToHttp: () => ({ getRequest: () => ({ user: { id: 11, groupId: 1 } }) }),
    } as ExecutionContext;
    const cache = { hasAny: jest.fn().mockResolvedValue(canViewSensitive) } as unknown as PermissionCacheService;
    const interceptor = new HrSensitiveInterceptor(cache);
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
});
