import { ExecutionContext } from '@nestjs/common';
import { firstValueFrom, from } from 'rxjs';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { User } from '../../users/entities/user.entity';
import { Employee } from '../entities/employee.entity';
import { HrController } from '../hr.controller';
import { HrMeController } from '../hr-me.controller';
import { HrService } from '../hr.service';
import { HrSensitiveInterceptor } from '../hr-sensitive.interceptor';

describe('HR employee profile visibility', () => {
    const account = { id: 22, username: 'nhan-vien-test-01', full_name: 'Nhân viên Test 01' };
    const sensitive = {
        base_salary: 2600000,
        bank_account_number: '0000000001',
        citizen_id: '000000000001',
        social_insurance_number: '0000000002',
        tax_code: '0000000003',
    };

    function setup(canViewSensitive: boolean, userId: number) {
        const profile = Object.assign(new Employee(), {
            id: 2, user_id: account.id, full_name: account.full_name, department: 'Demo',
            user: Object.assign(new User(), { ...account, email: 'test01@example.com', group_id: 10 }),
            ...sensitive,
        });
        const service = {
            findAllEmployees: jest.fn().mockResolvedValue([profile]),
            findOneEmployee: jest.fn().mockResolvedValue(profile),
            findEmployeeByUserId: jest.fn().mockResolvedValue(profile),
        } as unknown as HrService;
        const cache = { hasAny: jest.fn().mockResolvedValue(canViewSensitive) };
        const permCache = cache as unknown as PermissionCacheService;
        const hr = new HrController(service, permCache);
        const me = new HrMeController(service);
        const request = { user: { userId, groupId: 1 } };
        const interceptor = new HrSensitiveInterceptor(permCache);
        const read = async <T>(controller: HrController | HrMeController, handler: Function, result: Promise<T>) => {
            const context = {
                switchToHttp: () => ({ getRequest: () => request }),
                getHandler: () => handler,
                getClass: () => controller.constructor,
            } as unknown as ExecutionContext;
            return firstValueFrom(await interceptor.intercept(context, { handle: () => from(result) }));
        };
        return { hr, me, request, read, cache };
    }

    it.each(['list', 'detail', 'by-user'])('limits %s to general profile fields for HR:view', async route => {
        const { hr, read, cache } = setup(false, 11);
        let result: unknown;
        if (route === 'list') {
            [result] = await read(hr, hr.findAllEmployees, hr.findAllEmployees());
        } else if (route === 'detail') {
            result = await read(hr, hr.findOneEmployee, hr.findOneEmployee('2'));
        } else {
            result = await read(hr, hr.findEmployeeByUserId, hr.findEmployeeByUserId('22'));
        }

        expect(cache.hasAny).toHaveBeenCalledWith(1, [{ module: 'HR_SENSITIVE', action: 'view' }]);
        expect(result).toEqual({ id: 2, user_id: 22, full_name: account.full_name, department: 'Demo', user: account });
    });

    it('preserves a full profile for HR_SENSITIVE and for self-service', async () => {
        const authorized = setup(true, 11);
        await expect(authorized.read(authorized.hr, authorized.hr.findOneEmployee, authorized.hr.findOneEmployee('2')))
            .resolves.toMatchObject({ ...sensitive, user: { ...account, email: 'test01@example.com' } });

        const own = setup(false, 22);
        await expect(own.read(own.me, own.me.getMyProfile, own.me.getMyProfile(own.request)))
            .resolves.toMatchObject({ ...sensitive, user: { ...account, email: 'test01@example.com' } });
    });

    it('applies the directory profile limits even to the caller’s own record', async () => {
        const { hr, read } = setup(false, 22);
        await expect(read(hr, hr.findEmployeeByUserId, hr.findEmployeeByUserId('22')))
            .resolves.toEqual({ id: 2, user_id: 22, full_name: account.full_name, department: 'Demo', user: account });
    });
});
