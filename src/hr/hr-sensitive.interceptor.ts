import { CallHandler, ExecutionContext, Injectable, NestInterceptor, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { map } from 'rxjs/operators';
import { hasPermission } from '../auth/rbac-assert.helper';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { Employee } from './entities/employee.entity';
import { User } from '../users/entities/user.entity';
import { Payslip } from './entities/payslip.entity';

export const SKIP_HR_SENSITIVE_KEY = 'skipHrSensitive';
const EMPLOYEE_DIRECTORY_KEY = 'employeeDirectory';
export const EmployeeDirectory = () => SetMetadata(EMPLOYEE_DIRECTORY_KEY, true);
/**
 * Bỏ qua lọc dữ liệu nhân sự cho route có phạm vi cột trả về riêng
 * (VD route chi lương của Kế toán, service đã chỉ chọn cột cần thiết).
 */
export const SkipHrSensitive = () => SetMetadata(SKIP_HR_SENSITIVE_KEY, true);

const GENERAL_EMPLOYEE_FIELDS = new Set<string>([
    'id', 'user_id', 'user', 'full_name', 'department', 'position', 'hire_date',
    'work_shift_id', 'work_shift', 'is_active', 'created_at', 'updated_at',
]);

function stripSensitiveFields(value: unknown, userId?: number, seen = new WeakSet<object>()): unknown {
    if (!value || typeof value !== 'object') return value;
    if (value instanceof Payslip && (userId === undefined || value.employee?.user_id !== userId)) {
        return { id: value.id, employee_id: value.employee_id };
    }
    if (seen.has(value)) return value;
    seen.add(value);

    if (value instanceof Employee && (userId === undefined || value.user_id !== userId)) {
        const fields = value as unknown as Record<string, unknown>;
        for (const key of Object.keys(fields)) {
            if (!GENERAL_EMPLOYEE_FIELDS.has(key)) delete fields[key];
        }
        if (value.user) {
            const { id, username, full_name } = value.user;
            fields.user = { id, username, full_name };
        }
    }

    if (value instanceof User && (userId === undefined || value.id !== userId)) {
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
        const handler = context.getHandler();
        const skip = this.reflector.getAllAndOverride<boolean>(SKIP_HR_SENSITIVE_KEY, [handler, context.getClass()]);
        if (skip) return next.handle();
        const { user } = context.switchToHttp().getRequest();
        if (await hasPermission(user, this.permCache, 'HR_SENSITIVE', 'view')) return next.handle();

        const userId = this.reflector.get<boolean>(EMPLOYEE_DIRECTORY_KEY, handler)
            ? undefined
            : Number(user?.id ?? user?.userId);
        return next.handle().pipe(map(value => stripSensitiveFields(value, userId)));
    }
}
