import { PermissionCacheService } from '../auth/permission-cache.service';
import { SalesOwnerScopeService } from './sales-owner-scope.service';
import { SystemService } from './system.service';

describe('SalesOwnerScopeService', () => {
  const actor = { id: 12, groupId: 7 };
  const own = { assigned_to_id: 12 };
  const other = { assigned_to_id: 23 };
  const unassigned = { assigned_to_id: null };
  const getValue = jest.fn();
  const hasAny = jest.fn();
  const service = new SalesOwnerScopeService(
    { getValue } as unknown as SystemService,
    { hasAny } as unknown as PermissionCacheService,
  );

  beforeEach(() => jest.resetAllMocks());

  it.each([
    [null, false],
    ['false', false],
    ['false', true],
    ['true', true],
  ])('allows all records with config %s and full permission %s', async (setting, full) => {
    getValue.mockResolvedValue(setting);
    hasAny.mockResolvedValue(full);

    expect(await service.predicate(actor, 'customer')).toBeNull();
    expect(await service.canView(actor, own)).toBe(true);
    expect(await service.canView(actor, other)).toBe(true);
    expect(await service.canView(actor, unassigned)).toBe(true);
    expect(getValue).toHaveBeenCalledWith('SALES_OWNER_SCOPE_ENABLED');
    if (setting === 'true') {
      expect(hasAny).toHaveBeenCalledWith(7, [{ module: 'SALES_SCOPE_ALL', action: 'view' }]);
    } else {
      expect(hasAny).not.toHaveBeenCalled();
    }
  });

  it.each(['customer', 'salesOrder'])('restricts %s to records assigned to the actor', async (alias) => {
    getValue.mockResolvedValue('true');
    hasAny.mockResolvedValue(false);

    expect(await service.predicate(actor, alias)).toEqual({
      sql: `"${alias}"."assigned_to_id" = :salesOwnerScopeActorId`,
      parameters: { salesOwnerScopeActorId: 12 },
    });
    expect(await service.canView(actor, own)).toBe(true);
    expect(await service.canView(actor, other)).toBe(false);
    expect(await service.canView(actor, unassigned)).toBe(false);
  });

  it('denies access without a valid actor when enabled', async () => {
    getValue.mockResolvedValue('1');
    hasAny.mockResolvedValue(true);

    expect(await service.predicate(undefined, 'customer')).toEqual({ sql: '1 = 0', parameters: {} });
    expect(await service.canView({ id: 0, groupId: 7 }, unassigned)).toBe(false);
    expect(await service.canView({ id: actor.id }, own)).toBe(false);
    expect(hasAny).not.toHaveBeenCalled();
  });

  it('defaults the initial owner and requires both permissions to assign someone else', async () => {
    getValue.mockResolvedValue('true');
    expect(await service.initialOwner(actor, null)).toBe(actor.id);

    hasAny.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(service.initialOwner(actor, 23)).rejects.toMatchObject({ status: 403 });

    hasAny.mockResolvedValue(true);
    expect(await service.initialOwner(actor, 23)).toBe(23);
  });
});
