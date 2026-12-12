import { DEFAULT_TENANT_CONTEXT, TenantContext } from '../tenant-context';
import { TenantRegistry } from '../tenant-registry.interface';
import { TenantSeeder } from '../tenant-seeder.interface';
import { TenantSeedRunner } from '../tenant-seed-runner.service';

describe('TenantSeedRunner (COV22)', () => {
  const tenantA: TenantContext = { tenantId: 'tenant_demo_a', schema: 'tenant_demo_a' };

  it('returns early when no seeders are registered (undefined or empty/falsy array)', async () => {
    const runnerUndefined = new TenantSeedRunner(undefined, undefined);
    await expect(runnerUndefined.runForTenant(tenantA)).resolves.toBeUndefined();

    const runnerEmpty = new TenantSeedRunner([] as any, undefined);
    await expect(runnerEmpty.runForTenant(tenantA)).resolves.toBeUndefined();

    const runnerFalsy = new TenantSeedRunner([null as any, undefined as any], undefined);
    await expect(runnerFalsy.runForTenant(tenantA)).resolves.toBeUndefined();
  });

  it('accepts a single TenantSeeder instance (non-array) and runs inside TenantContext', async () => {
    const seenTenants: string[] = [];
    const singleSeeder: TenantSeeder = {
      name: 'single-seeder',
      async seed() {
        seenTenants.push(TenantContext.current().tenantId);
      },
    };

    const runner = new TenantSeedRunner(singleSeeder);
    await runner.runForTenant(tenantA);

    expect(seenTenants).toEqual(['tenant_demo_a']);
  });

  it('falls back to DEFAULT_TENANT_CONTEXT when tenantRegistry is not provided', async () => {
    const seen: TenantContext[] = [];
    const seeder: TenantSeeder = {
      name: 'default-tenant-seeder',
      async seed() {
        seen.push(TenantContext.current());
      },
    };

    const runner = new TenantSeedRunner([seeder]);
    await runner.runForAllTenants();

    expect(seen).toEqual([DEFAULT_TENANT_CONTEXT]);
  });

  it('handles empty tenant list from registry without running seeders', async () => {
    const seedMock = jest.fn();
    const registry: TenantRegistry = {
      list: jest.fn(async () => []),
    };

    const runner = new TenantSeedRunner([{ name: 'noop', seed: seedMock }], registry);
    await runner.runForAllTenants();

    expect(registry.list).toHaveBeenCalledTimes(1);
    expect(seedMock).not.toHaveBeenCalled();
  });

  it('rethrows both Error and non-Error failures from seeders', async () => {
    const runnerErr = new TenantSeedRunner({
      name: 'err-seeder',
      async seed() {
        throw new Error('Seed failure');
      },
    });
    await expect(runnerErr.runForTenant(tenantA)).rejects.toThrow('Seed failure');

    const runnerString = new TenantSeedRunner({
      name: 'str-seeder',
      async seed() {
        throw 'string failure';
      },
    });
    await expect(runnerString.runForTenant(tenantA)).rejects.toBe('string failure');
  });

  it('honors SEED_ON_BOOT=false and executes when SEED_ON_BOOT!=false', async () => {
    const seedMock = jest.fn(async () => {});
    const runner = new TenantSeedRunner([{ name: 'boot-seeder', seed: seedMock }]);
    const prev = process.env.SEED_ON_BOOT;

    try {
      process.env.SEED_ON_BOOT = 'false';
      await runner.onApplicationBootstrap();
      expect(seedMock).not.toHaveBeenCalled();

      process.env.SEED_ON_BOOT = 'true';
      await runner.onApplicationBootstrap();
      expect(seedMock).toHaveBeenCalledTimes(1);
    } finally {
      if (prev === undefined) {
        delete process.env.SEED_ON_BOOT;
      } else {
        process.env.SEED_ON_BOOT = prev;
      }
    }
  });
});
