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
import { PermissionCacheService } from '../../auth/permission-cache.service';

const TENANT_H1: TenantContext = {
  tenantId: 'tenant_users_h1',
  schema: 'tenant_users_h1',
};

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

describe('TASK H1 - UsersController Access Control & Privilege Escalation Hardening (Integration)', () => {
  jest.setTimeout(120_000);

  let adminDs: DataSource;
  let app: INestApplication;
  let jwtService: JwtService;
  let permCacheService: PermissionCacheService;
  let dbAvailable = false;

  const headerTenantResolver: TenantResolver = {
    async resolve(req: Request): Promise<TenantContext> {
      const headerVal = req.headers['x-test-tenant'];
      const raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
      if (raw === 'tenant_users_h1') return TENANT_H1;
      return DEFAULT_TENANT_CONTEXT;
    },
  };

  const testTenantRegistry: TenantRegistry = {
    async list(): Promise<TenantContext[]> {
      return [TENANT_H1];
    },
  };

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
    await adminDs.query(`DROP SCHEMA IF EXISTS "tenant_users_h1" CASCADE`);
    await adminDs.query(`CREATE SCHEMA "tenant_users_h1"`);

    await runMigrationsForSchema(TENANT_H1.schema);

    const salt = await bcrypt.genSalt(10);
    const passAdmin = await bcrypt.hash('admin123', salt);
    const passStaffOld = await bcrypt.hash('oldPassword123!', salt);
    const passStaffUpdate = await bcrypt.hash('staffUpdate123!', salt);
    const passRegular = await bcrypt.hash('regularPass123!', salt);
    const passPeer = await bcrypt.hash('peerPass123!', salt);

    // Seed groups:
    // Group 1: Admin
    // Group 2: Staff No Perm
    // Group 3: Staff with USERS:update
    // Group 4: Peer Manager (has USERS:update)
    // Group 5: Staff With Users View
    await adminDs.query(
      `INSERT INTO "tenant_users_h1"."user_groups" ("id", "name", "description") VALUES
       (1, 'Admin', 'Admin group'),
       (2, 'Staff No Perm', 'Staff without user permissions'),
       (3, 'Staff With Users Update', 'Has USERS:update permission'),
       (4, 'Peer Manager Group', 'Has USERS:update permission'),
       (5, 'Staff With Users View', 'Has USERS:view permission'),
       (6, 'Staff With Users Create', 'Has USERS:create and SALES:view')
       ON CONFLICT DO NOTHING`,
    );

    await adminDs.query(
      `INSERT INTO "tenant_users_h1"."group_permissions" ("group_id", "module_code", "can_view", "can_create", "can_update", "can_delete") VALUES
       (1, 'USERS', true, true, true, true),
       (1, 'SYSTEM', true, true, true, true),
       (1, 'SALES', true, true, true, true),
       (3, 'USERS', false, false, true, false),
       (4, 'USERS', false, false, true, false),
       (5, 'USERS', true, false, false, false),
       (6, 'USERS', true, true, false, false),
       (6, 'SALES', true, false, false, false)
       ON CONFLICT DO NOTHING`,
    );

    await adminDs.query(
      `INSERT INTO "tenant_users_h1"."users" ("id", "username", "password", "full_name", "group_id", "is_active", "email", "ip_address", "last_activity_at") VALUES
       (1, 'admin', '${passAdmin}', 'Admin User', 1, true, 'admin@example.com', '127.0.0.1', NOW()),
       (2, 'staff_no_perm', '${passStaffOld}', 'Staff No Perm', 2, true, 'staff_no_perm@example.com', '127.0.0.2', NOW()),
       (3, 'staff_users_update', '${passStaffUpdate}', 'Staff Users Update', 3, true, 'staff_users_update@example.com', '127.0.0.3', NOW()),
       (4, 'staff_regular', '${passRegular}', 'Staff Regular Target', 2, true, 'staff_regular@example.com', '127.0.0.4', NOW()),
       (5, 'peer_manager', '${passPeer}', 'Peer Manager Target', 4, true, 'peer_manager@example.com', '127.0.0.5', NOW()),
       (6, 'staff_users_view', '${passRegular}', 'Staff Users View Target', 5, true, 'staff_users_view@example.com', '127.0.0.6', NOW()),
       (7, 'staff_users_create', '${passStaffUpdate}', 'Staff Users Create Target', 6, true, 'staff_users_create@example.com', '127.0.0.7', NOW())
       ON CONFLICT DO NOTHING`,
    );

    await adminDs.query(
      `SELECT setval(pg_get_serial_sequence('"tenant_users_h1"."users"', 'id'), 100, true)`,
    );

    // Default mode is SHADOW
    await adminDs.query(
      `INSERT INTO "tenant_users_h1"."system_configs" ("key", "value", "description") VALUES
       ('RBAC_MODE', 'SHADOW', 'RBAC')
       ON CONFLICT ("key") DO UPDATE SET "value" = 'SHADOW'`,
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

    jwtService = moduleRef.get(JwtService);
    permCacheService = moduleRef.get(PermissionCacheService);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (adminDs && adminDs.isInitialized) {
      await adminDs.query(`DROP SCHEMA IF EXISTS "tenant_users_h1" CASCADE`);
      await adminDs.destroy();
    }
  });

  it('Staff không quyền: đổi mật khẩu admin (403), đổi mật khẩu user khác (403), tự đổi group_id (403), sửa permissions nhóm (403), xem users trả về thông tin đã lọc (200, không email/ip/last_login), tạo user (403)', async () => {
    if (!dbAvailable) return;

    permCacheService.clearAll();

    const tokenStaffNoPerm = jwtService.sign({
      sub: 2,
      username: 'staff_no_perm',
      group_id: 2,
      tid: 'tenant_users_h1',
    });

    // 1. Đổi mật khẩu admin -> 403
    const resChangeAdmin = await request(app.getHttpServer())
      .post('/api/users/1/change-password')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenStaffNoPerm}`)
      .send({ password: 'hackedPassword123!' });
    expect(resChangeAdmin.status).toBe(403);

    // 2. Đổi mật khẩu user khác -> 403
    const resChangeOther = await request(app.getHttpServer())
      .post('/api/users/4/change-password')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenStaffNoPerm}`)
      .send({ password: 'hackedPassword123!' });
    expect(resChangeOther.status).toBe(403);

    // 3. PUT /users/:id tự đổi group_id -> 403
    const resSelfElevate = await request(app.getHttpServer())
      .put('/api/users/2')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenStaffNoPerm}`)
      .send({ group_id: 1 });
    expect(resSelfElevate.status).toBe(403);

    // 4. POST /users/groups/:id/permissions -> 403
    const resGroupPerms = await request(app.getHttpServer())
      .post('/api/users/groups/2/permissions')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenStaffNoPerm}`)
      .send({ permissions: [{ module_code: 'USERS', can_view: true }] });
    expect(resGroupPerms.status).toBe(403);

    // 5. GET /users -> 200 (sanitized: không email, ip_address, last_login, phone)
    const resGetUsers = await request(app.getHttpServer())
      .get('/api/users')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenStaffNoPerm}`);
    expect(resGetUsers.status).toBe(200);
    expect(Array.isArray(resGetUsers.body)).toBe(true);
    expect(resGetUsers.body.length).toBeGreaterThan(0);
    for (const u of resGetUsers.body) {
      expect(u).toHaveProperty('id');
      expect(u).toHaveProperty('username');
      expect(u).toHaveProperty('full_name');
      expect(u).toHaveProperty('is_active');
      expect(u).toHaveProperty('group');
      expect(u).not.toHaveProperty('email');
      expect(u).not.toHaveProperty('ip_address');
      expect(u).not.toHaveProperty('last_login');
      expect(u).not.toHaveProperty('last_activity_at');
      expect(u).not.toHaveProperty('phone');
    }

    // 5b. GET /users/online -> 200 (sanitized: chỉ id, username, full_name)
    const resGetOnline = await request(app.getHttpServer())
      .get('/api/users/online')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenStaffNoPerm}`);
    expect(resGetOnline.status).toBe(200);
    expect(Array.isArray(resGetOnline.body)).toBe(true);
    expect(resGetOnline.body.length).toBeGreaterThan(0);
    for (const u of resGetOnline.body) {
      expect(u).toHaveProperty('id');
      expect(u).toHaveProperty('username');
      expect(u).toHaveProperty('full_name');
      expect(u).not.toHaveProperty('email');
      expect(u).not.toHaveProperty('ip_address');
      expect(u).not.toHaveProperty('last_login');
      expect(u).not.toHaveProperty('last_activity_at');
      expect(u).not.toHaveProperty('group');
    }

    // 6. POST /users -> 403
    const resCreateUser = await request(app.getHttpServer())
      .post('/api/users')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenStaffNoPerm}`)
      .send({ username: 'evil_staff', password: 'password123!', full_name: 'Evil Staff' });
    expect(resCreateUser.status).toBe(403);
  });

  it('Staff tự đổi mật khẩu: thiếu/sai current_password (400); đúng (200) và đăng nhập được bằng mật khẩu mới', async () => {
    if (!dbAvailable) return;

    permCacheService.clearAll();

    const tokenStaffNoPerm = jwtService.sign({
      sub: 2,
      username: 'staff_no_perm',
      group_id: 2,
      tid: 'tenant_users_h1',
    });

    // 1. Thiếu current_password -> 400
    const resMissingCurrent = await request(app.getHttpServer())
      .post('/api/users/2/change-password')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenStaffNoPerm}`)
      .send({ password: 'brandNewPassword123!' });
    expect(resMissingCurrent.status).toBe(400);

    // 2. Sai current_password -> 400
    const resWrongCurrent = await request(app.getHttpServer())
      .post('/api/users/2/change-password')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenStaffNoPerm}`)
      .send({ current_password: 'wrongOldPassword', password: 'brandNewPassword123!' });
    expect(resWrongCurrent.status).toBe(400);

    // 3. Mật khẩu mới < 8 ký tự -> 400
    const resShortPass = await request(app.getHttpServer())
      .post('/api/users/2/change-password')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenStaffNoPerm}`)
      .send({ current_password: 'oldPassword123!', password: 'short' });
    expect(resShortPass.status).toBe(400);

    // 4. Đúng current_password -> 200
    const resSuccess = await request(app.getHttpServer())
      .post('/api/users/2/change-password')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenStaffNoPerm}`)
      .send({ current_password: 'oldPassword123!', password: 'brandNewPassword123!' });
    expect(resSuccess.status).toBe(200);

    // 5. Đăng nhập được bằng mật khẩu mới
    const resLogin = await request(app.getHttpServer())
      .post('/api/auth/login')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .send({ username: 'staff_no_perm', password: 'brandNewPassword123!' });
    expect([200, 201]).toContain(resLogin.status);
    expect(resLogin.body).toHaveProperty('access_token');
  });

  it('User có USERS:update (không phải admin): đổi mật khẩu staff thường (200); đổi mật khẩu admin (403); đổi mật khẩu user cùng nhóm USERS:update (403)', async () => {
    if (!dbAvailable) return;

    permCacheService.clearAll();

    const tokenStaffUpdate = jwtService.sign({
      sub: 3,
      username: 'staff_users_update',
      group_id: 3,
      tid: 'tenant_users_h1',
    });

    // 1. Đổi mật khẩu staff thường (user 4) -> 200
    const resChangeRegular = await request(app.getHttpServer())
      .post('/api/users/4/change-password')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenStaffUpdate}`)
      .send({ password: 'regularNewPassword123!' });
    expect(resChangeRegular.status).toBe(200);

    // 2. Đổi mật khẩu admin (user 1) -> 403
    const resChangeAdmin = await request(app.getHttpServer())
      .post('/api/users/1/change-password')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenStaffUpdate}`)
      .send({ password: 'adminHackedPassword123!' });
    expect(resChangeAdmin.status).toBe(403);

    // 3. Đổi mật khẩu user thuộc nhóm có USERS:update (peer_manager, user 5) -> 403 (chặn leo quyền ngang)
    const resChangePeer = await request(app.getHttpServer())
      .post('/api/users/5/change-password')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenStaffUpdate}`)
      .send({ password: 'peerHackedPassword123!' });
    expect(resChangePeer.status).toBe(403);
  });

  it('User có USERS:view: GET /users và GET /users/online (200) có đủ field (email, ip_address, group)', async () => {
    if (!dbAvailable) return;

    permCacheService.clearAll();

    const tokenStaffView = jwtService.sign({
      sub: 6,
      username: 'staff_users_view',
      group_id: 5,
      tid: 'tenant_users_h1',
    });

    // 1. GET /users -> 200 (có đủ field: email, ip_address)
    const resGetUsers = await request(app.getHttpServer())
      .get('/api/users')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenStaffView}`);
    expect(resGetUsers.status).toBe(200);
    expect(Array.isArray(resGetUsers.body)).toBe(true);
    expect(resGetUsers.body.length).toBeGreaterThan(0);
    const foundStaffView = resGetUsers.body.find((u: any) => u.username === 'staff_users_view');
    expect(foundStaffView).toBeDefined();
    expect(foundStaffView).toHaveProperty('email');
    expect(foundStaffView.email).toBe('staff_users_view@example.com');
    expect(foundStaffView).toHaveProperty('ip_address');

    // 2. GET /users/online -> 200 (có đủ field)
    const resGetOnline = await request(app.getHttpServer())
      .get('/api/users/online')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenStaffView}`);
    expect(resGetOnline.status).toBe(200);
    expect(Array.isArray(resGetOnline.body)).toBe(true);
    expect(resGetOnline.body.length).toBeGreaterThan(0);
    const foundOnline = resGetOnline.body.find((u: any) => u.username === 'staff_users_view');
    expect(foundOnline).toBeDefined();
    expect(foundOnline).toHaveProperty('group');
  });

  it('Admin: mọi thao tác trên đều thành công (200 / 201)', async () => {
    if (!dbAvailable) return;

    permCacheService.clearAll();

    let tokenAdmin = jwtService.sign({
      sub: 1,
      username: 'admin',
      group_id: 1,
      tid: 'tenant_users_h1',
    });

    // 1. Admin đổi mật khẩu user khác -> 200
    const resChangePass = await request(app.getHttpServer())
      .post('/api/users/4/change-password')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ password: 'adminResetRegularPass123!' });
    expect(resChangePass.status).toBe(200);

    // 2. Admin tự đổi mật khẩu với current_password -> 200
    const resAdminSelfChange = await request(app.getHttpServer())
      .post('/api/users/1/change-password')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ current_password: 'admin123', password: 'newAdminPassword123!' });
    expect(resAdminSelfChange.status).toBe(200);
    // Tự đổi mật khẩu tăng session_version → token cũ bị thu hồi, dùng token mới API trả về
    expect(resAdminSelfChange.body.access_token).toBeDefined();
    tokenAdmin = resAdminSelfChange.body.access_token;

    // 3. Admin PUT /users/:id đổi group_id -> 200
    const resPutUser = await request(app.getHttpServer())
      .put('/api/users/4')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ full_name: 'Regular Staff Updated By Admin', group_id: 2 });
    expect(resPutUser.status).toBe(200);

    // 4. Admin POST /users/groups/:id/permissions -> 200
    const resGroupPerms = await request(app.getHttpServer())
      .post('/api/users/groups/2/permissions')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ permissions: [{ module_code: 'USERS', can_view: true }] });
    expect([200, 201]).toContain(resGroupPerms.status);

    // 5. Admin GET /users -> 200 (có đủ field)
    const resGetUsers = await request(app.getHttpServer())
      .get('/api/users')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenAdmin}`);
    expect(resGetUsers.status).toBe(200);
    expect(Array.isArray(resGetUsers.body)).toBe(true);
    const foundAdmin = resGetUsers.body.find((u: any) => u.username === 'admin');
    expect(foundAdmin).toBeDefined();
    expect(foundAdmin).toHaveProperty('email');
    expect(foundAdmin.email).toBe('admin@example.com');
    expect(foundAdmin).toHaveProperty('ip_address');

    // 6. Admin POST /users -> 201
    const resCreateUser = await request(app.getHttpServer())
      .post('/api/users')
      .set('X-Test-Tenant', 'tenant_users_h1')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({
        username: 'new_user_by_admin',
        password: 'newPassword123!',
        full_name: 'Created by Admin',
        group_id: 2,
      });
    expect([200, 201]).toContain(resCreateUser.status);
  });

  describe('Group Permission Self-Escalation Hardening (P12b2 H1 Fix)', () => {
    it('user with USERS:update CANNOT update permissions of their own group (403)', async () => {
      if (!dbAvailable) return;

      const tokenCreator = jwtService.sign({
        sub: 3,
        username: 'staff_users_update',
        group_id: 3,
        tid: 'tenant_users_h1',
      });

      const res = await request(app.getHttpServer())
        .post('/api/users/groups/3/permissions')
        .set('X-Test-Tenant', 'tenant_users_h1')
        .set('Authorization', `Bearer ${tokenCreator}`)
        .send({ permissions: [{ module_code: 'USERS', can_view: true, can_create: true, can_delete: true }] });

      expect(res.status).toBe(403);
      expect(res.body.message).toContain('Không thể tự chỉnh sửa quyền nhóm của chính mình');
    });

    it('user with USERS:update CANNOT grant permissions they do not have to another group (403)', async () => {
      if (!dbAvailable) return;

      const tokenCreator = jwtService.sign({
        sub: 3,
        username: 'staff_users_update',
        group_id: 3,
        tid: 'tenant_users_h1',
      });

      // Group 3 has USERS:update and no HR permissions.
      const res = await request(app.getHttpServer())
        .post('/api/users/groups/2/permissions')
        .set('X-Test-Tenant', 'tenant_users_h1')
        .set('Authorization', `Bearer ${tokenCreator}`)
        .send({ permissions: [{ module_code: 'HR', can_view: true }] });

      expect(res.status).toBe(403);
      expect(res.body.message).toContain('HR');
    });

    it('user with USERS:update CAN grant permissions they DO have to another group (200)', async () => {
      if (!dbAvailable) return;

      const tokenCreator = jwtService.sign({
        sub: 3,
        username: 'staff_users_update',
        group_id: 3,
        tid: 'tenant_users_h1',
      });

      // Group 6 has SALES:view
      const res = await request(app.getHttpServer())
        .post('/api/users/groups/2/permissions')
        .set('X-Test-Tenant', 'tenant_users_h1')
        .set('Authorization', `Bearer ${tokenCreator}`)
        .send({ permissions: [{ module_code: 'USERS', can_update: true }] });

      expect([200, 201]).toContain(res.status);
    });

    it('atomic group permission save: mid-way insert failure rolls back delete and group update without losing old permissions', async () => {
      if (!dbAvailable) return;

      const adminRows = await adminDs.query(
        `SELECT session_version FROM "tenant_users_h1"."users" WHERE id = 1`,
      );
      const tokenAdmin = jwtService.sign({
        sub: 1,
        username: 'admin',
        group_id: 1,
        tid: 'tenant_users_h1',
        sv: Number(adminRows[0]?.session_version ?? 0),
      });

      // Establish known baseline permissions on Group 2 ('Staff No Perm')
      const setupRes = await request(app.getHttpServer())
        .post('/api/users/groups/2/permissions')
        .set('X-Test-Tenant', 'tenant_users_h1')
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send({ permissions: [{ module_code: 'SALES', can_view: true, can_create: false }] });
      expect([200, 201]).toContain(setupRes.status);

      // Warm up permission cache for Group 2 before failing request
      await TenantContext.run(TENANT_H1, async () => {
        await permCacheService.getGroupPermissions(2);
      });

      // Second item misses required module_code -> NOT NULL constraint error after delete + group update
      const failRes = await request(app.getHttpServer())
        .post('/api/users/groups/2/permissions')
        .set('X-Test-Tenant', 'tenant_users_h1')
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send({
          name: 'Should Rollback Name',
          description: 'Should Rollback Desc',
          permissions: [
            { module_code: 'SALES', can_view: true, can_create: true },
            { module_code: null },
          ],
        });
      expect(failRes.status).toBeGreaterThanOrEqual(400);

      // Verify group name and previous permissions are preserved (rolled back)
      const groupRows = await adminDs.query(
        `SELECT name FROM "tenant_users_h1"."user_groups" WHERE id = 2`,
      );
      expect(groupRows[0]?.name).toBe('Staff No Perm');

      const permRows = await adminDs.query(
        `SELECT module_code, can_view, can_create FROM "tenant_users_h1"."group_permissions" WHERE group_id = 2`,
      );
      expect(permRows).toHaveLength(1);
      expect(permRows[0]).toMatchObject({
        module_code: 'SALES',
        can_view: true,
        can_create: false,
      });

      // Verify cached permissions were not wiped on rollback
      const cachedHasSalesView = await TenantContext.run(TENANT_H1, async () =>
        permCacheService.hasAny(2, [{ module: 'SALES', action: 'view' }]),
      );
      expect(cachedHasSalesView).toBe(true);
    });
  });
});
