import { DynamicModule, Inject, Injectable, Module } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import {
  TENANT_MAIL_FALLBACK,
  TenantMailFallback,
} from '../common/services/tenant-mail-fallback';
import { EmailService } from '../common/services/email.service';
import { Erp4uCoreModule } from '../erp4u-core.module';
import {
  TENANT_RESOLVER,
  TenantResolver,
} from '../common/tenancy/tenant-resolver.interface';
import {
  TENANT_REGISTRY,
  TenantRegistry,
} from '../common/tenancy/tenant-registry.interface';
import { SingleTenantResolver } from '../common/tenancy/single-tenant.resolver';
import { SingleTenantRegistry } from '../common/tenancy/single-tenant.registry';
import { TenantSeedRunner } from '../common/tenancy/tenant-seed-runner.service';
import { TenantContextMiddleware } from '../common/tenancy/tenant-context.middleware';
import {
  ENTITLEMENT_PROVIDER,
  EntitlementProvider,
} from '../common/packages/entitlement-provider.interface';
import { PackageKey } from '../common/packages/package.registry';
import {
  FILE_STORAGE,
  FileStorage,
} from '../common/storage/file-storage.interface';
import { LocalFileStorage } from '../common/storage/local-file-storage.service';
import {
  SUBSCRIPTION_INFO_PROVIDER,
  SubscriptionInfoProvider,
} from '../common/subscription/subscription-info.interface';
import {
  HELP_CONTENT_PROVIDER,
  HelpContentProvider,
} from '../help/help-content-provider.interface';
import { UploadService } from '../upload/upload.service';
import { MeEntitlementsController } from '../common/packages/me-entitlements.controller';
import { INSTALLED_ADDONS } from '../common/packages/installed-addons.token';
import { ProductsService } from '../products/products.service';
import { HrService } from '../hr/hr.service';

export function createMockDataSourceFactory() {
  const dummyRepo = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    findByIds: jest.fn().mockResolvedValue([]),
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => x),
    count: jest.fn().mockResolvedValue(0),
    delete: jest.fn().mockResolvedValue({ affected: 0 }),
    update: jest.fn().mockResolvedValue({ affected: 0 }),
    createQueryBuilder: jest.fn(() => ({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
      getOne: jest.fn().mockResolvedValue(null),
    })),
  };

  const mockDataSource = {
    isInitialized: true,
    options: { type: 'postgres' },
    entityMetadatas: [],
    subscribers: [],
    getRepository: jest.fn(() => dummyRepo),
    getTreeRepository: jest.fn(() => dummyRepo),
    getMongoRepository: jest.fn(() => dummyRepo),
    getMetadata: jest.fn(() => ({
      tableName: 'mock_table',
      columns: [],
      relations: [],
    })),
    query: jest.fn().mockResolvedValue([]),
    createQueryRunner: jest.fn(() => ({
      connect: jest.fn(),
      release: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      query: jest.fn().mockResolvedValue([]),
      manager: {
        getRepository: jest.fn(() => dummyRepo),
      },
    })),
    destroy: jest.fn().mockResolvedValue(undefined),
  } as unknown as DataSource;

  return async () => mockDataSource;
}

const FAKE_PLUGIN_TOKEN = Symbol('FAKE_PLUGIN_TOKEN');

@Injectable()
class FakePluginService {
  constructor(
    @Inject(TENANT_RESOLVER) public readonly resolver: TenantResolver,
    @Inject(TENANT_REGISTRY) public readonly registry: TenantRegistry,
    @Inject(ENTITLEMENT_PROVIDER)
    public readonly entitlements: EntitlementProvider,
    @Inject(FILE_STORAGE) public readonly storage: FileStorage,
  ) {}
}

@Module({})
class FakePluginModule {
  static register(label: string): DynamicModule {
    return {
      module: FakePluginModule,
      providers: [
        { provide: FAKE_PLUGIN_TOKEN, useValue: label },
        FakePluginService,
      ],
      exports: [FAKE_PLUGIN_TOKEN, FakePluginService],
    };
  }
}

