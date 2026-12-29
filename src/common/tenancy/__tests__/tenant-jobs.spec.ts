import { Logger } from '@nestjs/common';
import { RbacAccessLogService } from '../../../auth/rbac-access-log.service';
import { PortalWriteCleanupService } from '../../../public/portal-write-cleanup.service';
import { TasksService } from '../../../tasks/tasks.service';
import { DEFAULT_TENANT_CONTEXT, TenantContext } from '../tenant-context';
import { TenantSeedRunner } from '../tenant-seed-runner.service';

describe('tenant job isolation', () => {
  const a = { tenantId: 'a', schema: 'tenant_a' };
  const b = { tenantId: 'b', schema: 'tenant_b' };

  afterEach(() => { jest.restoreAllMocks(); });

  it.each([a, DEFAULT_TENANT_CONTEXT])('finishes the batch after a seed error in $tenantId', async first => {
    const error = new Error('seed failed');
    const seen: string[] = [];
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const runner = new TenantSeedRunner({
      name: 'demo',
      async seed() {
        const id = TenantContext.current().tenantId;
        seen.push(id);
        if (id === first.tenantId) throw error;
      },
    }, { list: async () => [first, b] });
    const batch = runner.runForAllTenants();
    if (first === DEFAULT_TENANT_CONTEXT) await expect(batch).rejects.toBe(error);
    else await expect(batch).resolves.toBeUndefined();
    expect(seen).toEqual([first.tenantId, 'b']);
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('1/2 tenant(s). Failed: ' + first.tenantId));
    await expect(runner.runForTenant(first)).rejects.toBe(error);
  });

  it('runs all three cron jobs for B after context creation fails for A', async () => {
    const registry = { list: async () => [{ ...a, schema: 'bad-schema' }, b] };
    jest.spyOn(console, 'error').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const seen: string[] = [];
    const run = async () => {
      seen.push(TenantContext.current().tenantId);
      return [];
    };
    const qb = { delete: () => qb, from: () => qb, where: () => qb, execute: run };
    await new RbacAccessLogService({ createQueryBuilder: () => qb } as any, registry).cleanOldLogs();
    await new PortalWriteCleanupService({ manager: { query: run } } as any, registry).cleanExpired();
    await new TasksService({ find: run } as any, {} as any, {} as any, {} as any, registry).checkDeadlines();
    expect(seen).toEqual(['b', 'b', 'b']);
  });

  it.each(['UNCLASSIFIED', 'DENY'])('deduplicates %s only within the tenant', async decision => {
    const saved: string[] = [];
    const service = new RbacAccessLogService({
      create: jest.fn(), save: async () => saved.push(TenantContext.current().tenantId),
    } as any);
    for (const ctx of [a, a, b, b]) {
      await TenantContext.run(ctx, () => service.record({
        mode: 'audit', decision, method: 'GET', route: '/demo', user_id: 1,
      }));
    }
    expect(saved).toEqual(['a', 'b']);
  });
});
