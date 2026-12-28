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
import { installTenantConnectionHook } from '../tenancy/tenant-connection.hook';
import { DEFAULT_TENANT_CONTEXT, TenantContext } from '../tenancy/tenant-context';
import { TENANT_REGISTRY, TenantRegistry } from '../tenancy/tenant-registry.interface';
import { TENANT_RESOLVER, TenantResolver } from '../tenancy/tenant-resolver.interface';

/**
 * Integration tests (real PostgreSQL SQL) for list caps / lite projections:
 * - #707 SystemService.getTemplates(true): regex ~ and strpos flags without content
 * - #705 HrService.findAllLeaves / findLimitedLeaves: year YYYY-01-01..YYYY-12-31 date boundaries
 * - #705 HrService.lockedLeaveIds: EXTRACT(YEAR/MONTH) + = ANY(:ids) against paid payslips
 * - #705 HrService.findPayslips: cross-year period range OR pairs + employee scope
 *
 * Note: #708 (findLimitedCandidates/findLimitedInterviews) and #711 (ProductsService.findAll({ lite }))
 * are not merged into origin/main yet and are omitted here until those PRs land.
 */

const TENANT_CAPS: TenantContext = {
  tenantId: 'tenant_list_caps',
  schema: 'tenant_list_caps',
};
const S = '"tenant_list_caps"';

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

