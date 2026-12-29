import { DEFAULT_TENANT_CONTEXT, TenantContext } from '../../tenancy/tenant-context';
import { DbEntitlementProvider } from '../db-entitlement.provider';
import { PackageKey } from '../package.registry';

it('isolates entitlement records, TTL and invalidation by tenant and schema', async () => {
  const a = { tenantId: 'a', schema: 'first' };
  const b = { tenantId: 'b', schema: 'first' };
  const moved = { ...a, schema: 'second' };
  const find = jest.fn(async ({ where }) => [{
    package_key: PackageKey.SALES, enabled: where.tenant_id === 'a',
    limits: { seats: TenantContext.current().schema === 'second' ? 2 : 1 },
  }]);
  const provider = new DbEntitlementProvider({ find } as any);
  const enabled = (ctx: TenantContext) => TenantContext.run(ctx, () => provider.isEnabled(PackageKey.SALES));
  const clock = jest.spyOn(Date, 'now').mockReturnValue(1000);
  try {
    expect(await enabled(a)).toBe(true);
    clock.mockReturnValue(31000);
    expect(await enabled(b)).toBe(false);
    expect(await TenantContext.run(moved, () => provider.getLimits(PackageKey.SALES))).toEqual({ seats: 2 });
    clock.mockReturnValue(61001);
    await enabled(a);
    await enabled(b);
    TenantContext.run(b, () => provider.invalidate());
    await enabled(b);
    await enabled(a);
    await enabled(moved);
    await enabled(DEFAULT_TENANT_CONTEXT);
    expect(find.mock.calls.map(([query]) => query.where.tenant_id)).toEqual(['a', 'b', 'a', 'a', 'b', 'default']);
  } finally {
    clock.mockRestore();
  }
});
