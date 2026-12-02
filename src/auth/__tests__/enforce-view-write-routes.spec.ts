import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { RbacGuard } from '../rbac.guard';
import { PermissionsGuard } from '../permissions.guard';
import { PermissionCacheService } from '../permission-cache.service';
import { RbacModeService } from '../rbac-mode.service';
import { RbacAccessLogService } from '../rbac-access-log.service';
import { CustomersController } from '../../customers/customers.controller';
import { ProductsController } from '../../products/products.controller';
import { PlanningController } from '../../planning/planning.controller';
import { SalesController } from '../../sales/sales.controller';

describe('ENFORCE-VIEWWRITE2: 4 write routes require update permission (not view-only)', () => {
  const reflector = new Reflector();

  interface RouteSpec {
    label: string;
    controllerClass: any;
    handlerName: string;
    moduleCode: string;
    hasLegacyRequirePermission: boolean;
  }

  const routes: RouteSpec[] = [
    {
      label: 'POST /customers/:id/impersonate',
      controllerClass: CustomersController,
      handlerName: 'impersonate',
      moduleCode: 'SALES',
      hasLegacyRequirePermission: true,
    },
    {
      label: 'POST /products/calculate-all-costs',
      controllerClass: ProductsController,
      handlerName: 'calculateAllCosts',
      moduleCode: 'PRODUCT',
      hasLegacyRequirePermission: true,
    },
    {
      label: 'POST /planning/pfo/:id/calculate-bom',
      controllerClass: PlanningController,
      handlerName: 'calculateBom',
      moduleCode: 'PRODUCTION',
      hasLegacyRequirePermission: false,
    },
    {
      label: 'POST /sales/analytics/push-reminder',
      controllerClass: SalesController,
      handlerName: 'pushReminder',
      moduleCode: 'SALES',
      hasLegacyRequirePermission: true,
    },
  ];

  function buildGuards(groupPermissions: any[]) {
    const permRepo = {
      find: jest.fn().mockResolvedValue(groupPermissions),
      findOne: jest.fn().mockImplementation(async ({ where }: any) =>
        groupPermissions.find(
          (p) => p.group_id === where.group_id && p.module_code === where.module_code,
        ) || null,
      ),
    } as any;

    const permCache = new PermissionCacheService(permRepo);
    const jwtService = {
      verify: jest.fn().mockReturnValue({ sub: 10, username: 'test-user', group_id: 2 }),
    } as unknown as JwtService;
    const rbacModeService = {
      get: jest.fn().mockResolvedValue('ENFORCE'),
    } as unknown as RbacModeService;
    const accessLog = {
      record: jest.fn().mockResolvedValue(undefined),
    } as unknown as RbacAccessLogService;
    const jwtStrategy = {
      validate: async (payload: any) => ({
        id: payload.sub,
        userId: payload.sub,
        username: payload.username,
        groupId: payload.group_id,
      }),
    } as any;

    const rbacGuard = new RbacGuard(
      reflector,
      jwtService,
      rbacModeService,
      accessLog,
      permCache,
      jwtStrategy,
    );
    const permissionsGuard = new PermissionsGuard(reflector, permRepo, {} as any);

    return { rbacGuard, permissionsGuard };
  }

  function createContext(controllerClass: any, handlerName: string, groupId = 2): ExecutionContext {
    const req: any = {
      headers: { authorization: 'Bearer test.jwt.token' },
      method: 'POST',
      originalUrl: '/api/test',
      baseUrl: '',
      route: { path: '/api/test' },
      ip: '127.0.0.1',
      user: { id: 10, userId: 10, username: 'test-user', groupId },
    };
    return {
      getClass: () => controllerClass,
      getHandler: () => controllerClass.prototype[handlerName],
      switchToHttp: () => ({
        getRequest: () => req,
        getResponse: jest.fn(),
        getNext: jest.fn(),
      }),
    } as any;
  }

  describe.each(routes)('$label', (spec) => {
    it('denies (403) when group only has :view permission', async () => {
      const { rbacGuard, permissionsGuard } = buildGuards([
        {
          group_id: 2,
          module_code: spec.moduleCode,
          can_view: true,
          can_create: false,
          can_update: false,
          can_delete: false,
          view_cost_price: true,
        },
      ]);
      const ctx = createContext(spec.controllerClass, spec.handlerName);

      await expect(rbacGuard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
      if (spec.hasLegacyRequirePermission) {
        await expect(permissionsGuard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
      }
    });

    it('denies (403) when group has :create but lacks :update', async () => {
      const { rbacGuard, permissionsGuard } = buildGuards([
        {
          group_id: 2,
          module_code: spec.moduleCode,
          can_view: true,
          can_create: true,
          can_update: false,
          can_delete: false,
          view_cost_price: true,
        },
      ]);
      const ctx = createContext(spec.controllerClass, spec.handlerName);

      await expect(rbacGuard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
      if (spec.hasLegacyRequirePermission) {
        await expect(permissionsGuard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
      }
    });

    it('allows when group has :update permission', async () => {
      const { rbacGuard, permissionsGuard } = buildGuards([
        {
          group_id: 2,
          module_code: spec.moduleCode,
          can_view: true,
          can_create: false,
          can_update: true,
          can_delete: false,
          view_cost_price: true,
        },
      ]);
      const ctx = createContext(spec.controllerClass, spec.handlerName);

      await expect(rbacGuard.canActivate(ctx)).resolves.toBe(true);
      await expect(permissionsGuard.canActivate(ctx)).resolves.toBe(true);
    });
  });
});
