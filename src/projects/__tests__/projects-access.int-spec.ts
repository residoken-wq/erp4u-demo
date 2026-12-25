import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { Request } from 'express';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { JwtService } from '@nestjs/jwt';
import { AppModule } from '../../app.module';
import { buildDataSourceOptions } from '../../database/data-source';
import { DEFAULT_TENANT_CONTEXT, TenantContext } from '../../common/tenancy/tenant-context';
import { TENANT_REGISTRY, TenantRegistry } from '../../common/tenancy/tenant-registry.interface';
import { TENANT_RESOLVER, TenantResolver } from '../../common/tenancy/tenant-resolver.interface';
import { installTenantConnectionHook } from '../../common/tenancy/tenant-connection.hook';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { RbacModeService } from '../../auth/rbac-mode.service';

/**
 * Chặn hồi quy: quyền Dự án/Công việc và ẩn giá vốn/giá mua.
 * Dữ liệu giả hoàn toàn. Mã trả về bám theo controller/service hiện tại:
 *  - Cập nhật dự án/công việc dùng PUT (không có PATCH).
 *  - Người ngoài phạm vi dự án: 404 (service che sự tồn tại); thiếu PROJECTS:update: 403.
 *  - POST /tasks gắn dự án ngoài phạm vi: 403 (service đổi 404 -> 403).
 */

const TENANT_A: TenantContext = { tenantId: 'tenant_a', schema: 'tenant_a' };
const S = '"tenant_a"';

