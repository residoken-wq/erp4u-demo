import { Inject, Injectable, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Cron } from '@nestjs/schedule';
import { Repository } from 'typeorm';
import { PortalWriteRequest } from './entities/portal-write-request.entity';
import { DEFAULT_TENANT_CONTEXT, TenantContext } from '../common/tenancy/tenant-context';
import { TENANT_REGISTRY, TenantRegistry } from '../common/tenancy/tenant-registry.interface';

export const PORTAL_WRITE_RETENTION_DEFAULT_DAYS = 7;
/** Cửa sổ chống gửi lặp là 24h → giữ tối thiểu 2 ngày. */
export const PORTAL_WRITE_RETENTION_MIN_DAYS = 2;
export const PORTAL_WRITE_CLEANUP_BATCH_SIZE = 5000;
/** Chặn vòng lặp vô hạn: tối đa 200 lô (1 triệu dòng) mỗi tenant mỗi lần chạy. */
const MAX_BATCHES_PER_RUN = 200;

/** Đọc PORTAL_WRITE_RETENTION_DAYS; mặc định 7, kẹp tối thiểu 2. */
export function resolvePortalWriteRetentionDays(raw: string | undefined = process.env.PORTAL_WRITE_RETENTION_DAYS): number {
  const parsed = Number((raw ?? '').trim());
  if (!raw || !raw.trim() || !Number.isFinite(parsed)) return PORTAL_WRITE_RETENTION_DEFAULT_DAYS;
  return Math.max(PORTAL_WRITE_RETENTION_MIN_DAYS, parsed);
}

@Injectable()
export class PortalWriteCleanupService {
  constructor(
    @InjectRepository(PortalWriteRequest)
    private readonly repo: Repository<PortalWriteRequest>,
    @Optional()
    @Inject(TENANT_REGISTRY)
    private readonly tenantRegistry?: TenantRegistry,
  ) {}

  /** Xoá theo lô các bản ghi chống lặp quá hạn. Trả về số dòng đã xoá. */
  async deleteExpired(retentionDays: number, now: number = Date.now()): Promise<number> {
    const cutoff = new Date(now - retentionDays * 24 * 60 * 60 * 1000);
    let total = 0;
    for (let i = 0; i < MAX_BATCHES_PER_RUN; i++) {
      const rows: Array<{ n: number | string }> = await this.repo.manager.query(
        `WITH d AS (
           DELETE FROM portal_write_requests
           WHERE key_hash IN (
             SELECT key_hash FROM portal_write_requests
             WHERE created_at < $1
             ORDER BY created_at
             LIMIT $2
           )
           RETURNING 1
         ) SELECT count(*)::int AS n FROM d`,
        [cutoff, PORTAL_WRITE_CLEANUP_BATCH_SIZE],
      );
      const n = Number(rows?.[0]?.n ?? 0);
      total += n;
      if (n < PORTAL_WRITE_CLEANUP_BATCH_SIZE) break;
    }
    return total;
  }

  @Cron('30 3 * * *')
  async cleanExpired(): Promise<void> {
    const retentionDays = resolvePortalWriteRetentionDays();
    let tenants: Array<{ tenantId: string; schema: string }>;
    try {
      tenants = this.tenantRegistry ? await this.tenantRegistry.list() : [DEFAULT_TENANT_CONTEXT];
    } catch (e) {
      console.error('[PortalWriteCleanupService] Cannot list tenants:', e instanceof Error ? e.message : 'unknown error');
      return;
    }
    for (const tenant of tenants) {
      await TenantContext.run(tenant, async () => {
        try {
          const deleted = await this.deleteExpired(retentionDays);
          console.log(
            `[PortalWriteCleanupService][tenant=${tenant.tenantId}] Deleted ${deleted} portal_write_requests older than ${retentionDays} days`,
          );
        } catch (e) {
          // Không để lỗi DB làm sập app; chỉ log thông điệp, không log nội dung response.
          console.error(
            `[PortalWriteCleanupService][tenant=${tenant.tenantId}] Error cleaning portal_write_requests:`,
            e instanceof Error ? e.message : 'unknown error',
          );
        }
      });
    }
  }
}
