import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { map } from 'rxjs/operators';
import { hasPermission } from '../auth/rbac-assert.helper';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { Employee } from './entities/employee.entity';
import { User } from '../users/entities/user.entity';
import { Payslip } from './entities/payslip.entity';

function stripSensitiveFields(value: unknown, userId: number, seen = new WeakSet<object>()): unknown {
    if (!value || typeof value !== 'object') return value;
    if (value instanceof Payslip && value.employee?.user_id !== userId) {
        return { id: value.id, employee_id: value.employee_id };
    }
    if (seen.has(value)) return value;
    seen.add(value);

    if (value instanceof Employee && value.user_id !== userId) {
        const employee: Partial<Employee> = value;
        delete employee.base_salary;
        delete employee.date_of_birth;
        delete employee.phone;
        delete employee.address;
        delete employee.gender;
        delete employee.note;
    }

    if (value instanceof User && value.id !== userId) {
        const user: Partial<User> = value;
        delete user.email;
        delete user.ip_address;
        delete user.device_info;
        delete user.last_activity_at;
    }

    for (const [key, child] of Object.entries(value)) {
        const visible = stripSensitiveFields(child, userId, seen);
        if (visible !== child) (value as Record<string, unknown>)[key] = visible;
    }
    return value;
}

@Injectable()
export class HrSensitiveInterceptor implements NestInterceptor {
    constructor(private readonly permCache: PermissionCacheService) {}

    async intercept(context: ExecutionContext, next: CallHandler) {
        const { user } = context.switchToHttp().getRequest();
        if (await hasPermission(user, this.permCache, 'HR_SENSITIVE', 'view')) return next.handle();

        const userId = Number(user?.id ?? user?.userId);
        return next.handle().pipe(map(value => stripSensitiveFields(value, userId)));
    }
}
