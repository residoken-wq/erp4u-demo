import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import type { Request } from 'express';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../../app.module';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { RbacModeService } from '../../auth/rbac-mode.service';
import { buildDataSourceOptions } from '../../database/data-source';
import { stopBackgroundJobs } from '../../test-utils/stop-background-jobs';
import { installTenantConnectionHook } from '../../common/tenancy/tenant-connection.hook';
import { DEFAULT_TENANT_CONTEXT, TenantContext } from '../../common/tenancy/tenant-context';
import { TENANT_REGISTRY, TenantRegistry } from '../../common/tenancy/tenant-registry.interface';
import { TENANT_RESOLVER, TenantResolver } from '../../common/tenancy/tenant-resolver.interface';
import { LIST_LIMIT } from '../../common/limited-list';
import { HrService } from '../../hr/hr.service';
import { MarketingService } from '../marketing.service';
import { CampaignStatus, CampaignType } from '../entities/marketing-campaign.entity';

const TENANT_CAPS: TenantContext = {
  tenantId: 'tenant_marketing_review_caps',
  schema: 'tenant_marketing_review_caps',
};
const S = '"tenant_marketing_review_caps"';

async function runMigrationsForSchema(schema: string): Promise<void> {
  const ds = new DataSource(
    buildDataSourceOptions(process.env, {
      schema,
      synchronize: false,
      migrationsRun: false,
      extra: {
        options: `-c search_path=${schema},public`,
      },
    }),
  );
  await ds.initialize();
  try {
    installTenantConnectionHook(ds);
    await TenantContext.run({ tenantId: schema, schema }, async () => {
      await ds.runMigrations();
    });
  } finally {
    await ds.destroy();
  }
}

