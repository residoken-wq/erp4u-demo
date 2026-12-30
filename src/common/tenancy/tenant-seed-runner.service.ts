import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  Optional,
} from '@nestjs/common';
import {
  DEFAULT_TENANT_CONTEXT,
  TenantContext,
} from './tenant-context';
import {
  TENANT_REGISTRY,
  TenantRegistry,
} from './tenant-registry.interface';
import {
  TENANT_SEEDERS,
  TenantSeeder,
} from './tenant-seeder.interface';

@Injectable()
export class TenantSeedRunner implements OnApplicationBootstrap {
  private readonly logger = new Logger(TenantSeedRunner.name);

  constructor(
    @Optional()
    @Inject(TENANT_SEEDERS)
    private readonly seedersProvider?: TenantSeeder[] | TenantSeeder,
    @Optional()
    @Inject(TENANT_REGISTRY)
    private readonly tenantRegistry?: TenantRegistry,
  ) {}

  private registeredSeeders?: TenantSeeder[];

  /**
   * TenancyModule nằm dưới các module nghiệp vụ nên không tự lấy được danh sách seeder;
   * Erp4uCoreModule nạp danh sách vào đây khi khởi động. Cả hệ thống chỉ có MỘT runner:
   * nơi tạo tenant mới (cloud) và lúc boot dùng chung danh sách này.
   */
  registerSeeders(seeders: TenantSeeder[]): void {
    this.registeredSeeders = seeders.filter(Boolean);
  }

  private getSeeders(): TenantSeeder[] {
    if (this.registeredSeeders) return this.registeredSeeders;
    if (!this.seedersProvider) return [];
    if (Array.isArray(this.seedersProvider)) {
      return this.seedersProvider.filter(Boolean);
    }
    return [this.seedersProvider];
  }

  /** `exclude`: tên các seeder nơi gọi không muốn chạy (vd. seeder đổi quyền mặc định). */
  async runForTenant(ctx: TenantContext, options: { exclude?: string[] } = {}): Promise<void> {
    const seeders = this.getSeeders().filter(s => !options.exclude?.includes(s.name));
    if (seeders.length === 0) {
      this.logger.debug(`[${ctx.tenantId}] No tenant seeders registered.`);
      return;
    }

    this.logger.log(
      `[${ctx.tenantId}] Starting seeders (${seeders.length}) for schema "${ctx.schema}"...`,
    );

    await TenantContext.run(ctx, async () => {
      for (const seeder of seeders) {
        const start = Date.now();
        this.logger.log(`[${ctx.tenantId}] Running seeder "${seeder.name}"...`);
        try {
          await seeder.seed();
          const elapsed = Date.now() - start;
          this.logger.log(
            `[${ctx.tenantId}] Seeder "${seeder.name}" completed in ${elapsed}ms`,
          );
        } catch (err: any) {
          const elapsed = Date.now() - start;
          this.logger.error(
            `[${ctx.tenantId}] Seeder "${seeder.name}" failed after ${elapsed}ms: ${err?.message || err}`,
            err?.stack,
          );
          throw err;
        }
      }
    });

    this.logger.log(`[${ctx.tenantId}] All seeders completed successfully.`);
  }

  async runForAllTenants(): Promise<void> {
    const tenants: TenantContext[] = this.tenantRegistry
      ? await this.tenantRegistry.list()
      : [DEFAULT_TENANT_CONTEXT];

    this.logger.log(
      `Running seeders for ${tenants.length} registered tenant(s)...`,
    );
    const failures: { tenantId: string; error: unknown }[] = [];
    for (const tenantCtx of tenants) {
      try {
        await this.runForTenant(tenantCtx);
      } catch (error) {
        failures.push({ tenantId: tenantCtx.tenantId, error });
      }
    }

    const summary = `Seeded ${tenants.length - failures.length}/${tenants.length} tenant(s)`;
    if (!failures.length) {
      this.logger.log(summary);
      return;
    }
    this.logger.error(`${summary}. Failed: ${failures.map(f => f.tenantId).join(', ')}`);
    const fatal = failures.find(f => f.tenantId === DEFAULT_TENANT_CONTEXT.tenantId);
    if (fatal) throw fatal.error;
  }

  async onApplicationBootstrap(): Promise<void> {
    const seedOnBoot = process.env.NODE_ENV === 'production'
      ? process.env.SEED_ON_BOOT === 'true'
      : process.env.SEED_ON_BOOT !== 'false';
    if (seedOnBoot) {
      this.logger.log(
        'SEED_ON_BOOT enabled: executing tenant seeders on boot...',
      );
      await this.runForAllTenants();
    } else {
      this.logger.log('SEED_ON_BOOT disabled: skipping boot-time tenant seeders.');
    }
  }
}
