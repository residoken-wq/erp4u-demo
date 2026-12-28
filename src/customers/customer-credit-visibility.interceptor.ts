import { CallHandler, ExecutionContext, Injectable, NestInterceptor, StreamableFile } from '@nestjs/common';
import { Stream } from 'node:stream';
import { Observable, tap } from 'rxjs';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { Customer } from './customer.entity';

export const CUSTOMER_FINANCE_VIEW = Symbol('customerFinanceView');

function hideCustomerCredit(value: unknown, seen = new WeakSet<object>()): void {
  if (!value || typeof value !== 'object' || seen.has(value)) return;
  if (Buffer.isBuffer(value) || value instanceof Date ||
      value instanceof Stream || value instanceof StreamableFile) return;

  seen.add(value);
  if (value instanceof Customer) delete value.credit_balance;
  for (const child of Object.values(value)) hideCustomerCredit(child, seen);
}

@Injectable()
export class CustomerCreditVisibilityInterceptor implements NestInterceptor {
  constructor(private readonly permCache: PermissionCacheService) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest();
    if (!req.user || !['GET', 'POST', 'PUT', 'PATCH'].includes(req.method)) return next.handle();

    const groupId = req.user.groupId ?? req.user.group_id;
    req[CUSTOMER_FINANCE_VIEW] = !!groupId &&
      await this.permCache.hasAny(groupId, [{ module: 'FINANCE', action: 'view' }]);
    if (req[CUSTOMER_FINANCE_VIEW]) return next.handle();

    return next.handle().pipe(tap(data => hideCustomerCredit(data)));
  }
}
