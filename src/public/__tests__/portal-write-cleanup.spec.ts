import {
  PortalWriteCleanupService,
  PORTAL_WRITE_CLEANUP_BATCH_SIZE,
  resolvePortalWriteRetentionDays,
} from '../portal-write-cleanup.service';

const DAY = 24 * 60 * 60 * 1000;

/** Giả lập bảng trong bộ nhớ: query nhận (sql, [cutoff, limit]) và xoá dòng quá hạn. */
function makeRepo(createdAts: number[]) {
  const rows = [...createdAts];
  const query = jest.fn(async (_sql: string, params: [Date, number]) => {
    const [cutoff, limit] = params;
    const expired = rows.filter((t) => t < cutoff.getTime()).sort((a, b) => a - b).slice(0, limit);
    for (const t of expired) rows.splice(rows.indexOf(t), 1);
    return [{ n: expired.length }];
  });
  return { repo: { manager: { query } } as any, rows, query };
}

describe('resolvePortalWriteRetentionDays', () => {
  it('defaults to 7 when unset/invalid', () => {
    expect(resolvePortalWriteRetentionDays(undefined)).toBe(7);
    expect(resolvePortalWriteRetentionDays('')).toBe(7);
    expect(resolvePortalWriteRetentionDays('abc')).toBe(7);
  });
  it('clamps values below 2 up to 2', () => {
    expect(resolvePortalWriteRetentionDays('1')).toBe(2);
    expect(resolvePortalWriteRetentionDays('0')).toBe(2);
    expect(resolvePortalWriteRetentionDays('-5')).toBe(2);
  });
  it('accepts valid values', () => {
    expect(resolvePortalWriteRetentionDays('30')).toBe(30);
    expect(resolvePortalWriteRetentionDays('2')).toBe(2);
  });
});

describe('PortalWriteCleanupService', () => {
  const now = Date.UTC(2026, 11, 22);
  const OLD_ENV = process.env.PORTAL_WRITE_RETENTION_DAYS;

  afterEach(() => {
    jest.restoreAllMocks();
    if (OLD_ENV === undefined) delete process.env.PORTAL_WRITE_RETENTION_DAYS;
    else process.env.PORTAL_WRITE_RETENTION_DAYS = OLD_ENV;
  });

  it('deletes only rows older than the retention window and keeps recent ones', async () => {
    const { repo, rows } = makeRepo([now - 10 * DAY, now - 8 * DAY, now - 6 * DAY, now - 1 * DAY]);
    const service = new PortalWriteCleanupService(repo);
    const deleted = await service.deleteExpired(7, now);
    expect(deleted).toBe(2);
    expect(rows).toEqual([now - 6 * DAY, now - 1 * DAY]);
  });

  it('deletes in batches until fewer than a full batch is returned', async () => {
    const total = PORTAL_WRITE_CLEANUP_BATCH_SIZE * 2 + 10;
    const { repo, rows, query } = makeRepo(Array.from({ length: total }, (_, i) => now - 30 * DAY + i));
    const service = new PortalWriteCleanupService(repo);
    const deleted = await service.deleteExpired(7, now);
    expect(deleted).toBe(total);
    expect(rows).toHaveLength(0);
    expect(query).toHaveBeenCalledTimes(3);
    expect(query.mock.calls[0][1][1]).toBe(PORTAL_WRITE_CLEANUP_BATCH_SIZE);
  });

  it('cleanExpired clamps N < 2 to 2 days', async () => {
    process.env.PORTAL_WRITE_RETENTION_DAYS = '1';
    const { repo, rows } = makeRepo([Date.now() - 3 * DAY, Date.now() - 1 * DAY]);
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const service = new PortalWriteCleanupService(repo);
    await service.cleanExpired();
    // 3 ngày bị xoá, 1 ngày được giữ (nếu không kẹp, dòng 1 ngày cũng có thể bị xoá)
    expect(rows).toHaveLength(1);
  });

  it('cleanExpired uses 7 days by default', async () => {
    delete process.env.PORTAL_WRITE_RETENTION_DAYS;
    const { repo, rows } = makeRepo([Date.now() - 8 * DAY, Date.now() - 5 * DAY]);
    jest.spyOn(console, 'log').mockImplementation(() => {});
    await new PortalWriteCleanupService(repo).cleanExpired();
    expect(rows).toHaveLength(1);
  });

  it('runs once per tenant from the registry', async () => {
    const { repo, query } = makeRepo([]);
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const registry = {
      list: jest.fn().mockResolvedValue([
        { tenantId: 'a', schema: 'tenant_a' },
        { tenantId: 'b', schema: 'tenant_b' },
      ]),
    };
    await new PortalWriteCleanupService(repo, registry as any).cleanExpired();
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('does not throw when the DB fails and continues with other tenants', async () => {
    const query = jest.fn().mockRejectedValueOnce(new Error('db down')).mockResolvedValue([{ n: 0 }]);
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const registry = {
      list: jest.fn().mockResolvedValue([
        { tenantId: 'a', schema: 'tenant_a' },
        { tenantId: 'b', schema: 'tenant_b' },
      ]),
    };
    const service = new PortalWriteCleanupService({ manager: { query } } as any, registry as any);
    await expect(service.cleanExpired()).resolves.toBeUndefined();
    expect(errSpy).toHaveBeenCalled();
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('does not throw when listing tenants fails', async () => {
    const { repo } = makeRepo([]);
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const registry = { list: jest.fn().mockRejectedValue(new Error('registry down')) };
    await expect(new PortalWriteCleanupService(repo, registry as any).cleanExpired()).resolves.toBeUndefined();
  });
});
