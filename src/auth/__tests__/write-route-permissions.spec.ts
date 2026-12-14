import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InventoryController } from '../../inventory/inventory.controller';
import { MarketingController } from '../../marketing/marketing.controller';
import { ProductsController } from '../../products/products.controller';
import { PurchasingController } from '../../purchasing/purchasing.controller';
import { SalesController } from '../../sales/sales.controller';
import { ShippingController } from '../../shipping/shipping.controller';
import { SystemController } from '../../system/system.controller';
import { UsersController } from '../../users/users.controller';
import { PermissionCacheService } from '../permission-cache.service';
import { PermAction } from '../permission-catalog';
import { PERMISSION_KEY, RBAC_KEY } from '../permissions.decorator';

describe('Write route permissions', () => {
  const reflector = new Reflector();
  const carrierModules = ['SALES', 'INVENTORY'];

  const routes: [Function, string[], PermAction, boolean][] = [
    [PurchasingController.prototype.transition, ['PURCHASE'], 'update', true],
    [PurchasingController.prototype.closeShort, ['PURCHASE'], 'update', true],
    [PurchasingController.prototype.revertToDraft, ['DOC_STATUS_REVERT'], 'update', true],
    [SalesController.prototype.revertOrderDeposit, ['DOC_STATUS_REVERT'], 'update', true],
    [SalesController.prototype.approveDelivery, ['SALES'], 'update', true],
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
    [MarketingController.prototype.calculateSegment, ['MARKETING'], 'update', false],
    [ShippingController.prototype.saveConfig, ['SYSTEM'], 'update', true],
    [ShippingController.prototype.testConnection, ['SYSTEM'], 'update', true],
    [ShippingController.prototype.saveLalamoveConfig, ['SYSTEM'], 'update', true],
    [ShippingController.prototype.testLalamoveConnection, ['SYSTEM'], 'update', true],
    [ProductsController.prototype.calculateAllCosts, ['PRODUCT'], 'update', true],
    [SalesController.prototype.deleteDraftVatInvoice, ['SALES', 'FINANCE'], 'delete', true],
    [SalesController.prototype.downloadEasyInvoicePdf, ['SALES', 'FINANCE'], 'view', true],
    [SystemController.prototype.saveSmtpConfig, ['SYSTEM'], 'update', false],
    [SystemController.prototype.saveCompanyConfig, ['SYSTEM'], 'update', false],
    [SystemController.prototype.saveEasyInvoiceConfig, ['SYSTEM'], 'update', false],
    [SystemController.prototype.saveTemplate, ['SYSTEM'], 'update', false],
    [SystemController.prototype.saveEmailTemplate, ['SYSTEM'], 'update', false],
    [SystemController.prototype.saveHomeConfig, ['CMS'], 'update', false],
    [SystemController.prototype.saveAboutConfig, ['CMS'], 'update', false],
    [SystemController.prototype.saveSOProjectTemplate, ['SYSTEM'], 'update', false],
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

  it('checks cost visibility before calculating all costs', async () => {
    const calculateAllCosts = jest.fn().mockResolvedValue({ updated: 2 });
    const canViewCostPrice = jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const controller = new ProductsController(
      { calculateAllCosts } as unknown as ConstructorParameters<typeof ProductsController>[0],
      { canViewCostPrice } as unknown as PermissionCacheService,
    );
    const req = { user: { groupId: 2 } };

    await expect(controller.calculateAllCosts(req)).rejects.toBeInstanceOf(ForbiddenException);
    expect(calculateAllCosts).not.toHaveBeenCalled();

    await expect(controller.calculateAllCosts(req)).resolves.toEqual({ updated: 2 });
    expect(canViewCostPrice).toHaveBeenCalledTimes(2);
    expect(canViewCostPrice).toHaveBeenCalledWith(req.user, ['PRODUCT', 'PRODUCTION', 'FINANCE']);
    expect(calculateAllCosts).toHaveBeenCalledTimes(1);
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
