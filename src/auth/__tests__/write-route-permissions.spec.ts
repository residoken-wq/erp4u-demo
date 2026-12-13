import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InventoryController } from '../../inventory/inventory.controller';
import { PurchasingController } from '../../purchasing/purchasing.controller';
import { SalesController } from '../../sales/sales.controller';
import { ShippingController } from '../../shipping/shipping.controller';
import { UsersController } from '../../users/users.controller';
import { PermissionCacheService } from '../permission-cache.service';
import { PermAction } from '../permission-catalog';
import { PERMISSION_KEY, RBAC_KEY } from '../permissions.decorator';

describe('Write route permissions', () => {
  const reflector = new Reflector();
  const carrierModules = ['SALES', 'INVENTORY'];

  const routes: [Function, string[], PermAction, boolean][] = [
    [PurchasingController.prototype.batchDelete, ['PURCHASE'], 'delete', true],
    [SalesController.prototype.cancel, ['SALES'], 'update', true],
    [SalesController.prototype.approveSamples, ['SALES'], 'update', true],
    [SalesController.prototype.complete, ['SALES'], 'update', true],
    [SalesController.prototype.toggleComment, ['SALES'], 'update', true],
    [ShippingController.prototype.cancelGhtkOrder, carrierModules, 'update', true],
    [ShippingController.prototype.cancelLalamoveOrder, carrierModules, 'update', true],
    [InventoryController.prototype.updateGoodsIssue, ['INVENTORY'], 'update', true],
    [UsersController.prototype.updatePerms, ['USERS'], 'update', false],
    [UsersController.prototype.updateGroup, ['USERS'], 'update', false],
  ];

  it.each(routes)('%p requires %j:%s', (handler, modules, action, usesPermissionsGuard) => {
    expect(reflector.get(RBAC_KEY, handler)).toEqual({
      tier: 'PERM',
      any: modules.map(module => ({ module, action })),
    });

    if (usesPermissionsGuard) {
      const legacy = modules.map(moduleCode => ({ moduleCode, action: `can_${action}` }));
      expect(reflector.get(PERMISSION_KEY, handler)).toEqual(
        legacy.length === 1 ? legacy[0] : { any: legacy },
      );
    }
  });

  const groupHandlers = ['updatePerms', 'updateGroup'] as const;

  it.each(groupHandlers)('%s checks USERS:update before saving', async handler => {
    const updateGroupPermissions = jest.fn().mockResolvedValue({ id: 1 });
    const hasAny = jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const controller = new UsersController(
      { updateGroupPermissions } as unknown as ConstructorParameters<typeof UsersController>[0],
      { hasAny } as unknown as PermissionCacheService,
    );
    const user = { groupId: 2 };
    const body = { permissions: [] };

    await expect(controller[handler](1, body, { user })).rejects.toBeInstanceOf(ForbiddenException);
    expect(updateGroupPermissions).not.toHaveBeenCalled();
    await expect(controller[handler](1, body, { user })).resolves.toEqual({ id: 1 });
    expect(hasAny.mock.calls).toEqual([
      [2, [{ module: 'USERS', action: 'update' }]],
      [2, [{ module: 'USERS', action: 'update' }]],
    ]);
    expect(updateGroupPermissions).toHaveBeenCalledWith(1, body, user);
  });
});
