import { CallHandler, ExecutionContext, Injectable, NestInterceptor, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { map } from 'rxjs/operators';
import { hasPermission } from '../auth/rbac-assert.helper';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { Employee } from './entities/employee.entity';
import { User } from '../users/entities/user.entity';
import { Payslip } from './entities/payslip.entity';

export const SKIP_HR_SENSITIVE_KEY = 'skipHrSensitive';
/**
 * Bỏ qua lọc dữ liệu nhân sự cho route có phạm vi cột trả về riêng
 * (VD route chi lương của Kế toán, service đã chỉ chọn cột cần thiết).
 */
export const SkipHrSensitive = () => SetMetadata(SKIP_HR_SENSITIVE_KEY, true);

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
    constructor(
        private readonly permCache: PermissionCacheService,
        private readonly reflector: Reflector = new Reflector(),
    ) {}

    async intercept(context: ExecutionContext, next: CallHandler) {
        const skip = this.reflector.getAllAndOverride<boolean>(SKIP_HR_SENSITIVE_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);
        if (skip) return next.handle();
        const { user } = context.switchToHttp().getRequest();
        if (await hasPermission(user, this.permCache, 'HR_SENSITIVE', 'view')) return next.handle();

        const userId = Number(user?.id ?? user?.userId);
        return next.handle().pipe(map(value => stripSensitiveFields(value, userId)));
    }
}