/** Giống PlatformModule của bản cloud: đứng cạnh core, chỉ thấy các provider global. */
@Injectable()
class SiblingProvisioningService {
  constructor(public readonly seedRunner: TenantSeedRunner) {}
}

@Module({ providers: [SiblingProvisioningService] })
class SiblingPlatformModule {}

describe('Erp4uCoreModule.forRoot()', () => {
  jest.setTimeout(30_000);

  it('wires custom plugins and overrides TENANT_RESOLVER, TENANT_REGISTRY, ENTITLEMENT_PROVIDER, FILE_STORAGE, SUBSCRIPTION_INFO_PROVIDER', async () => {
    const fakeResolver: TenantResolver = {
      resolve: jest.fn(async () => ({
        tenantId: 'tenant_custom',
        schema: 'tenant_custom',
      })),
    };

    const fakeRegistry: TenantRegistry = {
      list: jest.fn(async () => [
        { tenantId: 'tenant_custom', schema: 'tenant_custom' },
      ]),
    };

    const fakeEntitlementProvider: EntitlementProvider = {
      isEnabled: jest.fn(async (pkg: PackageKey) => pkg === PackageKey.CORE),
      getLimits: jest.fn(async () => ({ max_users: 5 })),
      list: jest.fn(async () => [
        { key: PackageKey.CORE, enabled: true, limits: null, validUntil: null },
      ]),
    };

    const fakeSubscriptionInfoProvider: SubscriptionInfoProvider = {
      getCurrent: jest.fn(async () => ({
        plan_id: 'pro',
        plan_name: 'Pro',
        status: 'active',
        trial_ends_at: null,
        current_period_end: null,
      })),
    };

    const fakeHelpContentProvider: HelpContentProvider = {
      getPublished: jest.fn(async () => ({
        version: 'v1',
        articles: [],
        videos: [],
      })),
    };

    const fakeFileStorage: FileStorage = {
      put: jest.fn(async (key) => ({
        key: `s3/${key}`,
        url: `https://cdn.example.com/${key}`,
      })),
      get: jest.fn(async () => null),
      delete: jest.fn(async () => true),
      url: jest.fn((key) => `https://cdn.example.com/${key}`),
    };

    const fakeMailFallback: TenantMailFallback = {
      isConfigured: jest.fn(async () => true),
      send: jest.fn(async () => undefined),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [
        Erp4uCoreModule.forRoot({
          plugins: [FakePluginModule.register('cloud-plugin-v1')],
          tenantResolver: fakeResolver,
          tenantRegistry: fakeRegistry,
          entitlementProvider: fakeEntitlementProvider,
          subscriptionInfoProvider: fakeSubscriptionInfoProvider,
          helpContentProvider: fakeHelpContentProvider,
          fileStorage: fakeFileStorage,
          tenantMailFallback: fakeMailFallback,
          dataSourceFactory: createMockDataSourceFactory(),
        }),
      ],
    }).compile();

    // 1. Verify each DI token resolves to the fake implementation
    expect(moduleRef.get(TENANT_RESOLVER)).toBe(fakeResolver);
    expect(moduleRef.get(TENANT_REGISTRY)).toBe(fakeRegistry);
    expect(moduleRef.get(ENTITLEMENT_PROVIDER)).toBe(fakeEntitlementProvider);
    expect(moduleRef.get(SUBSCRIPTION_INFO_PROVIDER)).toBe(fakeSubscriptionInfoProvider);
    expect(moduleRef.get(HELP_CONTENT_PROVIDER)).toBe(fakeHelpContentProvider);
    expect(moduleRef.get(FILE_STORAGE)).toBe(fakeFileStorage);
    expect(moduleRef.get(TENANT_MAIL_FALLBACK)).toBe(fakeMailFallback);
    expect((moduleRef.get(EmailService, { strict: false }) as any).mailFallback).toBe(fakeMailFallback);

    // 2. Verify plugin module was loaded and receives all overridden core tokens
    expect(moduleRef.get(FAKE_PLUGIN_TOKEN)).toBe('cloud-plugin-v1');
    const pluginService = moduleRef.get(FakePluginService);
    expect(pluginService.resolver).toBe(fakeResolver);
    expect(pluginService.registry).toBe(fakeRegistry);
    expect(pluginService.entitlements).toBe(fakeEntitlementProvider);
    expect(pluginService.storage).toBe(fakeFileStorage);

    // 3. Verify core consumers receive the overridden providers too
    const middleware = moduleRef.get(TenantContextMiddleware);
    await new Promise<void>((resolve, reject) => {
      middleware.use({} as any, {} as any, (err?: any) => {
        if (err) return reject(err);
        resolve();
      });
    });
    expect(fakeResolver.resolve).toHaveBeenCalledTimes(1);

    const uploadService = moduleRef.get(UploadService) as any;
    expect(uploadService.fileStorage).toBe(fakeFileStorage);

    const meEntitlements = moduleRef.get(MeEntitlementsController) as any;
    expect(meEntitlements.entitlementProvider).toBe(fakeEntitlementProvider);

    await moduleRef.close();
  });

  it('uses default single-tenant providers when forRoot() is called without overrides', async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [
        Erp4uCoreModule.forRoot({
          dataSourceFactory: createMockDataSourceFactory(),
        }),
      ],
    }).compile();

    expect(moduleRef.get(TENANT_RESOLVER)).toBeInstanceOf(SingleTenantResolver);
    expect(moduleRef.get(TENANT_REGISTRY)).toBeInstanceOf(SingleTenantRegistry);
    expect(moduleRef.get(FILE_STORAGE)).toBeInstanceOf(LocalFileStorage);
    expect(moduleRef.get(TENANT_MAIL_FALLBACK)).toBeNull();

    await moduleRef.close();
  });

  it('compiles in open-core with core modules and exports INSTALLED_ADDONS', async () => {
    const dynamicModule = Erp4uCoreModule.forRoot({
      dataSourceFactory: createMockDataSourceFactory(),
    });

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [dynamicModule],
    }).compile();

    expect(moduleRef.get(ProductsService)).toBeDefined();
    expect(moduleRef.get(HrService)).toBeDefined();
    expect(moduleRef.get(INSTALLED_ADDONS)).toBeDefined();

    await moduleRef.close();
  });

  it('handles deprecated includePremium: true gracefully (no crash, logs warning)', async () => {
    const dynamicModule = Erp4uCoreModule.forRoot({
      includePremium: true,
      dataSourceFactory: createMockDataSourceFactory(),
    });

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [dynamicModule],
    }).compile();

    expect(moduleRef.get(ProductsService)).toBeDefined();
    expect(moduleRef.get(HrService)).toBeDefined();

    await moduleRef.close();
  });

  it('module đứng cạnh core tạo tenant mới thì chạy đủ seeder của core và extraSeeders', async () => {
    const seed = jest.fn(async () => undefined);
    const moduleRef = await Test.createTestingModule({
      imports: [
        SiblingPlatformModule,
        Erp4uCoreModule.forRoot({
          extraSeeders: [{ name: 'extra', seed }],
          dataSourceFactory: createMockDataSourceFactory(),
        }),
      ],
    }).compile();
    moduleRef.get(Erp4uCoreModule).onModuleInit();

    const runner = moduleRef.get(SiblingProvisioningService).seedRunner;
    const names = (runner as any).getSeeders().map((s: { name: string }) => s.name);
    expect(names).toEqual(expect.arrayContaining(['default-groups-seed', 'rbac-seed', 'hr-review-questions-seed', 'new-tenant-defaults-seed', 'extra']));
    expect(moduleRef.get(TenantSeedRunner, { each: true, strict: false })).toHaveLength(1);

    await moduleRef.close();
  });
});
