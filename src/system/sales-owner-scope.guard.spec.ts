import { ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { CustomersController } from '../customers/customers.controller';
import { SalesController } from '../sales/sales.controller';
import { SalesReturnController } from '../sales/sales-return.controller';
import { SalesOwnerScopeGuard } from './sales-owner-scope.guard';
import { SalesOwnerScopeService } from './sales-owner-scope.service';
import { SystemService } from './system.service';

describe('owner scope on direct HTTP routes', () => {
  const actor = { id: 12, groupId: 7 };
  const getValue = jest.fn();
  const hasAny = jest.fn();
  const scope = new SalesOwnerScopeService(
    { getValue } as unknown as SystemService,
    { hasAny } as unknown as PermissionCacheService,
  );
  const getRawOne = jest.fn();
  const query = {
    select: jest.fn().mockReturnThis(),
    from: jest.fn().mockReturnThis(),
    innerJoin: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getRawOne,
  };
  const createQueryBuilder = jest.fn(() => query);
  const guard = new SalesOwnerScopeGuard(
    new Reflector(), scope, { createQueryBuilder } as unknown as DataSource,
  );

  function context(handler: Function, params: Record<string, string>, body?: object) {
    return {
      getHandler: () => handler,
      switchToHttp: () => ({ getRequest: () => ({ user: actor, params, body }) }),
    } as unknown as ExecutionContext;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    hasAny.mockResolvedValue(false);
    getValue.mockResolvedValue('true');
  });

  it.each([
    [CustomersController.prototype.findOne, { id: '8' }],
    [SalesController.prototype.findOne, { idOrCode: 'BG-DEMO-01' }],
    [SalesController.prototype.downloadEasyInvoicePdf, { id: '8' }],
    [SalesReturnController.prototype.getReturnById, { id: '8' }],
  ])('returns 404 for another owner or an unassigned record', async (handler, params) => {
    for (const assigned_to_id of [23, null]) {
      getRawOne.mockImplementationOnce(async () => {
        const parameters = query.andWhere.mock.calls.slice(-1)[0]?.[1];
        return assigned_to_id === parameters?.salesOwnerScopeActorId ? { assigned_to_id } : undefined;
      });
      await expect(guard.canActivate(context(handler, params))).rejects.toBeInstanceOf(NotFoundException);
      expect(query.andWhere).toHaveBeenLastCalledWith(
        '"owner"."assigned_to_id" = :salesOwnerScopeActorId', { salesOwnerScopeActorId: actor.id },
      );
    }
  });

  it.each([['false', false], ['true', true]])(
    'keeps direct access unrestricted with setting %s and full scope %s',
    async (setting, full) => {
      getValue.mockResolvedValue(setting);
      hasAny.mockResolvedValue(full);
      await expect(guard.canActivate(context(SalesController.prototype.findOne, { idOrCode: '8' })))
        .resolves.toBe(true);
      expect(createQueryBuilder).not.toHaveBeenCalled();
    },
  );

  it('resolves a return through its parent order', async () => {
    getRawOne.mockResolvedValueOnce({ assigned_to_id: actor.id });
    await expect(guard.canActivate(context(SalesReturnController.prototype.getReturnById, { id: '8' })))
      .resolves.toBe(true);
    expect(query.from).toHaveBeenCalledWith('sales_returns', 'child');
    expect(query.innerJoin).toHaveBeenCalledWith('sales_orders', 'owner', 'owner.id = child.sales_order_id');
  });

  it.each([
    SalesController.prototype.previewDeliveryEmail,
    SalesController.prototype.sendDeliveryEmail,
  ])('checks the parent delivery order for %p', async handler => {
    const request = context(handler, { deliveryId: '42' });
    getRawOne.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ assigned_to_id: actor.id });
    await expect(guard.canActivate(request)).rejects.toBeInstanceOf(NotFoundException);
    await expect(guard.canActivate(request)).resolves.toBe(true);
    expect(query.from).toHaveBeenCalledWith('sales_deliveries', 'child');
    expect(query.innerJoin).toHaveBeenCalledWith('sales_orders', 'owner', 'owner.id = child.order_id');
    expect(query.where).toHaveBeenCalledWith('child.id = :value', { value: 42 });
    expect(query.andWhere).toHaveBeenCalledWith(
      '"owner"."assigned_to_id" = :salesOwnerScopeActorId', { salesOwnerScopeActorId: actor.id },
    );

    createQueryBuilder.mockClear();
    getValue.mockResolvedValue('false');
    await expect(guard.canActivate(request)).resolves.toBe(true);
    expect(createQueryBuilder).not.toHaveBeenCalled();
  });

  it('rejects reassignment by an actor with restricted scope', async () => {
    getRawOne.mockResolvedValueOnce({ assigned_to_id: actor.id });
    await expect(guard.canActivate(context(SalesController.prototype.update, { id: '8' }, { assigned_to_id: 23 })))
      .rejects.toBeInstanceOf(ForbiddenException);
  });
});
