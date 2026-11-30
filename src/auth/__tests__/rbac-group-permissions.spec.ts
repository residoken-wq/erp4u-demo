import { ForbiddenException } from '@nestjs/common';
import { assertAnyPermission, hasPermission } from '../rbac-assert.helper';
import { PermissionCacheService } from '../permission-cache.service';
import { RbacController } from '../rbac.controller';

describe('RBAC group permissions', () => {
  const view = { module: 'SYSTEM', action: 'view' } as const;
  const admin = { username: 'admin', groupId: 1 };
  let cache: PermissionCacheService;
  let find: jest.Mock;

  beforeEach(() => {
    find = jest.fn().mockResolvedValue([{ module_code: 'SYSTEM', can_view: true }]);
    cache = new PermissionCacheService({ find } as any);
  });

  it('checks the group for permission helpers even when the username is admin', async () => {
    await expect(hasPermission(admin, cache, 'SYSTEM', 'update')).resolves.toBe(false);
    await expect(assertAnyPermission(admin, cache, [{ module: 'SYSTEM', action: 'update' }]))
      .rejects.toThrow(ForbiddenException);
    await expect(assertAnyPermission(admin, cache, [view])).resolves.toBeUndefined();
    expect(find).toHaveBeenCalledWith({ where: { group_id: 1 } });
  });

  it('hides product and purchase costs when the admin group lacks the required rights', async () => {
    await expect(cache.canViewCostPrice(admin)).resolves.toBe(false);
    await expect(cache.canViewPurchaseCost(admin)).resolves.toBe(false);
    expect(find).toHaveBeenCalledWith({ where: { group_id: 1 } });
  });

  it('returns a 403 for an RBAC report request with only SYSTEM:view', async () => {
    const getReport = jest.fn();
    const controller = new RbacController(undefined, { getReport } as any, cache);

    await expect(controller.getReport({ user: admin })).rejects.toMatchObject({ status: 403 });
    expect(getReport).not.toHaveBeenCalled();
  });

  it('returns the report for a user whose group has SYSTEM:update', async () => {
    find.mockResolvedValue([{ module_code: 'SYSTEM', can_view: true, can_update: true }]);
    const report = { total: 0 };
    const getReport = jest.fn().mockResolvedValue(report);
    const controller = new RbacController(undefined, { getReport } as any, cache);

    await expect(controller.getReport({ user: { username: 'test-user-01', groupId: 2 } }))
      .resolves.toEqual(report);
    expect(getReport).toHaveBeenCalledTimes(1);
  });
});
