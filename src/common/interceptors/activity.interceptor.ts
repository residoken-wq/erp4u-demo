import { Injectable, NestInterceptor, ExecutionContext, CallHandler } from '@nestjs/common';
import { Observable } from 'rxjs';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { DEFAULT_TENANT_CONTEXT, TenantContext } from '../tenancy/tenant-context';
import { getRequestClientIp } from '../utils/client-ip.util';
import { positiveInt } from '../utils/positive-int';

const MAX_TRACKED_USERS = 10_000;
const DEFAULT_INTERVAL_MS = 60_000;

@Injectable()
export class ActivityInterceptor implements NestInterceptor {
    private readonly intervalMs = positiveInt(process.env.ACTIVITY_UPDATE_INTERVAL_MS, DEFAULT_INTERVAL_MS);
    private readonly pending = new Set<string>();
    private readonly lastWritten = new Map<string, number>();

    constructor(
        @InjectRepository(User)
        private readonly usersRepository: Repository<User>,
    ) { }

    intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
        const request = context.switchToHttp().getRequest();
        const user = request.user;

        if (user && user.id) {
            const schema = TenantContext.getStore()?.schema ?? DEFAULT_TENANT_CONTEXT.schema;
            const key = schema + ':' + user.id;
            if (!this.pending.has(key)) {
                // Successful writes are inserted in completion order.
                const cutoff = Date.now() - this.intervalMs;
                for (const [id, timestamp] of this.lastWritten) {
                    if (timestamp >= cutoff) break;
                    this.lastWritten.delete(id);
                }
                if (!this.lastWritten.has(key) && this.pending.size + this.lastWritten.size < MAX_TRACKED_USERS) {
                    this.pending.add(key);
                    void this.updateUserActivity(key, user.id, request);
                }
            }
        }

        return next.handle();
    }

    private async updateUserActivity(key: string, userId: number, req: any) {
        try {
            await this.usersRepository.update(userId, {
                last_activity_at: new Date(),
                ip_address: getRequestClientIp(req),
                device_info: req.headers['user-agent'] || 'Unknown'
            });
            this.lastWritten.set(key, Date.now());
        } catch (e) {
            console.warn('Failed to track user activity', e);
        } finally {
            this.pending.delete(key);
        }
    }
}
