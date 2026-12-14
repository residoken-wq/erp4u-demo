import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { Request } from 'express';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { JwtService } from '@nestjs/jwt';
import { AppModule } from '../../app.module';
import { buildDataSourceOptions } from '../../database/data-source';
import {
  DEFAULT_TENANT_CONTEXT,
  TenantContext,
} from '../../common/tenancy/tenant-context';
import { TENANT_REGISTRY, TenantRegistry } from '../../common/tenancy/tenant-registry.interface';
import { TENANT_RESOLVER, TenantResolver } from '../../common/tenancy/tenant-resolver.interface';
import { installTenantConnectionHook } from '../../common/tenancy/tenant-connection.hook';

const TENANT_A: TenantContext = { tenantId: 'tenant_fb_a', schema: 'tenant_fb_a' };
const TENANT_B: TenantContext = { tenantId: 'tenant_fb_b', schema: 'tenant_fb_b' };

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

describe('Help Article Feedback Daily Integration Tests (KH-T4)', () => {
  jest.setTimeout(120_000);

  let adminDs: DataSource;
  let app: INestApplication;
  let jwtService: JwtService;
  let dbAvailable = false;

  let tokenAdminA: string;
  let tokenUserA: string;
  let tokenAdminB: string;

  const headerTenantResolver: TenantResolver = {
    async resolve(req: Request): Promise<TenantContext> {
      const headerVal = req.headers['x-test-tenant'];
      const raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
      if (raw === 'tenant_fb_a') return TENANT_A;
      if (raw === 'tenant_fb_b') return TENANT_B;
      return DEFAULT_TENANT_CONTEXT;
    },
  };

  const testTenantRegistry: TenantRegistry = {
    async list(): Promise<TenantContext[]> {
      return [TENANT_A, TENANT_B];
    },
  };

  beforeAll(async () => {
    process.env.DB_AUTO_MIGRATE = 'false';
    process.env.SEED_ON_BOOT = 'false';

    try {
      adminDs = new DataSource(
        buildDataSourceOptions(process.env, {
          entities: [],
          migrations: [],
          synchronize: false,
          migrationsRun: false,
        }),
      );
      await adminDs.initialize();
      dbAvailable = true;
    } catch {
      console.warn('PostgreSQL database not available locally. Integration tests will be skipped (will run in CI).');
      return;
    }

    await adminDs.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp" SCHEMA public`);
    await adminDs.query(`DROP SCHEMA IF EXISTS "tenant_fb_a" CASCADE`);
    await adminDs.query(`DROP SCHEMA IF EXISTS "tenant_fb_b" CASCADE`);
    await adminDs.query(`CREATE SCHEMA "tenant_fb_a"`);
    await adminDs.query(`CREATE SCHEMA "tenant_fb_b"`);

    await runMigrationsForSchema(TENANT_A.schema);
    await runMigrationsForSchema(TENANT_B.schema);

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash('admin123', salt);

    // Group 1: Admin with SYSTEM:view
    // Group 2: Staff without SYSTEM:view
    for (const schema of ['tenant_fb_a', 'tenant_fb_b']) {
      await adminDs.query(
        `INSERT INTO "${schema}"."user_groups" ("id", "name", "description") VALUES (1, 'Admin', 'Admin group') ON CONFLICT DO NOTHING`,
      );
      await adminDs.query(
        `INSERT INTO "${schema}"."user_groups" ("id", "name", "description") VALUES (2, 'Staff', 'Staff group') ON CONFLICT DO NOTHING`,
      );
      await adminDs.query(
        `INSERT INTO "${schema}"."group_permissions" ("group_id", "module_code", "can_view", "can_create", "can_update", "can_delete") VALUES (1, 'SYSTEM', true, true, true, true) ON CONFLICT DO NOTHING`,
      );
      await adminDs.query(
        `INSERT INTO "${schema}"."group_permissions" ("group_id", "module_code", "can_view", "can_create", "can_update", "can_delete") VALUES (2, 'SALES', true, true, false, false) ON CONFLICT DO NOTHING`,
      );
      await adminDs.query(
        `INSERT INTO "${schema}"."users" ("id", "username", "password", "full_name", "group_id", "is_active") VALUES (1, 'admin', '${passwordHash}', 'Admin User', 1, true) ON CONFLICT DO NOTHING`,
      );
      await adminDs.query(
        `INSERT INTO "${schema}"."users" ("id", "username", "password", "full_name", "group_id", "is_active") VALUES (2, 'staff', '${passwordHash}', 'Staff User', 2, true) ON CONFLICT DO NOTHING`,
      );
    }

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

    jwtService = moduleRef.get(JwtService);

    tokenAdminA = jwtService.sign({ sub: 1, username: 'admin', tid: 'tenant_fb_a', groupId: 1 });
    tokenUserA = jwtService.sign({ sub: 2, username: 'staff', tid: 'tenant_fb_a', groupId: 2 });
    tokenAdminB = jwtService.sign({ sub: 1, username: 'admin', tid: 'tenant_fb_b', groupId: 1 });
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (adminDs && adminDs.isInitialized) {
      await adminDs.query(`DROP SCHEMA IF EXISTS "tenant_fb_a" CASCADE`);
      await adminDs.query(`DROP SCHEMA IF EXISTS "tenant_fb_b" CASCADE`);
      await adminDs.destroy();
    }
  });

  it('2 lần POST cùng bài/ngày/kind -> count=2', async () => {
    if (!dbAvailable) return;

    // POST lần 1
    const res1 = await request(app.getHttpServer())
      .post('/api/help/feedback')
      .set('X-Test-Tenant', 'tenant_fb_a')
      .set('Authorization', `Bearer ${tokenUserA}`)
      .send({ articleId: 'COR-001', kind: 'up' });

    expect([200, 201]).toContain(res1.status);
    expect(res1.body).toEqual({ success: true });

    // POST lần 2
    const res2 = await request(app.getHttpServer())
      .post('/api/help/feedback')
      .set('X-Test-Tenant', 'tenant_fb_a')
      .set('Authorization', `Bearer ${tokenAdminA}`)
      .send({ articleId: 'COR-001', kind: 'up' });

    expect([200, 201]).toContain(res2.status);
    expect(res2.body).toEqual({ success: true });

    // Kiểm tra trực tiếp bảng database tenant_fb_a
    const rows = await adminDs.query(
      `SELECT count FROM "tenant_fb_a"."help_article_feedback_daily" WHERE article_id = 'COR-001' AND kind = 'up'`,
    );
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].count)).toBe(2);
  });

  it('tenant A không thấy số của tenant B (cách ly tenant)', async () => {
    if (!dbAvailable) return;

    // Bảng tenant_fb_b chưa có phản hồi nào cho COR-001
    const rowsB = await adminDs.query(
      `SELECT count FROM "tenant_fb_b"."help_article_feedback_daily" WHERE article_id = 'COR-001'`,
    );
    expect(rowsB).toHaveLength(0);

    // Summary tại tenant B trả về rỗng, không chứa dữ liệu của tenant A
    const sumResB = await request(app.getHttpServer())
      .get('/api/help/feedback/summary')
      .set('X-Test-Tenant', 'tenant_fb_b')
      .set('Authorization', `Bearer ${tokenAdminB}`);

    expect(sumResB.status).toBe(200);
    expect(sumResB.body).toEqual([]);

    // Summary tại tenant A thấy số đếm của tenant A
    const sumResA = await request(app.getHttpServer())
      .get('/api/help/feedback/summary')
      .set('X-Test-Tenant', 'tenant_fb_a')
      .set('Authorization', `Bearer ${tokenAdminA}`);

    expect(sumResA.status).toBe(200);
    const cor001 = sumResA.body.find((item: any) => item.articleId === 'COR-001');
    expect(cor001).toBeDefined();
    expect(cor001.up).toBe(2);
    expect(cor001.down).toBe(0);
    expect(cor001.total).toBe(2);
  });

  it('user không SYSTEM:view gọi summary -> 403; user có SYSTEM:view -> 200', async () => {
    if (!dbAvailable) return;

    // Staff không có quyền SYSTEM:view -> 403
    const forbiddenRes = await request(app.getHttpServer())
      .get('/api/help/feedback/summary')
      .set('X-Test-Tenant', 'tenant_fb_a')
      .set('Authorization', `Bearer ${tokenUserA}`);

    expect(forbiddenRes.status).toBe(403);

    // Admin có quyền SYSTEM:view -> 200
    const allowedRes = await request(app.getHttpServer())
      .get('/api/help/feedback/summary')
      .set('X-Test-Tenant', 'tenant_fb_a')
      .set('Authorization', `Bearer ${tokenAdminA}`);

    expect(allowedRes.status).toBe(200);
  });

  it('migration revert sạch (bảng bị xoá không sót constraint)', async () => {
    if (!dbAvailable) return;

    const tenantDs = new DataSource(
      buildDataSourceOptions(process.env, {
        schema: 'tenant_fb_a',
        synchronize: false,
        migrationsRun: false,
        extra: {
          options: `-c search_path=tenant_fb_a,public`,
        },
      }),
    );
    await tenantDs.initialize();
    try {
      installTenantConnectionHook(tenantDs);

      // Revert lần lượt từ migration mới nhất cho tới khi bảng help bị xoá
      // (các PR sau có thể thêm migration mới hơn HelpArticleFeedbackDaily)
      await TenantContext.run({ tenantId: 'tenant_fb_a', schema: 'tenant_fb_a' }, async () => {
        for (let i = 0; i < 500; i++) {
          const exists = await adminDs.query(
            `SELECT to_regclass('"tenant_fb_a"."help_article_feedback_daily"') AS tbl`,
          );
          if (!exists[0].tbl) break;
          await tenantDs.undoLastMigration();
        }
      });

      // Kiểm tra bảng help_article_feedback_daily không còn tồn tại
      const checkResult = await adminDs.query(
        `SELECT to_regclass('"tenant_fb_a"."help_article_feedback_daily"') AS tbl`,
      );
      expect(checkResult[0].tbl).toBeNull();

      // Re-run migration
      await TenantContext.run({ tenantId: 'tenant_fb_a', schema: 'tenant_fb_a' }, async () => {
        await tenantDs.runMigrations();
      });

      const reCheck = await adminDs.query(
        `SELECT to_regclass('"tenant_fb_a"."help_article_feedback_daily"') AS tbl`,
      );
      expect(reCheck[0].tbl).not.toBeNull();
    } finally {
      await tenantDs.destroy();
    }
  });
});