describe('List Caps & Lite Queries SQL Integration (INTCAPS)', () => {
  jest.setTimeout(120_000);

  let adminDs: DataSource;
  let app: INestApplication;
  let jwtService: JwtService;
  let dbAvailable = false;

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
    const isCiOrHost = Boolean(process.env.CI || process.env.DB_HOST);

    try {
      process.env.DB_AUTO_MIGRATE = 'false';
      process.env.SEED_ON_BOOT = 'false';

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
    } catch (err) {
      if (isCiOrHost) {
        throw new Error(
          `PostgreSQL connection failed in CI/DB_HOST environment: ${(err as Error).message}`,
        );
      }
      console.warn('Skipping integration tests: local PostgreSQL not available.');
      return;
    }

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
       (1, 'admin_caps', '${passHash}', 'Nhân viên Test 01', 1, true, 'nv01@example.com'),
       (2, 'staff_caps', '${passHash}', 'Nhân viên Test 02', 2, true, 'nv02@example.com')
       ON CONFLICT DO NOTHING`,
    );

    await adminDs.query(
      `INSERT INTO ${S}."employees" ("id", "user_id", "full_name", "base_salary", "is_active") VALUES
       (101, 1, 'Nhân viên Test 01', 15000000, true),
       (102, 2, 'Nhân viên Test 02', 12000000, true)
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
      if (app) {
        await app.close();
      }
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

  describe('(a) Contract templates lite (#707)', () => {
    beforeAll(async () => {
      if (!dbAvailable) return;
      await adminDs.query(`DELETE FROM ${S}."contract_templates" WHERE "id" BETWEEN 7001 AND 7004`);
      await adminDs.query(
        `INSERT INTO ${S}."contract_templates" ("id", "name", "content", "is_active", "created_at", "updated_at") VALUES
         (7001, 'Mẫu Test 01 - Cả hai', '<p>Bảng: {{  items_table  }}</p><p>{{text_content_note}}</p>', true, '2026-12-01T10:00:00Z', '2026-12-01T10:00:00Z'),
         (7002, 'Mẫu Test 02 - Chỉ items_table', '<p>{{items_table}}</p>', true, '2026-12-02T10:00:00Z', '2026-12-02T10:00:00Z'),
         (7003, 'Mẫu Test 03 - Chỉ text_content', '<p>Chữ: {{text_content_intro}} (items_table không ngoặc)</p>', true, '2026-12-03T10:00:00Z', '2026-12-03T10:00:00Z'),
         (7004, 'Mẫu Test 04 - Trống cờ', '<p>Mẫu hợp đồng demo chuẩn</p>', true, '2026-12-04T10:00:00Z', '2026-12-04T10:00:00Z')`,
      );
    });

    afterAll(async () => {
      if (!dbAvailable) return;
      await adminDs.query(`DELETE FROM ${S}."contract_templates" WHERE "id" BETWEEN 7001 AND 7004`);
    });

    it('GET /system/templates?lite=1 trả id, name và 2 cờ boolean chuẩn Postgres không kèm content', async () => {
      if (!dbAvailable) return;

      const res = await apiGet('/api/system/templates?lite=1').expect(200);
      const seeded = (res.body as any[]).filter(row => row.id >= 7001 && row.id <= 7004);

      expect(seeded.map(r => r.id)).toEqual([7004, 7003, 7002, 7001]);
      for (const row of seeded) {
        expect(Object.keys(row).sort()).toEqual([
          'has_items_table',
          'has_text_content',
          'id',
          'name',
        ]);
        expect(row).not.toHaveProperty('content');
      }

      const byId = new Map(seeded.map(r => [r.id, r]));
      expect(byId.get(7001)).toEqual({
        id: 7001,
        name: 'Mẫu Test 01 - Cả hai',
        has_items_table: true,
        has_text_content: true,
      });
      expect(byId.get(7002)).toEqual({
        id: 7002,
        name: 'Mẫu Test 02 - Chỉ items_table',
        has_items_table: true,
        has_text_content: false,
      });
      expect(byId.get(7003)).toEqual({
        id: 7003,
        name: 'Mẫu Test 03 - Chỉ text_content',
        has_items_table: false,
        has_text_content: true,
      });
      expect(byId.get(7004)).toEqual({
        id: 7004,
        name: 'Mẫu Test 04 - Trống cờ',
        has_items_table: false,
        has_text_content: false,
      });
    });

    it('GET /system/templates/:id vẫn trả đủ content khi chọn từng mẫu', async () => {
      if (!dbAvailable) return;

      const res = await apiGet('/api/system/templates/7001').expect(200);
      expect(res.body).toEqual({
        id: 7001,
        content: '<p>Bảng: {{  items_table  }}</p><p>{{text_content_note}}</p>',
      });
    });
  });

  describe('(b) HR leaves year=2026 date boundaries (#705)', () => {
    beforeAll(async () => {
      if (!dbAvailable) return;
      await adminDs.query(`DELETE FROM ${S}."leave_requests" WHERE "id" BETWEEN 8001 AND 8004`);
      await adminDs.query(
        `INSERT INTO ${S}."leave_requests" ("id", "employee_id", "leave_type", "start_date", "end_date", "days", "reason", "status", "approved_by_id", "created_at") VALUES
         (8001, 101, 'ANNUAL', '2025-12-31', '2026-01-02', 3, 'Đơn biên cuối 2025', 'APPROVED', 1, '2025-12-30T08:00:00Z'),
         (8002, 101, 'ANNUAL', '2026-01-01', '2026-01-01', 1, 'Đơn biên đầu 2026', 'APPROVED', 1, '2026-01-01T08:00:00Z'),
         (8003, 101, 'ANNUAL', '2026-12-31', '2027-01-02', 3, 'Đơn biên cuối 2026', 'PENDING', NULL, '2026-12-31T08:00:00Z'),
         (8004, 101, 'ANNUAL', '2027-01-01', '2027-01-01', 1, 'Đơn biên đầu 2027', 'PENDING', NULL, '2027-01-01T08:00:00Z')`,
      );
    });

    afterAll(async () => {
      if (!dbAvailable) return;
      await adminDs.query(`DELETE FROM ${S}."leave_requests" WHERE "id" BETWEEN 8001 AND 8004`);
    });

    it('GET /hr/leaves?year=2026 gồm 2026-01-01 và 2026-12-31, loại 2025-12-31 và 2027-01-01', async () => {
      if (!dbAvailable) return;

      const res = await apiGet('/api/hr/leaves?year=2026').expect(200);
      const ids = (res.body as any[]).map(r => r.id).sort((a, b) => a - b);
      expect(ids).toEqual([8002, 8003]);

      const approved = (res.body as any[]).find(r => r.id === 8002);
      expect(approved.approved_by).toMatchObject({
        id: 1,
        full_name: 'Nhân viên Test 01',
        username: 'admin_caps',
      });
      expect(approved.approved_by).not.toHaveProperty('email');
    });

    it('GET /hr/leaves?year=2026&limit_mode=1 giữ đúng biên ngày và cấu trúc phân trang', async () => {
      if (!dbAvailable) return;

      const res = await apiGet('/api/hr/leaves?year=2026&limit_mode=1').expect(200);
      expect(res.body).toMatchObject({
        total: 2,
        limit: 500,
        truncated: false,
        locked_leave_ids: [],
      });
      const ids = (res.body.items as any[]).map(r => r.id);
      expect(ids).toEqual([8003, 8002]);
    });
  });

  describe('(c) HR lockedLeaveIds matching paid payslips (#705)', () => {
    beforeAll(async () => {
      if (!dbAvailable) return;
      await adminDs.query(`DELETE FROM ${S}."leave_requests" WHERE "id" BETWEEN 8101 AND 8105`);
      await adminDs.query(`DELETE FROM ${S}."payslips" WHERE "id" BETWEEN 9001 AND 9003`);

      await adminDs.query(
        `INSERT INTO ${S}."payslips" ("id", "employee_id", "month", "year", "net_salary", "is_paid") VALUES
         (9001, 101, 3, 2026, 15000000, true),
         (9002, 101, 4, 2026, 15000000, false),
         (9003, 102, 4, 2026, 12000000, true)`,
      );

      await adminDs.query(
        `INSERT INTO ${S}."leave_requests" ("id", "employee_id", "leave_type", "start_date", "end_date", "days", "reason", "status", "created_at") VALUES
         (8101, 101, 'ANNUAL', '2026-03-10', '2026-03-12', 3, 'PENDING trùng tháng đã trả', 'PENDING', '2026-03-09T08:00:00Z'),
         (8102, 101, 'ANNUAL', '2026-02-27', '2026-04-02', 5, 'PENDING vắt qua tháng 3 đã trả', 'PENDING', '2026-02-26T08:00:00Z'),
         (8103, 101, 'ANNUAL', '2026-04-05', '2026-04-06', 2, 'PENDING tháng 4 chưa trả', 'PENDING', '2026-04-04T08:00:00Z'),
         (8104, 101, 'ANNUAL', '2026-03-01', '2026-03-02', 2, 'APPROVED tháng 3 đã trả', 'APPROVED', '2026-02-28T08:00:00Z'),
         (8105, 102, 'ANNUAL', '2026-03-10', '2026-03-12', 3, 'PENDING NV khác tháng 3 chưa trả', 'PENDING', '2026-03-09T09:00:00Z')`,
      );
    });

    afterAll(async () => {
      if (!dbAvailable) return;
      await adminDs.query(`DELETE FROM ${S}."leave_requests" WHERE "id" BETWEEN 8101 AND 8105`);
      await adminDs.query(`DELETE FROM ${S}."payslips" WHERE "id" BETWEEN 9001 AND 9003`);
    });

    it('chỉ trả về id đơn PENDING trùng kỳ phiếu lương đã trả (is_paid=true) của đúng nhân viên', async () => {
      if (!dbAvailable) return;

      const res = await apiGet('/api/hr/leaves?year=2026&limit_mode=1', 'admin').expect(200);
      const locked = [...(res.body.locked_leave_ids as number[])].sort((a, b) => a - b);
      expect(locked).toEqual([8101, 8102]);
    });

    it('ẩn locked_leave_ids khi người gọi không có quyền HR_SENSITIVE:view', async () => {
      if (!dbAvailable) return;

      const res = await apiGet('/api/hr/leaves?year=2026&limit_mode=1', 'staff').expect(200);
      expect(res.body.locked_leave_ids).toEqual([]);
      const itemIds = (res.body.items as any[]).map(r => r.id);
      expect(itemIds).toEqual(expect.arrayContaining([8101, 8102]));
    });
  });

  describe('(e) HR payslips cross-year range (#705)', () => {
    beforeAll(async () => {
      if (!dbAvailable) return;
      await adminDs.query(`DELETE FROM ${S}."payslips" WHERE "id" BETWEEN 9101 AND 9107`);
      await adminDs.query(
        `INSERT INTO ${S}."payslips" ("id", "employee_id", "month", "year", "net_salary", "standard_work_days_source") VALUES
         (9101, 101, 10, 2025, 14000000, NULL),
         (9102, 101, 11, 2025, 14100000, 'DEFAULT'),
         (9103, 101, 12, 2025, 14200000, 'MANUAL'),
         (9104, 101, 1, 2026, 15100000, 'SCHEDULE'),
         (9105, 101, 2, 2026, 15200000, 'DEFAULT'),
         (9106, 101, 3, 2026, 15300000, NULL),
         (9107, 102, 12, 2025, 12200000, 'MANUAL')`,
      );
    });

    afterAll(async () => {
      if (!dbAvailable) return;
      await adminDs.query(`DELETE FROM ${S}."payslips" WHERE "id" BETWEEN 9101 AND 9107`);
    });

    it('lọc khoảng kỳ lương vắt năm 2025-11..2026-02 theo từng cặp (năm, tháng)', async () => {
      if (!dbAvailable) return;

      const allRes = await apiGet('/api/hr/payslips?from_period=2025-11&to_period=2026-02', 'admin').expect(200);
      const allIds = (allRes.body as any[]).map(r => r.id);
      expect(allIds).toHaveLength(5);
      expect(new Set(allIds)).toEqual(new Set([9102, 9103, 9104, 9105, 9107]));
      expect(allIds.slice(0, 2)).toEqual([9105, 9104]);
      expect(allIds[4]).toBe(9102);

      const empRes = await apiGet(
        '/api/hr/payslips?employee_id=101&from_period=2025-11&to_period=2026-02',
        'admin',
      ).expect(200);
      expect((empRes.body as any[]).map(r => r.id)).toEqual([9105, 9104, 9103, 9102]);
      expect((empRes.body as any[]).map(r => r.standard_work_days_defaulted)).toEqual([
        true,
        false,
        false,
        true,
      ]);
    });

    it('giữ phạm vi chỉ xem của chính mình khi thiếu HR_SENSITIVE:view và trả rỗng khi bộ lọc kỳ giao rỗng', async () => {
      if (!dbAvailable) return;

      const ownRes = await apiGet(
        '/api/hr/payslips?from_period=2025-11&to_period=2026-02',
        'staff',
      ).expect(200);
      expect((ownRes.body as any[]).map(r => r.id)).toEqual([9107]);

      const emptyRes = await apiGet(
        '/api/hr/payslips?month=10&year=2025&from_period=2025-11&to_period=2026-02',
        'admin',
      ).expect(200);
      expect(emptyRes.body).toEqual([]);
    });
  });
});