describe('Marketing and 360 review list caps (PostgreSQL)', () => {
  jest.setTimeout(120_000);

  let adminDs: DataSource;
  let app: INestApplication;
  let jwtService: JwtService;

  const headerTenantResolver: TenantResolver = {
    async resolve(req: Request): Promise<TenantContext> {
      const headerVal = req.headers['x-test-tenant'];
      const raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
      if (raw === TENANT_CAPS.tenantId) return TENANT_CAPS;
      return DEFAULT_TENANT_CONTEXT;
    },
  };

  const testTenantRegistry: TenantRegistry = {
    async list(): Promise<TenantContext[]> {
      return [TENANT_CAPS];
    },
  };

  const USERS: Record<'admin' | 'staff', { id: number; username: string; groupId: number }> = {
    admin: { id: 1, username: 'admin_caps', groupId: 1 },
    staff: { id: 2, username: 'staff_caps', groupId: 2 },
  };

  const bearerFor = (who: keyof typeof USERS): string => {
    const u = USERS[who];
    return `Bearer ${jwtService.sign({
      sub: u.id,
      username: u.username,
      group_id: u.groupId,
      tid: TENANT_CAPS.tenantId,
      sv: 0,
    })}`;
  };

  const apiGet = (url: string, who: keyof typeof USERS = 'admin') =>
    request(app.getHttpServer())
      .get(url)
      .set('X-Test-Tenant', TENANT_CAPS.tenantId)
      .set('Authorization', bearerFor(who));

  beforeAll(async () => {
    process.env.DB_AUTO_MIGRATE = 'false';
    process.env.SEED_ON_BOOT = 'false';
    adminDs = new DataSource(buildDataSourceOptions(process.env, {
      entities: [], migrations: [], synchronize: false, migrationsRun: false,
    }));
    await adminDs.initialize();
    await adminDs.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp" SCHEMA public`);
    await adminDs.query(`DROP SCHEMA IF EXISTS ${S} CASCADE`);
    await adminDs.query(`CREATE SCHEMA ${S}`);
    await runMigrationsForSchema(TENANT_CAPS.schema);

    const salt = await bcrypt.genSalt(10);
    const passHash = await bcrypt.hash('demo123', salt);

    await adminDs.query(
      `INSERT INTO ${S}."user_groups" ("id", "name", "description") VALUES
       (1, 'Admin', 'Admin group'),
       (2, 'HR Basic', 'HR view without HR_SENSITIVE')
       ON CONFLICT DO NOTHING`,
    );

    await adminDs.query(
      `INSERT INTO ${S}."group_permissions" ("group_id", "module_code", "can_view", "can_create", "can_update", "can_delete") VALUES
       (1, 'SYSTEM', true, true, true, true),
       (1, 'HR', true, true, true, true),
       (1, 'HR_SENSITIVE', true, false, false, false),
       (2, 'HR', true, false, false, false)
       ON CONFLICT DO NOTHING`,
    );

    await adminDs.query(
      `INSERT INTO ${S}."users" ("id", "username", "password", "full_name", "group_id", "is_active", "email") VALUES
       (1, 'admin_caps', '${passHash}', 'Nhân viên Demo 01', 1, true, 'nv01@example.com'),
       (2, 'staff_caps', '${passHash}', 'Nhân viên Demo 02', 2, true, 'nv02@example.com')
       ON CONFLICT DO NOTHING`,
    );

    await adminDs.query(
      `INSERT INTO ${S}."employees" ("id", "user_id", "full_name", "base_salary", "is_active") VALUES
       (101, 1, 'Nhân viên Demo 01', 15000000, true),
       (102, 2, 'Nhân viên Demo 02', 12000000, true)
       ON CONFLICT DO NOTHING`,
    );

    await adminDs.query(
      `INSERT INTO ${S}."system_configs" ("key", "value", "description") VALUES
       ('RBAC_MODE', 'ENFORCE', 'RBAC')
       ON CONFLICT ("key") DO UPDATE SET "value" = 'ENFORCE'`,
    );

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(TENANT_RESOLVER)
      .useValue(headerTenantResolver)
      .overrideProvider(TENANT_REGISTRY)
      .useValue(testTenantRegistry)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    stopBackgroundJobs(app);

    jwtService = moduleRef.get(JwtService);
    moduleRef.get(PermissionCacheService).clearAll();
    moduleRef.get(RbacModeService).clearAllCache();
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      if (adminDs?.isInitialized) {
        try {
          await adminDs.query(`DROP SCHEMA IF EXISTS ${S} CASCADE`);
        } finally {
          await adminDs.destroy();
        }
      }
    }
  });

  // Raw SQL keeps the explicit IDs (TypeORM insert() drops values for generated primary keys).
  async function insertRows(table: string, rows: Record<string, unknown>[]): Promise<void> {
    const cols = Object.keys(rows[0]);
    const params: unknown[] = [];
    const values = rows.map(row => '(' + cols.map(col => {
      params.push(row[col]);
      return '$' + params.length;
    }).join(', ') + ')');
    await adminDs.query(
      `INSERT INTO ${S}."${table}" (${cols.map(col => `"${col}"`).join(', ')}) VALUES ${values.join(', ')}`,
      params,
    );
  }

  // Newest first. Smaller IDs are newer across pairs, with a tie within each pair.
  const history = Array.from({ length: LIST_LIMIT + 6 }, (_, i) => ({
    id: 1000 + (i ^ 1),
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, -Math.floor(i / 2))),
  }));
  const oldest = [
    { id: 2, created_at: new Date('2024-02-01T00:00:00Z') },
    { id: 1, created_at: new Date('2024-01-01T00:00:00Z') },
  ];

  function expectPage(page: { items: { id: number }[] }, retained: typeof oldest) {
    expect(page).toMatchObject({
      total: history.length + retained.length, limit: LIST_LIMIT, truncated: true,
    });
    const expected = [...history.slice(0, LIST_LIMIT - retained.length), ...retained];
    expect(page.items.map(row => row.id)).toEqual(expected.map(row => row.id));
  }

  it('keeps old RUNNING and SCHEDULED campaigns alongside recent drafts and completions', async () => {
    await TenantContext.run(TENANT_CAPS, async () => {
      const rows = [...oldest, ...history].map(row => ({
        ...row,
        name: `Chiến dịch Demo ${row.id}`,
        type: CampaignType.EMAIL,
        status: row.id === 1 ? CampaignStatus.RUNNING : row.id === 2 ? CampaignStatus.SCHEDULED
          : row.id % 2 ? CampaignStatus.DRAFT : CampaignStatus.COMPLETED,
      }));
      await insertRows('marketing_campaigns', rows);
      expectPage(await app.get(MarketingService).findLimitedCampaigns(), oldest);
    });
  });

  it('returns the newest 500 segments, breaking timestamp ties by descending ID', async () => {
    await TenantContext.run(TENANT_CAPS, async () => {
      const rows = history.map(row => ({ ...row, name: `Phân khúc Demo ${row.id}` }));
      await insertRows('customer_segments', rows);
      const page = await app.get(MarketingService).findLimitedSegments();
      expect(page.items).toHaveLength(500);
      expectPage(page, []);
    });
  });

  describe('360 reviews', () => {
    beforeAll(async () => {
      await TenantContext.run(TENANT_CAPS, async () => {
        const campaigns = [...oldest, ...history].map(row => ({
          ...row,
          title: `Đợt đánh giá Demo ${row.id}`,
          status: row.id === 1 ? 'DRAFT' : row.id === 2 ? 'ACTIVE' : 'COMPLETED',
        }));
        await insertRows('review_campaigns', campaigns);
      });
    });

    it('retains both DRAFT and ACTIVE campaigns older than the completed history', async () => {
      await TenantContext.run(TENANT_CAPS, async () => {
        expectPage(await app.get(HrService).findLimitedReviewCampaigns(), oldest);
      });
    });

    it('GET /hr/me/reviews scopes pending and submitted reviews to the signed-in reviewer', async () => {
      await TenantContext.run(TENANT_CAPS, async () => {
        const reviews = [...oldest, ...history].map(row => ({
          ...row, campaign_id: row.id, reviewer_id: 102, reviewee_id: 101,
          status: row.id <= 2 ? 'PENDING' : 'SUBMITTED',
        }));
        // Both foreign rows would be visible if either branch lost its reviewer filter.
        reviews.push(
          { id: 3, campaign_id: 2, reviewer_id: 101, reviewee_id: 102,
            status: 'PENDING', created_at: new Date('2026-02-01T00:00:00Z') },
          { id: 4, campaign_id: 1000, reviewer_id: 101, reviewee_id: 102,
            status: 'SUBMITTED', created_at: new Date('2026-02-02T00:00:00Z') },
        );
        await insertRows('employee_reviews', reviews);
      });

      const url = '/api/hr/me/reviews?limit_mode=1';
      const staff = await apiGet(url, 'staff').expect(200);
      expectPage(staff.body, oldest);
      expect(staff.body.items.every((row: { reviewer_id: number }) => row.reviewer_id === 102)).toBe(true);
      expect(staff.body.items.slice(-2)).toMatchObject([{ status: 'PENDING' }, { status: 'PENDING' }]);

      const admin = await apiGet(url, 'admin').expect(200);
      expect(admin.body).toMatchObject({
        total: 2, truncated: false, limit: LIST_LIMIT,
        items: [{ id: 4, reviewer_id: 101 }, { id: 3, reviewer_id: 101 }],
      });
    });
  });
});
