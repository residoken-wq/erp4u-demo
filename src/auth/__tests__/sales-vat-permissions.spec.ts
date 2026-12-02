import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { CustomersController } from '../../customers/customers.controller';
import { SalesController } from '../../sales/sales.controller';
import { PermissionCacheService } from '../permission-cache.service';
import { PermissionsGuard } from '../permissions.guard';
import { RbacGuard } from '../rbac.guard';

describe('Sales VAT route permissions', () => {
  const groupId = 6;
  const vatHandlers = ['issueVatInvoice', 'sendVatInvoiceEmail', 'deleteDraftVatInvoice', 'syncVatInvoiceStatus'] as const;

  function createGuards(updateModule?: string) {
    const reflector = new Reflector();
    const user = { id: 6, groupId };
    const permissions = ['SALES', 'FINANCE'].map((module_code) => ({
      module_code,
      can_view: module_code === 'SALES',
      can_update: module_code === updateModule,
    }));
    const repository = {
      find: async () => permissions,
      findOne: async ({ where }) => permissions.find((p) => p.module_code === where.module_code),
    } as any;
    const legacy = new PermissionsGuard(reflector, repository, {} as any);
    const global = new RbacGuard(
      reflector,
      { verify: () => ({ sub: user.id }) } as any,
      { get: async () => 'ENFORCE' } as any,
      { record: async () => undefined } as any,
      new PermissionCacheService(repository),
      { validate: async () => user } as any,
    );
    return { global, legacy };
  }

  function context(controller: typeof SalesController | typeof CustomersController, handler: Function) {
    const request = {
      user: { id: 6, groupId },
      headers: { authorization: 'Bearer test-token' },
      method: 'POST',
      originalUrl: '/api/sales',
      route: { path: '/sales' },
    };
    return {
      getHandler: () => handler,
      getClass: () => controller,
      switchToHttp: () => ({ getRequest: () => request }),
    } as ExecutionContext;
  }

  describe.each(['FINANCE', 'SALES'])('with %s:update', (module) => {
    it.each(vatHandlers)('allows %s in both guards', async (handler) => {
      const { global, legacy } = createGuards(module);
      const ctx = context(SalesController, SalesController.prototype[handler]);
      await expect(global.canActivate(ctx)).resolves.toBe(true);
      await expect(legacy.canActivate(ctx)).resolves.toBe(true);
    });
  });

  it.each(vatHandlers)('denies %s in both guards without either update permission', async (handler) => {
    const { global, legacy } = createGuards();
    const ctx = context(SalesController, SalesController.prototype[handler]);
    await expect(global.canActivate(ctx)).rejects.toMatchObject({ status: 403 });
    await expect(legacy.canActivate(ctx)).rejects.toMatchObject({ status: 403 });
  });

  it.each([
    ['order', SalesController, SalesController.prototype.update, true],
    ['delivery', SalesController, SalesController.prototype.updateDelivery, false],
    ['customer', CustomersController, CustomersController.prototype.update, true],
  ] as const)('denies %s updates with FINANCE:update alone', async (_label, controller, handler, hasLegacyRule) => {
    const { global, legacy } = createGuards('FINANCE');
    const ctx = context(controller, handler);
    await expect(global.canActivate(ctx)).rejects.toMatchObject({ status: 403 });
    if (hasLegacyRule) {
      await expect(legacy.canActivate(ctx)).rejects.toMatchObject({ status: 403 });
    }
  });
});
