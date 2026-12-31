import { RbacController } from '../rbac.controller';
import { RbacAccessLogService } from '../rbac-access-log.service';
import { RbacAccessLog } from '../entities/rbac-access-log.entity';
import { DEFAULT_TENANT_CONTEXT, TenantContext } from '../../common/tenancy/tenant-context';

describe('RbacAccessLogService', () => {
  const makeQueryBuilder = (rawResult: any[] = []) => {
    const qb: any = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      addGroupBy: jest.fn().mockReturnThis(),
      having: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      delete: jest.fn().mockReturnThis(),
      from: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 1 }),
      getRawMany: jest.fn().mockResolvedValue(rawResult),
    };
    return qb;
  };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('onModuleInit', () => {
    it('runs DDL setup inside default tenant context and swallows errors', async () => {
      const query = jest.fn().mockResolvedValue(undefined);
      const service = new RbacAccessLogService({ manager: { query } } as any);

      await service.onModuleInit();
      expect(query).toHaveBeenCalledTimes(1);
      expect(query.mock.calls[0][0]).toContain('CREATE TABLE IF NOT EXISTS rbac_access_logs');

      query.mockRejectedValueOnce(new Error('db down'));
      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      await expect(service.onModuleInit()).resolves.toBeUndefined();
      expect(errSpy).toHaveBeenCalled();
    });
  });

  describe('record', () => {
    it('saves entry with truncated user_agent and deduplicates within TTL', async () => {
      const logRepo = {
        create: jest.fn((d) => ({ ...d })),
        save: jest.fn().mockResolvedValue({}),
      };
      const service = new RbacAccessLogService(logRepo as any);

      const longUa = 'A'.repeat(250);
      await service.record({
        mode: 'SHADOW',
        decision: 'DENY_NO_PERM',
        method: 'GET',
        route: '/api/sales/orders',
        required: 'SALES:view',
        user_id: 1,
        username: 'demo01',
        group_id: 2,
        ip: '127.0.0.1',
        user_agent: longUa,
      });

      expect(logRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          required: 'SALES:view',
          user_agent: 'A'.repeat(200),
        }),
      );
      expect(logRepo.save).toHaveBeenCalledTimes(1);

      // Duplicate within 5-minute TTL is ignored
      await service.record({
        mode: 'SHADOW',
        decision: 'DENY_NO_PERM',
        method: 'GET',
        route: '/api/sales/orders',
        user_id: 1,
        ip: '127.0.0.1',
      });
      expect(logRepo.save).toHaveBeenCalledTimes(1);
    });

    it('deduplicates UNCLASSIFIED entries by method+route across users and handles missing optional fields', async () => {
      const logRepo = {
        create: jest.fn((d) => ({ ...d })),
        save: jest.fn().mockResolvedValue({}),
      };
      const service = new RbacAccessLogService(logRepo as any);

      await service.record({
        mode: 'SHADOW',
        decision: 'UNCLASSIFIED',
        method: 'POST',
        route: '/api/unknown',
      });
      await service.record({
        mode: 'SHADOW',
        decision: 'UNCLASSIFIED',
        method: 'POST',
        route: '/api/unknown',
        user_id: 42,
        ip: '10.0.0.1',
      });

      expect(logRepo.save).toHaveBeenCalledTimes(1);
      expect(logRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          required: null,
          user_id: null,
          username: null,
          group_id: null,
          ip: null,
          user_agent: null,
        }),
      );
    });

    it('evicts expired keys when dedupeMap exceeds 5000 entries and swallows save errors', async () => {
      const logRepo = {
        create: jest.fn((d) => ({ ...d })),
        save: jest.fn().mockRejectedValue(new Error('insert failed')),
      };
      const service = new RbacAccessLogService(logRepo as any);
      const map = (service as any).dedupeMap as Map<string, number>;
      const stale = Date.now() - 2 * 60 * 60 * 1000;
      for (let i = 0; i < 5001; i++) {
        map.set(i % 2 === 0 ? `UNCLASSIFIED|GET|/r${i}` : `GET|/r${i}|1|ALLOW|`, stale);
      }

      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      await expect(
        service.record({
          mode: 'ENFORCE',
          decision: 'ALLOW',
          method: 'GET',
          route: '/api/health',
        }),
      ).resolves.toBeUndefined();

      expect(map.size).toBe(1);
      expect(errSpy).toHaveBeenCalled();
    });
  });

  describe('cleanOldLogs', () => {
    it('deletes logs older than 90 days for every tenant and catches per-tenant errors', async () => {
      const qb = makeQueryBuilder();
      qb.execute
        .mockResolvedValueOnce({ affected: 3 })
        .mockRejectedValueOnce(new Error('tenant 2 db error'));
      const logRepo = { createQueryBuilder: jest.fn(() => qb) };
      const tenantA = { ...DEFAULT_TENANT_CONTEXT, tenantId: 'tenant_a' };
      const tenantB = { ...DEFAULT_TENANT_CONTEXT, tenantId: 'tenant_b' };
      const tenantRegistry = { list: jest.fn().mockResolvedValue([tenantA, tenantB]) };
      const seenTenants: string[] = [];
      jest.spyOn(TenantContext, 'run').mockImplementation(async (t, fn) => {
        seenTenants.push(t.tenantId);
        return fn();
      });
      const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      const service = new RbacAccessLogService(logRepo as any, tenantRegistry as any);
      await service.cleanOldLogs();

      expect(seenTenants).toEqual(['tenant_a', 'tenant_b']);
      expect(qb.from).toHaveBeenCalledWith(RbacAccessLog);
      expect(logSpy).toHaveBeenCalledTimes(1);
      expect(errSpy).toHaveBeenCalledTimes(1);
    });

    it('falls back to DEFAULT_TENANT_CONTEXT when tenantRegistry is not injected', async () => {
      const qb = makeQueryBuilder();
      const logRepo = { createQueryBuilder: jest.fn(() => qb) };
      const service = new RbacAccessLogService(logRepo as any);
      jest.spyOn(console, 'log').mockImplementation(() => {});

      await service.cleanOldLogs();

      expect(qb.execute).toHaveBeenCalledTimes(1);
    });
  });

  describe('getReadiness', () => {
    it('clamps days between 1 and 30 and formats route and unclassified metrics', async () => {
      const routesQb = makeQueryBuilder([
        {
          method: 'POST',
          route: '/api/sales',
          required: '',
          would_deny: '4',
          distinct_users: '2',
          last_seen: '2026-12-07T00:00:00.000Z',
        },
      ]);
      const unclassifiedQb = makeQueryBuilder([
        {
          method: 'GET',
          route: '/api/legacy',
          hit_count: '12',
          first_seen: '2026-12-01T00:00:00.000Z',
          last_seen: '2026-12-07T00:00:00.000Z',
        },
      ]);
      const logRepo = {
        createQueryBuilder: jest
          .fn()
          .mockReturnValueOnce(routesQb)
          .mockReturnValueOnce(unclassifiedQb),
      };
      const service = new RbacAccessLogService(logRepo as any);

      const resMax = await service.getReadiness(99);
      expect(resMax).toEqual({
        days: 30,
        routes: [
          {
            method: 'POST',
            route: '/api/sales',
            required: null,
            would_deny: 4,
            distinct_users: 2,
            last_seen: '2026-12-07T00:00:00.000Z',
          },
        ],
        unclassified_routes: [
          {
            method: 'GET',
            route: '/api/legacy',
            hit_count: 12,
            first_seen: '2026-12-01T00:00:00.000Z',
            last_seen: '2026-12-07T00:00:00.000Z',
          },
        ],
      });

      logRepo.createQueryBuilder
        .mockReturnValueOnce(makeQueryBuilder([]))
        .mockReturnValueOnce(makeQueryBuilder([]));
      await expect(service.getReadiness(-5)).resolves.toMatchObject({ days: 1 });

      logRepo.createQueryBuilder
        .mockReturnValueOnce(makeQueryBuilder([]))
        .mockReturnValueOnce(makeQueryBuilder([]));
      await expect(service.getReadiness(0)).resolves.toMatchObject({ days: 7 });
    });
  });

  it.each([1000, 1001])('signals truncation only above 1000 rows (%i)', async (count) => {
    const rows = Array.from({ length: count }, (_, id) => ({ id }));
    const res = { setHeader: jest.fn() } as any;
    const qb = makeQueryBuilder(rows);
    const service = new RbacAccessLogService({ createQueryBuilder: () => qb } as any);
    const controller = new RbacController({} as any, service, { hasAny: async () => true } as any);
    const result = await controller.getUnclassified({ user: { groupId: 1 } }, res);
    expect(qb.limit).toHaveBeenCalledWith(1001);
    expect(result).toHaveLength(1000);
    expect(result[999].id).toBe(999);
    if (count > 1000) expect(res.setHeader).toHaveBeenCalledWith('X-Truncated', '1');
    else expect(res.setHeader).not.toHaveBeenCalled();
  });

  describe('getReport and getUnclassifiedRoutes', () => {
    it('applies date range and decision filters when provided and skips decision=ALL', async () => {
      const qb = makeQueryBuilder([{ method: 'GET', route: '/api/x', count: 5 }]);
      const logRepo = { createQueryBuilder: jest.fn(() => qb) };
      const service = new RbacAccessLogService(logRepo as any);

      await expect(service.getReport('2026-12-01', '2026-12-07', 'DENY_NO_PERM')).resolves.toEqual({
        items: [{ method: 'GET', route: '/api/x', count: 5 }],
        truncated: false,
      });
      expect(qb.limit).toHaveBeenCalledWith(1001);
      expect(qb.andWhere).toHaveBeenCalledWith('log.created_at >= :from', {
        from: new Date('2026-11-30T17:00:00Z'),
      });
      expect(qb.andWhere).toHaveBeenCalledWith('log.created_at < :to', {
        to: new Date('2026-12-07T17:00:00Z'),
      });
      expect(qb.andWhere).toHaveBeenCalledWith('log.decision = :decision', {
        decision: 'DENY_NO_PERM',
      });

      qb.andWhere.mockClear();
      await expect(service.getReport(undefined, '2026-12-07T12:00:00.000Z', 'ALL')).resolves.toEqual({
        items: [{ method: 'GET', route: '/api/x', count: 5 }],
        truncated: false,
      });
      expect(qb.andWhere).toHaveBeenCalledTimes(1);
      expect(qb.andWhere).toHaveBeenCalledWith('log.created_at <= :to', {
        to: new Date('2026-12-07T12:00:00.000Z'),
      });
    });

    it('returns truncated=true and slices to 1000 items when 1001 rows are returned', async () => {
      const rows = Array.from({ length: 1001 }, (_, i) => ({
        method: 'GET',
        route: `/api/r${i}`,
        count: 1001 - i,
      }));
      const qb = makeQueryBuilder(rows);
      const logRepo = { createQueryBuilder: jest.fn(() => qb) };
      const service = new RbacAccessLogService(logRepo as any);

      const res = await service.getReport();
      expect(qb.limit).toHaveBeenCalledWith(1001);
      expect(res.truncated).toBe(true);
      expect(res.items).toHaveLength(1000);
      expect(res.items[0]).toEqual(rows[0]);
      expect(res.items[999]).toEqual(rows[999]);
    });

    it('returns truncated=false when exactly 1000 rows are returned', async () => {
      const rows = Array.from({ length: 1000 }, (_, i) => ({
        method: 'GET',
        route: `/api/r${i}`,
        count: 1000 - i,
      }));
      const qb = makeQueryBuilder(rows);
      const logRepo = { createQueryBuilder: jest.fn(() => qb) };
      const service = new RbacAccessLogService(logRepo as any);

      const res = await service.getReport();
      expect(res.truncated).toBe(false);
      expect(res.items).toHaveLength(1000);
    });

    it('queries unclassified routes ordered by hit_count', async () => {
      const qb = makeQueryBuilder([{ route: '/api/misc', method: 'GET', hit_count: 3 }]);
      const logRepo = { createQueryBuilder: jest.fn(() => qb) };
      const service = new RbacAccessLogService(logRepo as any);

      await expect(service.getUnclassifiedRoutes()).resolves.toEqual([
        { route: '/api/misc', method: 'GET', hit_count: 3 },
      ]);
      expect(qb.where).toHaveBeenCalledWith("log.decision = 'UNCLASSIFIED'");
    });
  });
});
