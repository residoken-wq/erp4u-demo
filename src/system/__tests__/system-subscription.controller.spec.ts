import { SystemSubscriptionController } from '../system-subscription.controller';
import { PackageKey } from '../../common/packages/package.registry';
import { NullSubscriptionInfoProvider } from '../../common/subscription/null-subscription-info.provider';
import { SubscriptionInfo, SubscriptionInfoProvider } from '../../common/subscription/subscription-info.interface';

describe('SystemSubscriptionController', () => {
  let controller: SystemSubscriptionController;
  let mockQuotaService: any;
  let mockEntitlementProvider: any;
  let mockDemoModeService: any;

  beforeEach(() => {
    mockQuotaService = {
      getUsage: jest.fn().mockResolvedValue({ used: 3, max: 10 }),
    };
    mockEntitlementProvider = {
      list: jest.fn().mockResolvedValue([
        { key: PackageKey.CORE, enabled: true, validUntil: null, limits: { max_users: 10 } },
        { key: PackageKey.SALES, enabled: true, validUntil: null, limits: null },
      ]),
    };
    mockDemoModeService = {
      isDemoMode: jest.fn().mockReturnValue(false),
    };
  });

  it('returns subscription: null with default NullSubscriptionInfoProvider (open-core)', async () => {
    const defaultProvider = new NullSubscriptionInfoProvider();
    controller = new SystemSubscriptionController(
      defaultProvider,
      mockQuotaService,
      mockEntitlementProvider,
      mockDemoModeService,
    );

    const res = await controller.getSubscription();
    expect(res).toEqual({
      subscription: null,
      users: { used: 3, max: 10 },
      packages: [
        { key: PackageKey.CORE, enabled: true, validUntil: null, limits: { max_users: 10 } },
        { key: PackageKey.SALES, enabled: true, validUntil: null, limits: null },
      ],
    });
  });

  it('returns valid subscription payload with custom provider', async () => {
    const fakeSubscription: SubscriptionInfo = {
      plan_id: 'pro-monthly',
      plan_name: 'Pro',
      status: 'trialing',
      trial_ends_at: '2026-12-23T00:00:00.000Z',
      current_period_end: '2026-12-23T00:00:00.000Z',
      support_contact: {
        email: 'support@example.com',
        phone: '0900000001',
        url: 'https://help.example.com',
      },
    };

    const customProvider: SubscriptionInfoProvider = {
      getCurrent: jest.fn().mockResolvedValue(fakeSubscription),
    };

    controller = new SystemSubscriptionController(
      customProvider,
      mockQuotaService,
      mockEntitlementProvider,
      mockDemoModeService,
    );

    const res = await controller.getSubscription();
    expect(res.subscription).toEqual(fakeSubscription);
    expect(res.users).toEqual({ used: 3, max: 10 });
    expect(res.packages).toHaveLength(2);
  });

  it('returns subscription: null in demo mode even if provider has subscription info', async () => {
    mockDemoModeService.isDemoMode.mockReturnValue(true);

    const fakeSubscription: SubscriptionInfo = {
      plan_id: 'pro-monthly',
      plan_name: 'Pro',
      status: 'active',
      trial_ends_at: null,
      current_period_end: null,
      support_contact: null,
    };

    const customProvider: SubscriptionInfoProvider = {
      getCurrent: jest.fn().mockResolvedValue(fakeSubscription),
    };

    controller = new SystemSubscriptionController(
      customProvider,
      mockQuotaService,
      mockEntitlementProvider,
      mockDemoModeService,
    );

    const res = await controller.getSubscription();
    expect(res.subscription).toBeNull();
    expect(res.users).toEqual({ used: 3, max: 10 });
  });

  describe('listInvoices', () => {
    const invoice = {
      id: 'inv-1', number: 'INV-0001', status: 'open', amount: 1000000, currency: 'VND',
      issued_at: '2026-12-01T00:00:00.000Z', due_at: '2026-12-15T00:00:00.000Z', paid_at: null,
      payment_instructions: 'Chuyen khoan Demo',
    };
    const make = (provider: SubscriptionInfoProvider) =>
      new SystemSubscriptionController(provider, mockQuotaService, mockEntitlementProvider, mockDemoModeService);

    it('requires SYSTEM.update or FINANCE.view permission', () => {
      const keys = Reflect.getMetadataKeys(SystemSubscriptionController.prototype.listInvoices);
      const metas = keys.map((k) => Reflect.getMetadata(k, SystemSubscriptionController.prototype.listInvoices));
      expect(metas).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ tier: 'PERM', any: [{ module: 'SYSTEM', action: 'update' }, { module: 'FINANCE', action: 'view' }] }),
        ]),
      );
    });

    it('returns provider invoices', async () => {
      const c = make({ getCurrent: async () => null, listInvoices: async () => [invoice] });
      expect(await c.listInvoices()).toEqual([invoice]);
    });

    it('returns [] in demo mode without calling provider', async () => {
      mockDemoModeService.isDemoMode.mockReturnValue(true);
      const listInvoices = jest.fn().mockResolvedValue([invoice]);
      const c = make({ getCurrent: async () => null, listInvoices });
      expect(await c.listInvoices()).toEqual([]);
      expect(listInvoices).not.toHaveBeenCalled();
    });

    it('returns [] when provider has no listInvoices', async () => {
      expect(await make(new NullSubscriptionInfoProvider()).listInvoices()).toEqual([]);
    });
  });
  describe('listInvoices permission guard (enforced even in RBAC SHADOW)', () => {
    const { Reflector } = require('@nestjs/core');
    const { ForbiddenException } = require('@nestjs/common');
    const { PermissionsGuard } = require('../../auth/permissions.guard');
    const ctx = () => ({
      getHandler: () => SystemSubscriptionController.prototype.listInvoices,
      getClass: () => SystemSubscriptionController,
      switchToHttp: () => ({ getRequest: () => ({ user: { groupId: 7 } }) }),
    }) as any;
    const guardWith = (perms: object[]) =>
      new PermissionsGuard(new Reflector(), { find: jest.fn().mockResolvedValue(perms) } as any, {} as any);

    it('rejects a user with neither SYSTEM:update nor FINANCE:view', async () => {
      await expect(
        guardWith([{ module_code: 'SYSTEM', can_view: true, can_update: false }, { module_code: 'SALES', can_view: true }])
          .canActivate(ctx()),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it.each([
      [[{ module_code: 'SYSTEM', can_update: true }]],
      [[{ module_code: 'FINANCE', can_view: true }]],
    ])('allows %j', async (perms) => {
      await expect(guardWith(perms).canActivate(ctx())).resolves.toBe(true);
    });
  });
});