async function runMigrationsForSchema(schema: string): Promise<void> {
  const ds = new DataSource(
    buildDataSourceOptions(process.env, {
      schema,
      synchronize: false,
      migrationsRun: false,
      extra: { options: `-c search_path=${schema},public` },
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

const COST_KEYS = ['budget', 'estimated_cost', 'actual_cost', 'cost_note'];
const PURCHASE_KEYS = ['unit_price', 'subtotal', 'total_amount'];

/** Duyệt toàn bộ JSON, trả về các khoá cấm còn xuất hiện (kèm đường dẫn). */
function findKeys(data: any, forbidden: string[], path = '$'): string[] {
  if (data === null || typeof data !== 'object') return [];
  if (Array.isArray(data)) return data.flatMap((v, i) => findKeys(v, forbidden, `${path}[${i}]`));
  return Object.entries(data).flatMap(([k, v]) => [
    ...(forbidden.includes(k) ? [`${path}.${k}`] : []),
    ...findKeys(v, forbidden, `${path}.${k}`),
  ]);
}

describe('Projects/Tasks access & cost redaction (INTSPEC-PRJ)', () => {
  jest.setTimeout(120_000);

  let adminDs: DataSource;
  let app: INestApplication;
  let jwt: JwtService;
  let dbAvailable = false;

  const resolver: TenantResolver = {
    async resolve(_req: Request): Promise<TenantContext> {
      return TENANT_A;
    },
  };
  const registry: TenantRegistry = {
    async list(): Promise<TenantContext[]> {
      return [TENANT_A];
    },
  };

  // user id -> group id
  const USERS: Record<string, [number, number]> = {
    admin: [1, 1],
    outsider: [31, 21], // PROJECTS view/create/delete, không liên quan dự án 3101
    assignee: [32, 21], // được giao task 4101, không phải người tạo
    manager: [33, 22], // quản lý dự án 3101, có view_cost_price
    invNoCost: [34, 23], // INVENTORY:view, không có giá vốn/giá mua
    invCost: [35, 24], // INVENTORY:view + view_cost_price
    nobody: [36, 25], // không có module nào (chỉ đăng nhập)
  };

  const token = (who: keyof typeof USERS) =>
    jwt.sign({ sub: USERS[who][0], username: `u_${who}`, group_id: USERS[who][1], tid: 'tenant_a' });
  const call = (method: 'get' | 'post' | 'put' | 'delete', url: string, who: keyof typeof USERS) =>
    (request(app.getHttpServer()) as any)[method](url).set('Authorization', `Bearer ${token(who)}`);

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
        throw new Error(`PostgreSQL connection failed in CI/DB_HOST environment: ${(err as Error).message}`);
      }
      console.warn('Skipping integration tests: local PostgreSQL not available.');
      return;
    }

    await adminDs.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp" SCHEMA public`);
    await adminDs.query(`DROP SCHEMA IF EXISTS "tenant_a" CASCADE`);
    await adminDs.query(`CREATE SCHEMA "tenant_a"`);
    await runMigrationsForSchema(TENANT_A.schema);

    const hash = await bcrypt.hash('secret123', await bcrypt.genSalt(10));

    await adminDs.query(
      `INSERT INTO ${S}."user_groups" ("id", "name", "description") VALUES
       (1, 'Admin', 'Admin group'),
       (21, 'Du an Han che', 'PROJECTS view/create/delete'),
       (22, 'Du an Xem gia von', 'PROJECTS view + gia von'),
       (23, 'Kho Khong Gia', 'INVENTORY view, khong gia'),
       (24, 'Kho Co Gia', 'INVENTORY view + gia'),
       (25, 'Chi Dang Nhap', 'Khong module')
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO ${S}."group_permissions" ("group_id", "module_code", "can_view", "can_create", "can_update", "can_delete", "view_cost_price") VALUES
       (1, 'PROJECTS', true, true, true, true, true),
       (21, 'PROJECTS', true, true, false, true, false),
       (22, 'PROJECTS', true, false, false, false, true),
       (23, 'INVENTORY', true, false, false, false, false),
       (24, 'INVENTORY', true, false, false, false, true)
       ON CONFLICT DO NOTHING`,
    );
    const userRows = Object.entries(USERS).map(
      ([name, [id, gid]]) => `(${id}, 'u_${name}', '${hash}', 'Nguoi dung Demo ${id}', ${gid}, true)`,
    );
    await adminDs.query(
      `INSERT INTO ${S}."users" ("id", "username", "password", "full_name", "group_id", "is_active") VALUES
       ${userRows.join(',')} ON CONFLICT DO NOTHING`,
    );

    // Dự án: 3101 (manager 33, task giao cho 32), 3102 có công việc, 3103 có phiếu chi, 3104 có PO
    await adminDs.query(
      `INSERT INTO ${S}."projects" ("id", "title", "created_by_id", "manager_id", "status", "budget") VALUES
       (3101, 'Du an Demo 3101', 1, 33, 'PLANNING', 9000000),
       (3102, 'Du an Demo 3102', 1, NULL, 'PLANNING', 0),
       (3103, 'Du an Demo 3103', 1, NULL, 'PLANNING', 0),
       (3104, 'Du an Demo 3104', 1, NULL, 'PLANNING', 0)
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO ${S}."tasks" ("id", "title", "creator_id", "assignee_id", "project_id", "status", "priority", "estimated_cost", "actual_cost", "estimated_hours", "cost_note") VALUES
       (4101, 'Cong viec Demo 4101', 1, 32, 3101, 'TODO', 'MEDIUM', 1000000, 500000, 8, 'Ghi chu gia von demo'),
       (4102, 'Cong viec Demo 4102', 1, 1, 3102, 'TODO', 'MEDIUM', 0, 0, 0, NULL),
       (4103, 'Cong viec Demo 4103 co phieu chi', 1, 1, NULL, 'TODO', 'MEDIUM', 0, 0, 0, NULL),
       (4104, 'Cong viec Demo 4104 co PO', 1, 1, NULL, 'TODO', 'MEDIUM', 0, 0, 0, NULL)
       ON CONFLICT DO NOTHING`,
    );
    // Chứng từ gắn task/project: phiếu chi + PO
    await adminDs.query(
      `INSERT INTO ${S}."transactions" ("id", "date", "type", "amount", "description", "task_id", "project_id") VALUES
       (6001, CURRENT_DATE, 'EXPENSE', 100000, 'Phieu chi demo task', 4103, NULL),
       (6002, CURRENT_DATE, 'EXPENSE', 100000, 'Phieu chi demo project', NULL, 3103)
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO ${S}."purchase_orders" ("id", "po_code", "project_id", "task_id", "total_amount") VALUES
       (5001, 'PO-DEMO-5001', NULL, 4104, 2000000),
       (5002, 'PO-DEMO-5002', 3104, NULL, 3000000),
       (5003, 'PO-DEMO-5003', NULL, NULL, 4000000)
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO ${S}."purchase_order_items" ("id", "po_id", "description", "quantity", "unit_price", "subtotal") VALUES
       (5501, 5003, 'Dong PO demo', 10, 400000, 4000000)
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO ${S}."goods_receipts" ("id", "code", "po_id", "status", "shipping_fee", "payable_amount") VALUES
       (5601, 'PNK-DEMO-0001', 5003, 'DRAFT', 50000, 4050000)
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO ${S}."goods_receipt_items" ("id", "receipt_id", "po_item_id", "quantity", "return_snapshot", "receipt_cost_snapshot") VALUES
       (5701, 5601, 5501, 10,
        '{"unit_price":400000,"vat_rate":0,"product_id":null}'::jsonb,
        '{"unit_price":400000,"shipping_fee":50000}'::jsonb)
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO ${S}."system_configs" ("key", "value", "description") VALUES ('RBAC_MODE', 'ENFORCE', 'RBAC')
       ON CONFLICT ("key") DO UPDATE SET "value" = 'ENFORCE'`,
    );

    const moduleRef: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TENANT_RESOLVER)
      .useValue(resolver)
      .overrideProvider(TENANT_REGISTRY)
      .useValue(registry)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    jwt = moduleRef.get(JwtService);
    moduleRef.get(PermissionCacheService).clearAll();
    moduleRef.get(RbacModeService).clearAllCache();
  });

  afterAll(async () => {
    if (app) await app.close();
    if (adminDs?.isInitialized) {
      await adminDs.query(`DROP SCHEMA IF EXISTS "tenant_a" CASCADE`);
      await adminDs.destroy();
    }
  });

  describe('1. Người ngoài phạm vi dự án', () => {
    it('GET /projects/:id -> 404', async () => {
      if (!dbAvailable) return;
      const res = await call('get', '/api/projects/3101', 'outsider');
      expect(res.status).toBe(404);
    });

    it('GET /projects/:id/cost-summary -> 404', async () => {
      if (!dbAvailable) return;
      const res = await call('get', '/api/projects/3101/cost-summary', 'outsider');
      expect(res.status).toBe(404);
    });

    it('GET /projects (danh sách) không chứa dự án ngoài phạm vi', async () => {
      if (!dbAvailable) return;
      const res = await call('get', '/api/projects', 'outsider');
      expect(res.status).toBe(200);
      expect(res.body.map((p: any) => p.id)).not.toContain(3101);
    });

    it('PUT /projects/:id (không có PROJECTS:update) -> 403 và dữ liệu không đổi', async () => {
      if (!dbAvailable) return;
      const res = await call('put', '/api/projects/3101', 'outsider').send({ title: 'Doi ten trai phep' });
      expect(res.status).toBe(403);
      const rows = await adminDs.query(`SELECT "title" FROM ${S}."projects" WHERE "id" = 3101`);
      expect(rows[0].title).toBe('Du an Demo 3101');
    });

    it('POST /tasks gắn project_id dự án ngoài phạm vi -> 403 và không tạo task', async () => {
      if (!dbAvailable) return;
      const res = await call('post', '/api/tasks', 'outsider').send({ title: 'Task trai phep', project_id: 3101 });
      expect(res.status).toBe(403);
      const rows = await adminDs.query(`SELECT 1 FROM ${S}."tasks" WHERE "title" = 'Task trai phep'`);
      expect(rows).toHaveLength(0);
    });

    it('DELETE /projects/:id (có quyền delete nhưng ngoài phạm vi) -> 404', async () => {
      if (!dbAvailable) return;
      const res = await call('delete', '/api/projects/3101', 'outsider');
      expect(res.status).toBe(404);
    });
  });

  describe('2. Người được giao (assignee, không phải người tạo)', () => {
    it.each([
      ['status', { status: 'IN_PROGRESS' }],
      ['description', { description: 'Mo ta do nguoi duoc giao cap nhat' }],
    ])('PUT /tasks/4101 chỉ %s -> 200', async (_name, body) => {
      if (!dbAvailable) return;
      const res = await call('put', '/api/tasks/4101', 'assignee').send(body);
      expect(res.status).toBe(200);
      for (const [k, v] of Object.entries(body)) expect(res.body[k]).toBe(v);
    });

    it.each([
      ['title', { title: 'Doi tieu de trai phep' }],
      ['assignee_id', { assignee_id: 31 }],
      ['estimated_cost', { estimated_cost: 1 }],
    ])('PUT /tasks/4101 chỉ %s -> 403 và dữ liệu không đổi', async (_name, body) => {
      if (!dbAvailable) return;
      const res = await call('put', '/api/tasks/4101', 'assignee').send(body);
      expect(res.status).toBe(403);
      const rows = await adminDs.query(
        `SELECT "title", "assignee_id", "estimated_cost" FROM ${S}."tasks" WHERE "id" = 4101`,
      );
      expect(rows[0].title).toBe('Cong viec Demo 4101');
      expect(rows[0].assignee_id).toBe(32);
      expect(Number(rows[0].estimated_cost)).toBe(1000000);
    });
  });

  describe('3. Xoá khi đã có chứng từ -> 409', () => {
    it('DELETE /tasks/:id có phiếu chi -> 409', async () => {
      if (!dbAvailable) return;
      expect((await call('delete', '/api/tasks/4103', 'admin')).status).toBe(409);
    });

    it('DELETE /tasks/:id có PO -> 409', async () => {
      if (!dbAvailable) return;
      expect((await call('delete', '/api/tasks/4104', 'admin')).status).toBe(409);
    });

    it('DELETE /projects/:id có công việc -> 409', async () => {
      if (!dbAvailable) return;
      expect((await call('delete', '/api/projects/3102', 'admin')).status).toBe(409);
    });

    it('DELETE /projects/:id có phiếu chi -> 409', async () => {
      if (!dbAvailable) return;
      expect((await call('delete', '/api/projects/3103', 'admin')).status).toBe(409);
    });

    it('DELETE /projects/:id có PO -> 409', async () => {
      if (!dbAvailable) return;
      expect((await call('delete', '/api/projects/3104', 'admin')).status).toBe(409);
    });

    it('các bản ghi vẫn còn sau khi bị từ chối', async () => {
      if (!dbAvailable) return;
      const p = await adminDs.query(`SELECT 1 FROM ${S}."projects" WHERE "id" IN (3102, 3103, 3104)`);
      const t = await adminDs.query(`SELECT 1 FROM ${S}."tasks" WHERE "id" IN (4103, 4104)`);
      expect(p).toHaveLength(3);
      expect(t).toHaveLength(2);
    });
  });

  describe('4. Ẩn giá vốn với người thiếu quyền', () => {
    it('GET /projects/:id (assignee, không giá vốn) không có khoá giá vốn, kể cả task lồng', async () => {
      if (!dbAvailable) return;
      const res = await call('get', '/api/projects/3101', 'assignee');
      expect(res.status).toBe(200);
      expect(findKeys(res.body, COST_KEYS)).toEqual([]);
    });

    it('GET /projects (danh sách) không có khoá giá vốn', async () => {
      if (!dbAvailable) return;
      const res = await call('get', '/api/projects', 'assignee');
      expect(res.status).toBe(200);
      expect(res.body.map((p: any) => p.id)).toContain(3101);
      expect(findKeys(res.body, COST_KEYS)).toEqual([]);
    });

    it('GET /projects/:id/cost-summary không có khoá giá vốn/ngân sách', async () => {
      if (!dbAvailable) return;
      const res = await call('get', '/api/projects/3101/cost-summary', 'assignee');
      expect(res.status).toBe(200);
      expect(findKeys(res.body, [...COST_KEYS, 'unassigned_cost'])).toEqual([]);
    });

    it('GET /tasks và /tasks?project_id= không có khoá giá vốn', async () => {
      if (!dbAvailable) return;
      for (const url of ['/api/tasks', '/api/tasks?project_id=3101']) {
        const res = await call('get', url, 'assignee');
        expect(res.status).toBe(200);
        expect(res.body.map((t: any) => t.id)).toContain(4101);
        expect(findKeys(res.body, COST_KEYS)).toEqual([]);
      }
    });

    it('đối chứng: người có view_cost_price vẫn thấy budget và chi phí', async () => {
      if (!dbAvailable) return;
      const res = await call('get', '/api/projects/3101', 'manager');
      expect(res.status).toBe(200);
      expect(Number(res.body.budget)).toBe(9000000);
      const task = res.body.tasks.find((t: any) => t.id === 4101);
      expect(Number(task.estimated_cost)).toBe(1000000);
    });

    it('GET /inventory/goods-receipt/po/:poId (thiếu giá mua) không có unit_price/subtotal/total_amount', async () => {
      if (!dbAvailable) return;
      const res = await call('get', '/api/inventory/goods-receipt/po/5003', 'invNoCost');
      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0].items).toHaveLength(1);
      expect(findKeys(res.body, PURCHASE_KEYS)).toEqual([]);
      expect(JSON.stringify(res.body)).not.toContain('400000');
    });

    it('đối chứng: người có view_cost_price vẫn thấy đơn giá trong phiếu nhập', async () => {
      if (!dbAvailable) return;
      const res = await call('get', '/api/inventory/goods-receipt/po/5003', 'invCost');
      expect(res.status).toBe(200);
      expect(res.body[0].items[0].return_snapshot.unit_price).toBe(400000);
    });
  });

  describe('5. Lookups cho người không có PROJECTS', () => {
    it('GET /lookups/projects -> danh sách tối giản (id, title, status)', async () => {
      if (!dbAvailable) return;
      const res = await call('get', '/api/lookups/projects', 'nobody');
      expect(res.status).toBe(200);
      const p = res.body.find((x: any) => x.id === 3101);
      expect(p).toBeDefined();
      expect(Object.keys(p).sort()).toEqual(['code', 'id', 'name', 'status', 'title']);
    });

    it('GET /lookups/project-tasks?project_id= -> chỉ id, title, không giá vốn', async () => {
      if (!dbAvailable) return;
      const res = await call('get', '/api/lookups/project-tasks?project_id=3101', 'nobody');
      expect(res.status).toBe(200);
      expect(res.body).toEqual([{ id: 4101, title: 'Cong viec Demo 4101' }]);
    });

    it('GET /lookups/project-tasks thiếu hoặc sai project_id -> 400', async () => {
      if (!dbAvailable) return;
      expect((await call('get', '/api/lookups/project-tasks', 'nobody')).status).toBe(400);
      expect((await call('get', '/api/lookups/project-tasks?project_id=abc', 'nobody')).status).toBe(400);
    });
  });
});
