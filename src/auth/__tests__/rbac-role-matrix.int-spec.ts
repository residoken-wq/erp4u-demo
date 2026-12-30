import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { Request } from 'express';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { JwtService } from '@nestjs/jwt';
import { SalesService } from '../../sales/sales.service';
import { AppModule } from '../../app.module';
import { buildDataSourceOptions } from '../../database/data-source';
import {
  DEFAULT_TENANT_CONTEXT,
  TenantContext,
} from '../../common/tenancy/tenant-context';
import { TENANT_REGISTRY, TenantRegistry } from '../../common/tenancy/tenant-registry.interface';
import { TENANT_RESOLVER, TenantResolver } from '../../common/tenancy/tenant-resolver.interface';
import { installTenantConnectionHook } from '../../common/tenancy/tenant-connection.hook';
import { PermissionCacheService } from '../permission-cache.service';
import { RbacModeService } from '../rbac-mode.service';
import { DEFAULT_GROUP_TEMPLATES } from '../default-group-templates';

const TENANT_MATRIX: TenantContext = {
  tenantId: 'tenant_matrix',
  schema: 'tenant_matrix',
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

describe('RBAC Role Matrix at ENFORCE Mode (Integration - Task P12b2 D4)', () => {
  jest.setTimeout(180_000);

  let adminDs: DataSource;
  let app: INestApplication;
  let jwtService: JwtService;
  let permCacheService: PermissionCacheService;
  let rbacModeService: RbacModeService;
  let dbAvailable = false;

  const headerTenantResolver: TenantResolver = {
    async resolve(req: Request): Promise<TenantContext> {
      const headerVal = req.headers['x-test-tenant'];
      const raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
      if (raw === 'tenant_matrix') return TENANT_MATRIX;
      return DEFAULT_TENANT_CONTEXT;
    },
  };

  const testTenantRegistry: TenantRegistry = {
    async list(): Promise<TenantContext[]> {
      return [TENANT_MATRIX];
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
    await adminDs.query(`DROP SCHEMA IF EXISTS "tenant_matrix" CASCADE`);
    await adminDs.query(`CREATE SCHEMA "tenant_matrix"`);

    await runMigrationsForSchema(TENANT_MATRIX.schema);

    // Set ENFORCE mode for tenant_matrix
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."system_configs" ("key", "value", "description") VALUES
       ('RBAC_MODE', 'ENFORCE', 'RBAC')
       ON CONFLICT ("key") DO UPDATE SET "value" = 'ENFORCE'`,
    );

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash('secret123', salt);

    // Seed the 7 default groups and their exact permissions
    for (let i = 0; i < DEFAULT_GROUP_TEMPLATES.length; i++) {
      const t = DEFAULT_GROUP_TEMPLATES[i];
      const groupId = i + 1;
      await adminDs.query(
        `INSERT INTO "tenant_matrix"."user_groups" ("id", "name", "description") VALUES ($1, $2, $3)`,
        [groupId, t.name, t.description],
      );

      for (const p of t.permissions) {
        await adminDs.query(
          `INSERT INTO "tenant_matrix"."group_permissions"
           ("group_id", "module_code", "can_view", "can_create", "can_update", "can_delete", "view_cost_price")
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            groupId,
            p.module_code,
            !!p.can_view,
            !!p.can_create,
            !!p.can_update,
            !!p.can_delete,
            // Mặc định Kế toán không thấy giá vốn (30/12/2026); ở đây giả lập công ty đã bật.
            !!p.view_cost_price || (t.name === 'Kế toán' && p.module_code !== 'COST_FORMULA'),
          ],
        );
      }
    }

    // Seed 1 user for each role:
    // User 1: user_admin (Group 1 - Quản trị, non-'admin' username to test permission table)
    // User 2: user_sales (Group 2 - Kinh doanh)
    // User 3: user_warehouse (Group 3 - Kho)
    // User 4: user_purchasing (Group 4 - Mua hàng)
    // User 5: user_production (Group 5 - Sản xuất)
    // User 6: user_accounting (Group 6 - Kế toán)
    // User 7: user_hr (Group 7 - Nhân sự)
    // User 8: admin (thuộc Group 1 Quản trị, quyền đến từ nhóm, không theo tên)
    const usersData = [
      { id: 1, username: 'user_admin', groupId: 1, name: 'Quản trị viên' },
      { id: 2, username: 'user_sales', groupId: 2, name: 'Nhân viên kinh doanh' },
      { id: 3, username: 'user_warehouse', groupId: 3, name: 'Thủ kho' },
      { id: 4, username: 'user_purchasing', groupId: 4, name: 'Nhân viên mua hàng' },
      { id: 5, username: 'user_production', groupId: 5, name: 'Quản đốc sản xuất' },
      { id: 6, username: 'user_accounting', groupId: 6, name: 'Kế toán viên' },
      { id: 7, username: 'user_hr', groupId: 7, name: 'Chuyên viên nhân sự' },
      { id: 8, username: 'admin', groupId: 1, name: 'Super Admin' },
    ];

    for (const u of usersData) {
      await adminDs.query(
        `INSERT INTO "tenant_matrix"."users" ("id", "username", "password", "full_name", "group_id", "is_active")
         VALUES ($1, $2, $3, $4, $5, true)`,
        [u.id, u.username, passwordHash, u.name, u.groupId],
      );
    }

    // Seed minimal fixtures so that GET endpoints return 200 without DB relations errors
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."products" ("id", "sku", "name", "unit", "base_price", "cost_price", "profit_margin", "is_active") VALUES
       (101, 'SKU-MTRX-01', 'San pham Matrix 01', 'cai', 100000, 70000, 30.00, true)
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."customers" ("id", "code", "name") VALUES
       (201, 'KH-MTRX-01', 'Khach hang Matrix 01')
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."suppliers" ("id", "uuid", "code", "name", "type") VALUES
       (301, 'c0000000-0000-0000-0000-000000000301', 'NCC-MTRX-01', 'Nha cung cap Matrix 01', 'MATERIAL')
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."employees" ("id", "user_id", "full_name", "base_salary", "is_active") VALUES
       (401, 7, 'Nhan vien Matrix HR', 15000000, true),
       (402, 1, 'Quan tri vien HR', 20000000, true),
       (403, 2, 'Nhan vien Kinh doanh Matrix', 12000000, true),
       (404, 3, 'Thu kho Matrix', 10000000, true),
       (405, 4, 'Nhan vien Mua hang Matrix', 11000000, true),
       (406, 5, 'Quan doc San xuat Matrix', 14000000, true),
       (407, 6, 'Ke toan vien Matrix', 13000000, true)
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."projects" ("id", "title", "created_by_id", "status") VALUES
       (501, 'Du an Matrix', 2, 'ACTIVE')
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."sales_orders" ("id", "uuid", "order_code", "customer_id", "status", "total_amount", "total_cost") VALUES
       (601, 'b0000000-0000-0000-0000-000000000601', 'SO-MTRX-01', 201, 'SO_PENDING', 1000000, 700000)
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."sales_checklists" ("id", "order_id") VALUES
       (602, 601)
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."sales_checklist_items" ("id", "checklist_id", "task_code", "task_name", "stage") VALUES
       (603, 602, 'MATRIX_CHECKLIST', 'Checklist Matrix', 'SO_PENDING')
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."materials" ("id", "code", "name", "unit", "cost_per_unit", "cost_price") VALUES
       (901, 'NVL-MTRX-01', 'Vat lieu Matrix 01', 'm', 50000, 50000)
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."production_fulfillment_orders" ("id", "code", "sales_order_id", "status") VALUES
       (701, 'PFO-MTRX-01', 601, 'DRAFT')
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."purchase_orders" ("id", "uuid", "po_code", "supplier_id", "type", "status", "pfo_id") VALUES
       (801, 'd0000000-0000-0000-0000-000000000801', 'PO-MTRX-01', 301, 'MATERIAL', 'DRAFT', 701),
       (802, 'd0000000-0000-0000-0000-000000000802', 'PO-MTRX-POOLED-01', 301, 'POOLED', 'DRAFT', NULL),
       (803, 'd0000000-0000-0000-0000-000000000803', 'PO-MTRX-RECEIPT-01', 301, 'MATERIAL', 'CONFIRMED', NULL)
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."purchase_order_items" ("id", "po_id", "material_id", "quantity", "unit_price", "subtotal") VALUES
       (811, 801, 901, 10, 50000, 500000),
       (813, 803, 901, 10, 50000, 500000)
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."purchase_order_items" ("id", "po_id", "product_id", "quantity", "unit_price", "subtotal") VALUES
       (812, 801, 101, 5, 80000, 400000)
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."pfo_material_requirements" ("id", "pfo_id", "material_id", "material_code", "material_name", "planned_quantity", "unit_price") VALUES
       (711, 701, 901, 'NVL-MTRX-01', 'Vat lieu Matrix 01', 10, 50000)
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."pfo_material_requirements" ("id", "pfo_id", "product_id", "material_code", "material_name", "planned_quantity", "unit_price") VALUES
       (712, 701, 101, 'SP-MTRX-01', 'San pham Matrix 01', 5, 70000)
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."categories" ("id", "code", "name") VALUES
       (1, 'CAT-MTRX-01', 'Danh muc Matrix 01')
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."price_lists" ("id", "name", "valid_from", "valid_to", "is_active") VALUES
       (1, 'Bang gia Matrix 01', '2026-01-01', '2026-12-31', true)
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."promotions" ("id", "name", "discount_type", "discount_value", "start_date", "end_date", "is_active") VALUES
       (1, 'Khuyen mai Matrix 01', 'PERCENTAGE', 10, '2026-01-01', '2026-12-31', true)
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."processes" ("id", "code", "name", "unit", "standard_cost") VALUES
       (1, 'CD-MTRX-01', 'Cong doan May Matrix', 'cai', 10000)
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."quality_inspections" ("id", "code", "type", "status", "po_id", "supplier_id") VALUES
       (1, 'QC-MTRX-01', 'OUTSOURCING', 'PENDING', 801, 301)
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."marketing_campaigns" ("id", "name", "type", "status") VALUES
       (1, 'Chien dich Matrix 01', 'EMAIL', 'DRAFT')
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."work_shifts" ("id", "name", "start_time", "end_time") VALUES
       (1, 'Ca Hanh Chinh Matrix', '08:00', '17:00')
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."transaction_categories" ("id", "name", "type") VALUES
       (1, 'Chi phi Matrix 01', 'EXPENSE')
       ON CONFLICT DO NOTHING`,
    );
    await adminDs.query(
      `INSERT INTO "tenant_matrix"."transactions" ("id", "date", "type", "amount", "description") VALUES
       (1, '2026-12-01', 'EXPENSE', 100000, 'Giao dich Matrix 01')
       ON CONFLICT DO NOTHING`,
    );

    // Đẩy sequence các bảng đã seed id cố định để insert mới không trùng khoá (Task ENFORCE-TEST2b)
    const seededTablesWithSerial = [
      'user_groups',
      'users',
      'products',
      'customers',
      'suppliers',
      'employees',
      'projects',
      'sales_orders',
      'sales_checklists',
      'sales_checklist_items',
      'materials',
      'production_fulfillment_orders',
      'purchase_orders',
      'purchase_order_items',
      'pfo_material_requirements',
      'categories',
      'price_lists',
      'promotions',
      'processes',
      'quality_inspections',
      'marketing_campaigns',
      'work_shifts',
      'transaction_categories',
      'transactions',
    ];

    for (const tbl of seededTablesWithSerial) {
      await adminDs.query(
        `SELECT setval(pg_get_serial_sequence('"tenant_matrix"."${tbl}"', 'id'), (SELECT COALESCE(MAX(id), 1) FROM "tenant_matrix"."${tbl}"))`,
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

    // The role matrix exercises HTTP authorization without contacting EasyInvoice or SMTP.
    const salesService = moduleRef.get(SalesService);
    jest.spyOn(salesService, 'issueVatInvoice').mockResolvedValue({ success: true, message: 'Demo' });
    jest.spyOn(salesService, 'sendVatInvoiceEmail').mockResolvedValue({ success: true, message: 'Demo' });
    jest.spyOn(salesService, 'deleteDraftVatInvoice').mockResolvedValue({ success: true, message: 'Demo', data: [] });

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();

    jwtService = moduleRef.get(JwtService);
    permCacheService = moduleRef.get(PermissionCacheService);
    rbacModeService = moduleRef.get(RbacModeService);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (app) {
      await app.close();
    }
    if (adminDs && adminDs.isInitialized) {
      await adminDs.query(`DROP SCHEMA IF EXISTS "tenant_matrix" CASCADE`);
      await adminDs.destroy();
    }
  });

  interface WriteOperation {
    method: 'post' | 'put' | 'patch' | 'delete';
    path: string;
    payload?: any;
    description: string;
    acceptableStatuses?: number[];
  }

  interface RoleTestCase {
    roleName: string;
    userId: number;
    username: string;
    groupId: number;
    mainApis: string[];
    deniedApis: string[];
    lookupApis: string[];
    enforceRisks?: string[];
    allowedWrites?: WriteOperation[];
    deniedWrites?: WriteOperation[];
    enforceRiskWrites?: string[];
  }

  const MATRIX_TEST_ROLES: RoleTestCase[] = [
    {
      roleName: 'Quản trị',
      userId: 1,
      username: 'user_admin',
      groupId: 1,
      mainApis: [
        '/api/users',
        '/api/users/groups',
        '/api/users/online',
        '/api/auth/rbac/mode',
        '/api/auth/rbac/readiness',
        '/api/system/company',
        '/api/system/templates',
        '/api/system/logs?limit=5',
        '/api/system/dashboard/stats',
        '/api/sales',
        '/api/sales/601',
        '/api/customers',
        '/api/customers/201',
        '/api/customers/201/orders',
        '/api/projects',
        '/api/projects/501',
        '/api/projects/501/cost-summary',
        '/api/products',
        '/api/purchasing',
        '/api/purchasing/801',
        '/api/purchasing/available-for-pooling',
        '/api/purchasing/pooled/802/aggregate',
        '/api/inventory/stocks',
        '/api/inventory/history',
        '/api/inventory/goods-receipt/pending',
        '/api/inventory/goods-receipt/po/801',
        '/api/inventory/deliveries/pending',
        '/api/inventory/deliveries/completed',
        '/api/inventory/shipping-carriers',
        '/api/inventory/goods-issue',
        '/api/materials',
        '/api/planning',
        '/api/planning/pfo/suggestions',
        '/api/planning/pfo/701',
        '/api/planning/pfo/701/pos',
        '/api/planning/pfo/701/pxks',
        '/api/planning/pfo/701/preview-btp',
        '/api/production/assignments',
        '/api/qc/summary',
        '/api/products/101/routings',
        '/api/products/calculate-cost/SKU-MTRX-01',
        '/api/finance/transactions',
        '/api/finance/categories',
        '/api/finance/summary',
        '/api/finance/so-profit',
        '/api/hr/employees',
        '/api/hr/attendances',
        '/api/hr/leaves',
        '/api/hr/shifts',
        '/api/hr/assets',
        '/api/hr/payslips',
        '/api/hr/trainings',
        '/api/hr/balance/401',
        '/api/hr/me/reviews',
        '/api/hr/recruitment/jobs',
        '/api/hr/recruitment/candidates',
        '/api/hr/recruitment/interviews',
        '/api/hr/review-questions',
        '/api/hr/review-campaigns',
        '/api/auth/me',
        '/api/notifications',
        '/api/announcements/user/active',
        '/api/discussions',
        '/api/tasks',
        // Bổ sung các API màn hình chính của menu (ENFORCE-TEST1)
        '/api/categories',
        '/api/suppliers',
        '/api/suppliers/301',
        '/api/sales/price-lists',
        '/api/sales/promotions',
        '/api/sales/analytics',
        '/api/processes',
        '/api/qc',
        '/api/marketing/campaigns',
        '/api/inventory/samples/stocks',
      ],
      deniedApis: [],
      lookupApis: ['/api/lookups/users', '/api/lookups/customers', '/api/lookups/products', '/api/lookups/suppliers', '/api/lookups/warehouses'],
      enforceRisks: [],
      allowedWrites: [
        {
          method: 'post',
          path: '/api/users',
          payload: { username: 'user_adm_w01', password: 'secret_password_123', full_name: 'Admin W01 User', group_id: 1 },
          description: 'Quản trị tạo người dùng mới',
        },
        {
          method: 'post',
          path: '/api/users/groups',
          payload: { name: 'Nhom Admin W01', description: 'Nhom test write admin' },
          description: 'Quản trị tạo nhóm người dùng mới',
        },
        {
          method: 'post',
          path: '/api/system/company',
          payload: { company_name: 'ERP4U Admin W01 Co', address: '123 Admin Street Demo' },
          description: 'Quản trị cập nhật thông tin công ty',
        },
        {
          method: 'post',
          path: '/api/sales',
          payload: { customer_id: 201, order_code: 'SO-ADM-W01', status: 'QUOTATION', items: [] },
          description: 'Quản trị tạo báo giá/đơn hàng bán',
        },
        {
          method: 'post',
          path: '/api/inventory/adjust',
          payload: { type: 'IMPORT', itemType: 'PRODUCT', itemId: 101, warehouse: 'KHO_TONG', quantity: 1, ref: 'REF-ADM-W01', note: 'Admin write test' },
          description: 'Quản trị điều chỉnh/nhập tồn kho',
        },
        {
          method: 'post',
          path: '/api/purchasing',
          payload: { supplier_id: 301, type: 'MATERIAL', status: 'DRAFT', po_code: 'PO-ADM-W01', items: [] },
          description: 'Quản trị tạo đơn mua hàng PO',
        },
        {
          method: 'post',
          path: '/api/production/assignments',
          payload: { supplier_id: 301, pfo_id: 701, assigned_quantity: 5, unit_price: 10000 },
          description: 'Quản trị phân công gia công sản xuất',
        },
        {
          method: 'post',
          path: '/api/finance/categories',
          payload: { name: 'Chi phi Admin W01', type: 'EXPENSE' },
          description: 'Quản trị tạo danh mục thu chi tài chính',
        },
      ],
      deniedWrites: [],
      enforceRiskWrites: [],
    },
    {
      roleName: 'Kinh doanh',
      userId: 2,
      username: 'user_sales',
      groupId: 2,
      mainApis: [
        '/api/sales',
        '/api/sales/601',
        '/api/customers',
        '/api/customers/201',
        '/api/customers/201/orders',
        '/api/projects',
        '/api/projects/501',
        '/api/projects/501/cost-summary',
        '/api/products',
        '/api/system/company',
        '/api/system/templates',
        '/api/system/dashboard/stats',
        '/api/tasks',
        '/api/auth/me',
        '/api/notifications',
        '/api/announcements/user/active',
        '/api/discussions',
        // Bổ sung các API màn hình chính của nhóm Kinh doanh (ENFORCE-TEST1)
        '/api/sales/price-lists',
        '/api/sales/promotions',
        '/api/sales/analytics',
        '/api/customers/201/comments',
        '/api/customers/201/portrait-360',
        '/api/sales/601/activities',
        '/api/sales/601/deliveries',
        '/api/shipping/deliveries',
      ],
      deniedApis: [
        '/api/purchasing',
        '/api/inventory/stocks',
        '/api/planning',
        '/api/planning/pfo/701/pos',
        '/api/finance/transactions',
        '/api/hr/employees',
        '/api/users/groups',
        '/api/products/packing-specs',
        '/api/shipping/config',
        '/api/shipping/lalamove/config',
        // Khoá hành vi các module không thuộc quyền Kinh doanh (ENFORCE-TEST1)
        '/api/materials',
        '/api/categories',
        '/api/qc',
        '/api/processes',
      ],
      lookupApis: [
        '/api/lookups/customers',
        '/api/lookups/projects',
        '/api/lookups/products',
        '/api/lookups/users',
        '/api/lookups/user-groups',
        '/api/lookups/pfos',
      ],
      enforceRisks: [],
      allowedWrites: [
        {
          method: 'post',
          path: '/api/customers',
          payload: { code: 'KH-KD-W01', name: 'Khach hang KD W01', phone: '0900000002', email: 'kd_w01@example.com', type: 'CUSTOMER' },
          description: 'Kinh doanh tạo khách hàng mới',
        },
        {
          method: 'put',
          path: '/api/customers/201',
          payload: { name: 'Khach hang Matrix 01 KD Updated' },
          description: 'Kinh doanh cập nhật khách hàng 201',
        },
        {
          method: 'post',
          path: '/api/customers/201/comment',
          payload: { content: 'KD cham soc khach hang test', sender: 'STAFF', name: 'user_sales' },
          description: 'Kinh doanh thêm ghi chú chăm sóc khách hàng',
        },
        {
          method: 'post',
          path: '/api/sales',
          payload: { customer_id: 201, order_code: 'SO-KD-W01', status: 'QUOTATION', items: [] },
          description: 'Kinh doanh tạo đơn hàng / báo giá mới',
        },
        {
          method: 'put',
          path: '/api/sales/601',
          payload: { note: 'Cap nhat boi KD W01' },
          description: 'Kinh doanh cập nhật thông tin đơn hàng 601',
        },
        {
          method: 'post',
          path: '/api/sales/price-lists',
          payload: { name: 'Bang gia KD W01', valid_from: '2026-01-01', valid_to: '2026-12-31' },
          description: 'Kinh doanh tạo bảng giá bán hàng',
        },
        {
          method: 'post',
          path: '/api/sales/promotions',
          payload: { name: 'Khuyen mai KD W01', discount_type: 'PERCENTAGE', discount_value: 5, start_date: '2026-01-01', end_date: '2026-12-31' },
          description: 'Kinh doanh tạo chương trình khuyến mãi',
        },
        {
          method: 'post',
          path: '/api/projects',
          payload: { title: 'Du an KD W01', status: 'ACTIVE' },
          description: 'Kinh doanh tạo dự án liên kết đơn hàng',
        },
      ],
      deniedWrites: [
        {
          method: 'post',
          path: '/api/inventory/adjust',
          payload: { type: 'IMPORT', itemType: 'PRODUCT', itemId: 101, warehouse: 'KHO_TONG', quantity: 5 },
          description: 'Kinh doanh không được phép điều chỉnh kho (INVENTORY:create)',
        },
        {
          method: 'post',
          path: '/api/purchasing',
          payload: { supplier_id: 301, type: 'MATERIAL', status: 'DRAFT', po_code: 'PO-KD-DENIED' },
          description: 'Kinh doanh không được phép tạo đơn mua hàng PO (PURCHASE:create)',
        },
        {
          method: 'post',
          path: '/api/finance/transactions',
          payload: { type: 'INCOME', amount: 1000000, description: 'Thu ban hang test' },
          description: 'Kinh doanh không được phép tạo giao dịch thu chi tài chính (FINANCE:create)',
        },
        {
          method: 'post',
          path: '/api/hr/employees',
          payload: { full_name: 'Nhan vien fake tu KD', base_salary: 10000000 },
          description: 'Kinh doanh không được phép tạo hồ sơ nhân viên (HR:create)',
        },
        {
          method: 'post',
          path: '/api/users/groups',
          payload: { name: 'Nhom KD hack tao' },
          description: 'Kinh doanh không được phép tạo/sửa nhóm người dùng (USERS:create)',
        },
        {
          method: 'post',
          path: '/api/shipping/config',
          payload: { partnerCode: 'TEST' },
          description: 'Kinh doanh không được cấu hình hãng vận chuyển (SYSTEM:update)',
        },
        {
          method: 'put',
          path: '/api/finance/transactions/1/approve',
          payload: { cash_account_id: 1 },
          description: 'Kinh doanh không được tự xác nhận khoản thu (FINANCE:update)',
        },
        {
          method: 'delete',
          path: '/api/upload/files/matrix-test.png',
          description: 'Kinh doanh không được xóa tệp trên server (CMS:delete, Q03=A)',
        },
        {
          method: 'post',
          path: '/api/upload/materials',
          description: 'Kinh doanh không được import nguyên vật liệu (INVENTORY:create | PRODUCT:create)',
        },
      ],
      enforceRiskWrites: [],
    },
    {
      roleName: 'Kho',
      userId: 3,
      username: 'user_warehouse',
      groupId: 3,
      mainApis: [
        '/api/inventory/stocks',
        '/api/inventory/history',
        '/api/inventory/goods-receipt/pending',
        '/api/inventory/deliveries/pending',
        '/api/inventory/deliveries/completed',
        '/api/inventory/shipping-carriers',
        '/api/inventory/goods-issue',
        '/api/materials',
        '/api/products',
        '/api/products/101',
        '/api/system/dashboard/stats',
        '/api/tasks',
        '/api/auth/me',
        '/api/notifications',
        '/api/announcements/user/active',
        '/api/discussions',
        // Bổ sung các API màn hình chính của nhóm Kho (ENFORCE-TEST1)
        '/api/suppliers',
        '/api/suppliers/301',
        '/api/suppliers/301/transactions',
        '/api/inventory/samples/stocks',
        '/api/inventory/samples/transactions',
        '/api/shipping/deliveries',
        '/api/inventory/supplier-stocks/301',
      ],
      deniedApis: [
        '/api/sales',
        '/api/customers',
        '/api/purchasing',
        '/api/finance/transactions',
        '/api/hr/employees',
        '/api/users/groups',
        // Khoá hành vi các module không thuộc quyền Kho (ENFORCE-TEST1)
        '/api/projects',
        '/api/categories',
        '/api/qc',
        '/api/processes',
      ],
      lookupApis: [
        '/api/lookups/warehouses',
        '/api/lookups/suppliers',
        '/api/lookups/products',
        '/api/lookups/materials',
        '/api/lookups/customers',
        '/api/lookups/sales-orders',
        '/api/lookups/purchase-orders',
        '/api/lookups/processes',
      ],
      enforceRisks: [],
      allowedWrites: [
        {
          method: 'post',
          path: '/api/inventory/adjust',
          payload: { type: 'IMPORT', itemType: 'PRODUCT', itemId: 101, warehouse: 'KHO_TONG', quantity: 2, ref: 'ADJ-KHO-W01', note: 'Kiem ke kho W01' },
          description: 'Kho thực hiện điều chỉnh/nhập xuất kho',
        },
        {
          method: 'post',
          path: '/api/inventory/transfer',
          payload: { itemType: 'PRODUCT', itemId: 101, quantity: 1, fromWh: 'KHO_TONG', toWh: 'KHO_LE', note: 'Chuyen kho test W01' },
          description: 'Kho thực hiện chuyển kho nội bộ',
        },
        {
          method: 'post',
          path: '/api/inventory/goods-receipt/draft',
          payload: { po_id: 801, note: 'Nhap kho nhap tu PO 801', items: [] },
          description: 'Kho tạo phiếu nhập kho nháp từ đơn mua hàng',
        },
        {
          method: 'post',
          path: '/api/inventory/goods-issue',
          payload: { type: 'OUTSOURCING', note: 'Xuat kho test W01', items: [] },
          description: 'Kho lập phiếu xuất kho vật tư',
        },
        {
          method: 'post',
          path: '/api/materials',
          payload: { code: 'NVL-KHO-W01', name: 'Vai cotton kho W01', unit: 'm', cost_price: 30000 },
          description: 'Kho tạo mã nguyên vật liệu mới',
        },
        {
          method: 'put',
          path: '/api/materials/901',
          payload: { name: 'Vat lieu Matrix 01 Cap Nhat Kho' },
          description: 'Kho cập nhật thông tin vật liệu 901',
        },
        {
          method: 'post',
          path: '/api/inventory/shipping-carriers',
          payload: { code: 'VC-KHO-W01', name: 'Van chuyen Kho W01' },
          description: 'Kho tạo hãng/đơn vị vận chuyển',
        },
        {
          method: 'post',
          path: '/api/inventory/samples/transactions',
          payload: { type: 'EXPORT', note: 'Xuat mau test W01', items: [{ product_id: 101, quantity: 1 }] },
          description: 'Kho lập phiếu xuất nhập kho mẫu',
        },
      ],
      deniedWrites: [
        {
          method: 'post',
          path: '/api/sales',
          payload: { customer_id: 201, order_code: 'SO-KHO-DENIED' },
          description: 'Kho không được phép tạo đơn bán hàng (SALES:create)',
        },
        {
          method: 'post',
          path: '/api/purchasing',
          payload: { supplier_id: 301, po_code: 'PO-KHO-DENIED' },
          description: 'Kho không được phép lập đơn mua hàng PO (PURCHASE:create)',
        },
        {
          method: 'post',
          path: '/api/finance/transactions',
          payload: { type: 'EXPENSE', amount: 500000, description: 'Kho chi tien' },
          description: 'Kho không được phép ghi nhận thu chi tài chính (FINANCE:create)',
        },
        {
          method: 'post',
          path: '/api/hr/employees',
          payload: { full_name: 'Nhan vien fake tu Kho' },
          description: 'Kho không được phép tạo nhân sự (HR:create)',
        },
        {
          method: 'post',
          path: '/api/users/groups',
          payload: { name: 'Nhom do Kho tao' },
          description: 'Kho không được phép tạo/sửa nhóm quyền (USERS:create)',
        },
        {
          method: 'post',
          path: '/api/processes/seed',
          description: 'Kho không được khởi tạo công đoạn mẫu (PRODUCTION:create)',
        },
        {
          method: 'post',
          path: '/api/finance/payment/bulk-po',
          payload: { po_ids: [801], amount: 100000, client_request_id: 'test-rbac-po-bulk-warehouse' },
          description: 'Kho không được thanh toán gộp PO (FINANCE:create)',
        },
        {
          method: 'post',
          path: '/api/upload/products',
          description: 'Kho không được import sản phẩm (PRODUCT:create)',
        },
        {
          method: 'post',
          path: '/api/upload/combos',
          description: 'Kho không được import combo (PRODUCT:create)',
        },
        {
          method: 'post',
          path: '/api/upload/customers',
          description: 'Kho không được import khách hàng (SALES:create)',
        },
        {
          method: 'post',
          path: '/api/upload/sales',
          description: 'Kho không được import đơn bán hàng (SALES:create)',
        },
      ],
      enforceRiskWrites: [],
    },
    {
      roleName: 'Mua hàng',
      userId: 4,
      username: 'user_purchasing',
      groupId: 4,
      mainApis: [
        '/api/purchasing',
        '/api/purchasing/801',
        '/api/purchasing/available-for-pooling',
        '/api/purchasing/pooled/802/aggregate',
        '/api/inventory/goods-receipt/po/801',
        '/api/planning/pfo/701',
        '/api/products',
        '/api/system/company',
        '/api/system/dashboard/stats',
        '/api/tasks',
        '/api/auth/me',
        '/api/notifications',
        '/api/announcements/user/active',
        '/api/discussions',
        // Bổ sung các API màn hình chính của nhóm Mua hàng (ENFORCE-TEST1)
        '/api/categories',
        '/api/products/packing-specs',
        '/api/products/101',
        '/api/products/101/routings',
        '/api/products/combo/SKU-MTRX-01',
        '/api/materials',
        '/api/suppliers',
        '/api/purchasing/801/outsourcing-materials',
      ],
      deniedApis: [
        '/api/sales',
        '/api/inventory/stocks',
        '/api/inventory/goods-issue',
        '/api/finance/transactions',
        '/api/finance/history/PO-MTRX-01',
        '/api/hr/employees',
        '/api/users/groups',
        // Khoá hành vi các module không thuộc quyền Mua hàng (ENFORCE-TEST1)
        '/api/projects',
        '/api/planning',
        '/api/planning/booking-stats',
        '/api/planning/bookings/SKU-MTRX-01',
        '/api/qc',
        '/api/processes',
      ],
      lookupApis: [
        '/api/lookups/suppliers',
        '/api/lookups/products',
        '/api/lookups/projects',
        '/api/lookups/processes',
      ],
      enforceRisks: [],
      allowedWrites: [
        {
          method: 'post',
          path: '/api/purchasing',
          payload: { po_code: 'PO-MH-W01', supplier_id: 301, type: 'MATERIAL', status: 'DRAFT', items: [] },
          description: 'Mua hàng tạo đơn mua hàng PO mới',
        },
        {
          method: 'put',
          path: '/api/purchasing/801',
          payload: { note: 'Cap nhat ghi chu boi Mua hang W01' },
          description: 'Mua hàng cập nhật đơn mua hàng 801',
        },
        {
          method: 'post',
          path: '/api/purchasing/803/goods-receipt-draft',
          acceptableStatuses: [201],
          payload: { items: [{ po_item_id: 813, quantity: 1 }], note: 'Nhập kho nháp Demo 01' },
          description: 'Mua hàng được qua RBAC để tạo phiếu nhập kho nháp từ PO',
        },
        {
          method: 'post',
          path: '/api/purchasing/create-pooled',
          payload: { supplier_id: 301, child_po_ids: [801] },
          description: 'Mua hàng tạo đơn mua hàng gom (pooled PO)',
        },
        {
          method: 'post',
          path: '/api/suppliers',
          payload: { code: 'NCC-MH-W01', name: 'Nha Cung Cap MH W01', type: 'MATERIAL' },
          description: 'Mua hàng tạo hồ sơ nhà cung cấp mới',
        },
        {
          method: 'put',
          path: '/api/suppliers/301',
          payload: { name: 'Nha cung cap Matrix 01 Updated MH' },
          description: 'Mua hàng cập nhật thông tin nhà cung cấp 301',
        },
        {
          method: 'post',
          path: '/api/suppliers/301/material-price',
          payload: { material_id: 901, price: 48000 },
          description: 'Mua hàng cập nhật bảng giá vật liệu từ nhà cung cấp',
        },
        {
          method: 'post',
          path: '/api/purchasing/batch-delete',
          payload: { ids: [999999] },
          description: 'Mua hàng thực hiện thao tác xóa hàng loạt đơn mua',
        },
      ],
      deniedWrites: [
        {
          method: 'post',
          path: '/api/sales',
          payload: { customer_id: 201, order_code: 'SO-MH-DENIED' },
          description: 'Mua hàng không được phép tạo đơn bán hàng (SALES:create)',
        },
        {
          method: 'post',
          path: '/api/inventory/adjust',
          payload: { type: 'IMPORT', itemType: 'PRODUCT', itemId: 101, warehouse: 'KHO_TONG', quantity: 5 },
          description: 'Mua hàng không có quyền nhập xuất điều chỉnh kho (INVENTORY:create)',
        },
        {
          method: 'post',
          path: '/api/finance/transactions',
          payload: { type: 'EXPENSE', amount: 5000000, description: 'Mua hang chi tien' },
          description: 'Mua hàng không được phép tạo phiếu chi tài chính (FINANCE:create)',
        },
        {
          method: 'post',
          path: '/api/hr/employees',
          payload: { full_name: 'Nhan vien fake tu Mua hang' },
          description: 'Mua hàng không được phép tạo nhân viên (HR:create)',
        },
        {
          method: 'post',
          path: '/api/products',
          payload: { sku: 'SKU-MH-DENIED', name: 'San pham Mua hang tao' },
          description: 'Mua hàng chỉ có PRODUCT:view, không được tạo sản phẩm (PRODUCT:create)',
        },
        {
          method: 'post',
          path: '/api/categories',
          payload: { code: 'CAT-MH-DENIED', name: 'Danh muc Mua hang tao' },
          description: 'Mua hàng không được tạo danh mục sản phẩm (PRODUCT:create, Q04=A)',
        },
        {
          method: 'post',
          path: '/api/inventory/goods-receipt/draft',
          payload: { po_id: 803, items: [] },
          description: 'Mua hàng không gọi route kho trực tiếp (INVENTORY:create; dùng POST /purchasing/:id/goods-receipt-draft theo Q2-C)',
        },
        {
          method: 'post',
          path: '/api/inventory/goods-issue',
          payload: { type: 'OUTSOURCING', items: [] },
          description: 'Mua hàng không được tạo phiếu xuất kho NPL (INVENTORY:create)',
        },
        {
          method: 'post',
          path: '/api/finance/payment/po',
          payload: { poCode: 'PO-MTRX-01', amount: 100000, client_request_id: 'test-rbac-po-purchasing' },
          description: 'Mua hàng không được ghi nhận thanh toán PO (FINANCE:create)',
        },
        {
          method: 'post',
          path: '/api/planning/pfo/701/request-material',
          payload: { material_id: 901, quantity: 1 },
          description: 'Mua hàng không được yêu cầu bổ sung NPL kế hoạch sản xuất (PRODUCTION:create)',
        },
      ],
      enforceRiskWrites: [],
    },
    {
      roleName: 'Sản xuất',
      userId: 5,
      username: 'user_production',
      groupId: 5,
      mainApis: [
        '/api/planning',
        '/api/planning/pfo/suggestions',
        '/api/planning/pfo/701',
        '/api/planning/pfo/701/pos',
        '/api/planning/pfo/701/pxks',
        '/api/planning/pfo/701/preview-btp',
        '/api/production/assignments',
        '/api/qc/summary',
        '/api/products',
        '/api/products/101/routings',
        '/api/products/calculate-cost/SKU-MTRX-01',
        '/api/inventory/stocks',
        '/api/materials',
        '/api/system/dashboard/stats',
        '/api/tasks',
        '/api/auth/me',
        '/api/notifications',
        '/api/announcements/user/active',
        '/api/discussions',
        // Bổ sung các API màn hình chính của nhóm Sản xuất (ENFORCE-TEST1)
        '/api/qc',
        '/api/processes',
        '/api/categories',
        '/api/products/packing-specs',
        '/api/products/101',
        '/api/products/combo/SKU-MTRX-01',
        '/api/suppliers',
        '/api/suppliers/301',
        '/api/inventory/samples/stocks',
      ],
      deniedApis: [
        '/api/sales',
        '/api/purchasing',
        '/api/finance/transactions',
        '/api/hr/employees',
        '/api/users/groups',
        // Khoá hành vi các module không thuộc quyền Sản xuất (ENFORCE-TEST1)
        '/api/projects',
        '/api/sales/price-lists',
        '/api/sales/promotions',
        '/api/customers',
      ],
      lookupApis: [
        '/api/lookups/products',
        '/api/lookups/suppliers',
        '/api/lookups/warehouses',
        '/api/lookups/purchase-orders',
        '/api/lookups/customers',
        '/api/lookups/sales-orders',
      ],
      enforceRisks: [],
      allowedWrites: [
        {
          method: 'post',
          path: '/api/planning/pfo/generate',
          payload: { orderCode: 'SO-MTRX-01', code: 'PFO-SX-W01', name: 'PFO SX W01' },
          description: 'Sản xuất tạo kế hoạch điều độ sản xuất PFO',
        },
        {
          method: 'put',
          path: '/api/planning/pfo/701/status',
          payload: { status: 'IN_PRODUCTION' },
          description: 'Sản xuất cập nhật trạng thái tiến độ PFO 701',
        },
        {
          method: 'post',
          path: '/api/planning/sync-booking-stock',
          payload: {},
          description: 'Sản xuất đồng bộ booking tồn kho sản xuất',
        },
        {
          method: 'post',
          path: '/api/production/assignments',
          payload: { supplier_id: 301, pfo_id: 701, assigned_quantity: 10, unit_price: 12000 },
          description: 'Sản xuất lập phiếu phân công gia công ngoài',
        },
        {
          method: 'post',
          path: '/api/qc',
          payload: { code: 'QC-SX-W01', type: 'OUTSOURCING', po_id: 801, supplier_id: 301, total_quantity: 10 },
          description: 'Sản xuất lập phiếu kiểm tra chất lượng QC',
        },
        {
          method: 'post',
          path: '/api/qc/1/start',
          payload: {},
          description: 'Sản xuất bắt đầu quy trình kiểm tra QC 1',
        },
        {
          method: 'post',
          path: '/api/processes',
          payload: { code: 'CD-SX-W01', name: 'Cong doan May W01', unit: 'cai', standard_cost: 15000 },
          description: 'Sản xuất định nghĩa công đoạn sản xuất mới',
        },
        {
          method: 'put',
          path: '/api/processes/1',
          payload: { name: 'Cong doan May Matrix Cap Nhat SX' },
          description: 'Sản xuất cập nhật thông tin công đoạn 1',
        },
      ],
      deniedWrites: [
        {
          method: 'post',
          path: '/api/sales',
          payload: { customer_id: 201, order_code: 'SO-SX-DENIED' },
          description: 'Sản xuất không được phép tạo đơn bán hàng (SALES:create)',
        },
        {
          method: 'post',
          path: '/api/purchasing',
          payload: { supplier_id: 301, po_code: 'PO-SX-DENIED' },
          description: 'Sản xuất không được phép tạo đơn mua hàng PO (PURCHASE:create)',
        },
        {
          method: 'post',
          path: '/api/inventory/adjust',
          payload: { type: 'IMPORT', itemType: 'PRODUCT', itemId: 101, warehouse: 'KHO_TONG', quantity: 10 },
          description: 'Sản xuất chỉ có INVENTORY:view, không có quyền chỉnh kho (INVENTORY:create)',
        },
        {
          method: 'post',
          path: '/api/finance/transactions',
          payload: { type: 'EXPENSE', amount: 3000000, description: 'SX chi tien' },
          description: 'Sản xuất không được phép tạo giao dịch tài chính (FINANCE:create)',
        },
        {
          method: 'post',
          path: '/api/users/groups',
          payload: { name: 'Nhom do SX tao' },
          description: 'Sản xuất không được phép sửa nhóm quyền (USERS:create)',
        },
        {
          method: 'post',
          path: '/api/products/101/routings',
          payload: [{ step_name: '1. Noi vai', is_required: true }],
          description: 'Sản xuất không được lưu định tuyến sản phẩm (PRODUCT:update, Q01=A)',
        },
        {
          method: 'put',
          path: '/api/purchasing/801',
          payload: { note: 'SX sua PO' },
          description: 'Sản xuất không được cập nhật đơn mua hàng (PURCHASE:update, Q06=A)',
        },
        {
          method: 'post',
          path: '/api/inventory/samples/transactions',
          payload: { type: 'EXPORT', items: [{ product_id: 101, quantity: 1 }] },
          description: 'Sản xuất chỉ có INVENTORY:view, không được tạo phiếu kho mẫu (INVENTORY:create)',
        },
        {
          method: 'post',
          path: '/api/inventory/goods-receipt/1/confirm',
          payload: { items: [] },
          description: 'Sản xuất chỉ có INVENTORY:view, không được duyệt nhập kho (INVENTORY:create)',
        },
      ],
      enforceRiskWrites: [],
    },
    {
      roleName: 'Kế toán',
      userId: 6,
      username: 'user_accounting',
      groupId: 6,
      mainApis: [
        '/api/finance/transactions',
        '/api/finance/categories',
        '/api/finance/summary',
        '/api/finance/so-profit',
        '/api/sales',
        '/api/sales/601',
        '/api/purchasing',
        '/api/purchasing/801',
        '/api/system/dashboard/stats',
        '/api/tasks',
        '/api/auth/me',
        '/api/notifications',
        '/api/announcements/user/active',
        '/api/discussions',
        // Bổ sung các API màn hình chính của nhóm Kế toán (ENFORCE-TEST1)
        '/api/finance/cash-flow/summary',
        '/api/finance/cash-flow/alerts',
        '/api/customers',
        '/api/customers/201',
        '/api/customers/201/orders',
        '/api/sales/price-lists',
        '/api/sales/promotions',
        '/api/sales/analytics',
        '/api/purchasing/available-for-pooling',
      ],
      deniedApis: [
        '/api/hr/employees',
        '/api/planning',
        '/api/inventory/stocks',
        '/api/inventory/goods-issue',
        '/api/users/groups',
        '/api/products/packing-specs',
        // Khoá hành vi các module không thuộc quyền Kế toán (ENFORCE-TEST1)
        '/api/projects',
        '/api/categories',
        '/api/qc',
        '/api/processes',
      ],
      lookupApis: [
        '/api/lookups/customers',
        '/api/lookups/suppliers',
        '/api/lookups/projects',
        '/api/lookups/user-groups',
      ],
      enforceRisks: [],
      allowedWrites: [
        {
          method: 'post',
          path: '/api/sales/601/issue-vat-invoice',
          description: 'Kế toán tạo hóa đơn VAT qua FINANCE:update',
        },
        {
          method: 'post',
          path: '/api/sales/601/vat-invoice-email',
          payload: { email: 'accounting@example.com', ikey: 'SO-MTRX-01' },
          description: 'Kế toán gửi email hóa đơn VAT qua FINANCE:update',
        },
        {
          method: 'delete',
          path: '/api/sales/601/vat-invoice/SO-MTRX-01',
          description: 'Kế toán xóa nháp hóa đơn VAT qua FINANCE:delete',
        },
        {
          method: 'post',
          path: '/api/finance/categories',
          payload: { name: 'Chi phi van phong KT W01', type: 'EXPENSE' },
          description: 'Kế toán tạo danh mục thu chi tài chính mới',
        },
        {
          method: 'put',
          path: '/api/finance/categories/1',
          payload: { name: 'Chi phi van phong KT W01 Updated' },
          description: 'Kế toán cập nhật danh mục thu chi tài chính 1',
        },
        {
          method: 'post',
          path: '/api/finance/transactions',
          payload: { type: 'INCOME', amount: 2000000, category: 'Thu ban hang', date: '2026-12-01', description: 'Thu tien test KT W01' },
          description: 'Kế toán lập phiếu thu/chi tài chính mới',
        },
        {
          method: 'put',
          path: '/api/finance/transactions/1',
          payload: { description: 'Cap nhat giao dich boi KT W01' },
          description: 'Kế toán cập nhật thông tin phiếu thu/chi 1',
        },
        {
          method: 'post',
          path: '/api/finance/payment',
          payload: { orderCode: 'SO-MTRX-01', refCode: 'SO-MTRX-01', amount: 500000, type: 'CASH', note: 'Thanh toan test KT W01' },
          description: 'Kế toán vào được API khoản thu (khoản thu đơn bán do Kinh doanh tạo)',
        },
        {
          method: 'post',
          path: '/api/finance/payment/po',
          payload: { poCode: 'PO-MTRX-01', amount: 500000, client_request_id: 'test-rbac-po-accounting', note: 'Thanh toan PO test KT W01', date: '2026-12-01' },
          description: 'Kế toán ghi nhận thanh toán cho đơn mua hàng PO',
        },
        {
          method: 'post',
          path: '/api/finance/payment/bulk-po',
          payload: { po_ids: [801], poIds: [801], amount: 500000, client_request_id: 'test-rbac-po-bulk-accounting', note: 'Thanh toan bulk test KT W01' },
          description: 'Kế toán ghi nhận thanh toán gộp nhiều đơn mua hàng',
        },
      ],
      deniedWrites: [
        {
          method: 'put',
          path: '/api/customers/201',
          payload: { name: 'Khách hàng Demo 01' },
          description: 'Kế toán cần SALES:update để sửa khách hàng',
        },
        {
          method: 'post',
          path: '/api/sales',
          payload: { customer_id: 201, order_code: 'SO-KT-DENIED' },
          description: 'Kế toán chỉ có SALES:view, không được tạo đơn bán hàng (SALES:create)',
        },
        {
          method: 'put',
          path: '/api/sales/601',
          payload: { note: 'KT sua don hang' },
          description: 'Kế toán chỉ có SALES:view, không được sửa đơn bán hàng (SALES:update)',
        },
        {
          method: 'post',
          path: '/api/sales/601/checklist/toggle/603',
          payload: { username: 'user_accounting' },
          description: 'Kế toán không được đánh dấu mục checklist (SALES:update)',
        },
        {
          method: 'post',
          path: '/api/sales/601/checklist/add',
          payload: { task_name: 'Checklist Matrix' },
          description: 'Kế toán không được thêm mục checklist (SALES:update)',
        },
        {
          method: 'post',
          path: '/api/purchasing',
          payload: { supplier_id: 301, po_code: 'PO-KT-DENIED' },
          description: 'Kế toán chỉ có PURCHASE:view, không được tạo đơn mua hàng (PURCHASE:create)',
        },
        {
          method: 'post',
          path: '/api/inventory/adjust',
          payload: { type: 'IMPORT', itemType: 'PRODUCT', itemId: 101, warehouse: 'KHO_TONG', quantity: 5 },
          description: 'Kế toán không có quyền điều chỉnh tồn kho (INVENTORY:create)',
        },
        {
          method: 'post',
          path: '/api/hr/employees',
          payload: { full_name: 'Nhan vien fake tu KT' },
          description: 'Kế toán không được phép tạo hồ sơ nhân viên (HR:create)',
        },
        {
          method: 'post',
          path: '/api/users/groups',
          payload: { name: 'Nhom do KT tao' },
          description: 'Kế toán không được phép tạo/sửa nhóm người dùng (USERS:create)',
        },
        {
          method: 'post',
          path: '/api/customers/201/impersonate',
          description: 'Kế toán chỉ có SALES:view, không được impersonate cổng khách hàng (SALES:update)',
        },
        {
          method: 'post',
          path: '/api/sales/analytics/push-reminder',
          payload: { userId: 2, customerName: 'Khach hang Matrix 01', message: 'Test reminder' },
          description: 'Kế toán chỉ có SALES:view, không được gửi push reminder (SALES:update)',
        },
        {
          method: 'post',
          path: '/api/purchasing/801/status',
          payload: { status: 'DELIVERED' },
          description: 'Kế toán chỉ có PURCHASE:view, không được đổi trạng thái đơn mua hàng (PURCHASE:update, Q14=A)',
        },
        {
          method: 'post',
          path: '/api/inventory/goods-receipt/draft',
          payload: { po_id: 803, items: [] },
          description: 'Kế toán không được tạo phiếu nhập kho nháp (INVENTORY:create)',
        },
        {
          method: 'post',
          path: '/api/inventory/goods-issue',
          payload: { type: 'OUTSOURCING', items: [] },
          description: 'Kế toán không được tạo phiếu xuất kho NPL (INVENTORY:create)',
        },
        {
          method: 'post',
          path: '/api/projects/from-so/601',
          description: 'Kế toán không được tạo dự án từ đơn bán hàng (PROJECTS:create, Q12=A)',
        },
      ],
      enforceRiskWrites: [],
    },
    {
      roleName: 'Nhân sự',
      userId: 7,
      username: 'user_hr',
      groupId: 7,
      mainApis: [
        '/api/hr/employees',
        '/api/hr/attendances',
        '/api/hr/leaves',
        '/api/hr/shifts',
        '/api/hr/assets',
        '/api/hr/payslips',
        '/api/hr/trainings',
        '/api/hr/balance/401',
        '/api/hr/me/reviews',
        '/api/hr/recruitment/jobs',
        '/api/hr/recruitment/candidates',
        '/api/hr/recruitment/interviews',
        '/api/hr/review-questions',
        '/api/hr/review-campaigns',
        '/api/system/dashboard/stats',
        '/api/tasks',
        '/api/auth/me',
        '/api/notifications',
        '/api/announcements/user/active',
        '/api/discussions',
        // Bổ sung các API màn hình chính của nhóm Nhân sự (ENFORCE-TEST1)
        '/api/system/company',
        '/api/hr/me',
        '/api/hr/me/assets',
        '/api/hr/me/attendances',
        '/api/hr/me/balance',
        '/api/hr/me/leaves',
        '/api/hr/me/payslips',
      ],
      deniedApis: [
        '/api/sales',
        '/api/purchasing',
        '/api/inventory/stocks',
        '/api/planning',
        '/api/finance/transactions',
        '/api/users/groups',
        '/api/upload/list',
        // Khoá hành vi các module không thuộc quyền Nhân sự (ENFORCE-TEST1)
        '/api/projects',
        '/api/materials',
        '/api/categories',
        '/api/qc',
      ],
      lookupApis: [
        '/api/lookups/users',
        '/api/lookups/employees',
        '/api/lookups/user-groups',
      ],
      enforceRisks: [],
      allowedWrites: [
        {
          method: 'post',
          path: '/api/hr/shifts',
          payload: { name: 'Ca sang NS W01', start_time: '08:00', end_time: '12:00' },
          description: 'Nhân sự tạo ca làm việc mới',
        },
        {
          method: 'put',
          path: '/api/hr/shifts/1',
          payload: { name: 'Ca sang NS W01 Updated' },
          description: 'Nhân sự cập nhật thông tin ca làm việc 1',
        },
        {
          method: 'post',
          path: '/api/hr/employees',
          payload: { full_name: 'Nhan vien NS W01', base_salary: 11000000, is_active: true },
          description: 'Nhân sự tạo hồ sơ nhân viên mới',
        },
        {
          method: 'put',
          path: '/api/hr/employees/401',
          payload: { full_name: 'Nhan vien Matrix HR Cap Nhat NS' },
          description: 'Nhân sự cập nhật hồ sơ nhân viên 401',
        },
        {
          method: 'post',
          path: '/api/hr/attendances',
          payload: { employee_id: 401, date: '2026-12-01', status: 'PRESENT' },
          description: 'Nhân sự ghi nhận chấm công',
        },
        {
          method: 'post',
          path: '/api/hr/leaves',
          payload: { employee_id: 401, start_date: '2026-12-05', end_date: '2026-12-06', reason: 'Nghi phep NS W01' },
          description: 'Nhân sự tạo đơn xin nghỉ phép',
        },
        {
          method: 'post',
          path: '/api/hr/entitlements',
          payload: { employee_id: 401, year: 2026, annual_days: 12 },
          description: 'Nhân sự cấp phép năm cho nhân viên',
        },
      ],
      deniedWrites: [
        {
          method: 'post',
          path: '/api/sales',
          payload: { customer_id: 201, order_code: 'SO-NS-DENIED' },
          description: 'Nhân sự không được phép tạo đơn bán hàng (SALES:create)',
        },
        {
          method: 'post',
          path: '/api/purchasing',
          payload: { supplier_id: 301, po_code: 'PO-NS-DENIED' },
          description: 'Nhân sự không được phép tạo đơn mua hàng PO (PURCHASE:create)',
        },
        {
          method: 'post',
          path: '/api/inventory/adjust',
          payload: { type: 'IMPORT', itemType: 'PRODUCT', itemId: 101, warehouse: 'KHO_TONG', quantity: 5 },
          description: 'Nhân sự không có quyền điều chỉnh tồn kho (INVENTORY:create)',
        },
        {
          method: 'post',
          path: '/api/finance/transactions',
          payload: { type: 'EXPENSE', amount: 1000000, description: 'NS chi tien' },
          description: 'Nhân sự không được phép ghi nhận chi phí tài chính (FINANCE:create)',
        },
        {
          method: 'post',
          path: '/api/users/groups',
          payload: { name: 'Nhom do NS tao' },
          description: 'Nhân sự không được phép tạo/sửa nhóm người dùng (USERS:create)',
        },
        {
          method: 'post',
          path: '/api/projects',
          payload: { title: 'Du an NS denied', status: 'ACTIVE' },
          description: 'Nhân sự không được tạo dự án nội bộ (PROJECTS:create)',
        },
        {
          method: 'post',
          path: '/api/upload/materials',
          description: 'Nhân sự không được import nguyên vật liệu (INVENTORY:create | PRODUCT:create)',
        },
        {
          method: 'post',
          path: '/api/upload/products',
          description: 'Nhân sự không được import sản phẩm (PRODUCT:create)',
        },
      ],
      enforceRiskWrites: [],
    },
  ];

  describe('Table-driven Role Matrix Verification at ENFORCE', () => {
    for (const testRole of MATRIX_TEST_ROLES) {
      describe(`Nhóm [${testRole.roleName}]`, () => {
        it(`Nhóm [${testRole.roleName}]: màn hình chính 200 (${testRole.mainApis.length} APIs), module ngoài 403 (${testRole.deniedApis.length} APIs), lookups 200 (${testRole.lookupApis.length} APIs)`, async () => {
          if (!dbAvailable) return;

          const token = jwtService.sign({
            sub: testRole.userId,
            username: testRole.username,
            group_id: testRole.groupId,
            tid: 'tenant_matrix',
          });

          // 1. Gọi danh sách API màn hình chính của module của nhóm -> KHÔNG bị 403 (200 OK)
          for (const endpoint of testRole.mainApis) {
            const res = await request(app.getHttpServer())
              .get(endpoint)
              .set('X-Test-Tenant', 'tenant_matrix')
              .set('Authorization', `Bearer ${token}`);

            if (![200, 204].includes(res.status)) {
              console.error(`[FAIL] Role [${testRole.roleName}] GET ${endpoint} returned ${res.status}:`, res.body);
            }
            expect(res.status).not.toBe(403);
            expect([200, 204]).toContain(res.status);
          }

          // 2. Gọi 1 endpoint đọc đại diện của module không thuộc nhóm -> 403
          for (const endpoint of testRole.deniedApis) {
            const res = await request(app.getHttpServer())
              .get(endpoint)
              .set('X-Test-Tenant', 'tenant_matrix')
              .set('Authorization', `Bearer ${token}`);

            expect(res.status).toBe(403);
          }

          // 3. Gọi /lookups/* -> 200
          for (const lookup of testRole.lookupApis) {
            const res = await request(app.getHttpServer())
              .get(lookup)
              .set('X-Test-Tenant', 'tenant_matrix')
              .set('Authorization', `Bearer ${token}`);

            expect(res.status).toBe(200);
            expect(Array.isArray(res.body)).toBe(true);
          }

          console.log(
            `[RoleMatrix] Nhóm [${testRole.roleName}]: OK - Đã thử ${testRole.mainApis.length} API màn hình chính (0 bị 403), ${testRole.deniedApis.length} API chặn (403), ${testRole.lookupApis.length} API lookup (200)`,
          );
        });

        it(`Nhóm [${testRole.roleName}]: API ghi nghiệp vụ cho phép (${testRole.allowedWrites?.length || 0} APIs != 403), API ghi ngoài nghiệp vụ bị chặn (${testRole.deniedWrites?.length || 0} APIs == 403)`, async () => {
          if (!dbAvailable) return;

          const token = jwtService.sign({
            sub: testRole.userId,
            username: testRole.username,
            group_id: testRole.groupId,
            tid: 'tenant_matrix',
          });

          // 1. Thao tác ghi được phép: kỳ vọng không phải 403 (200, 201, 204 hoặc 400 do payload hợp lệ tối thiểu)
          if (testRole.allowedWrites && testRole.allowedWrites.length > 0) {
            for (const w of testRole.allowedWrites) {
              let reqAgent: request.Test;
              if (w.method === 'post') {
                reqAgent = request(app.getHttpServer()).post(w.path);
              } else if (w.method === 'put') {
                reqAgent = request(app.getHttpServer()).put(w.path);
              } else if (w.method === 'delete') {
                reqAgent = request(app.getHttpServer()).delete(w.path);
              } else {
                reqAgent = request(app.getHttpServer()).patch(w.path);
              }

              reqAgent = reqAgent
                .set('X-Test-Tenant', 'tenant_matrix')
                .set('Authorization', `Bearer ${token}`);

              if (w.payload !== undefined) {
                reqAgent = reqAgent.send(w.payload);
              }

              const res = await reqAgent;
              const acceptable = w.acceptableStatuses || [200, 201, 204, 400, 404, 422];
              if (res.status === 403 || !acceptable.includes(res.status)) {
                console.error(
                  `[FAIL ALLOWED WRITE] Role [${testRole.roleName}] ${w.method.toUpperCase()} ${w.path} returned ${res.status}:`,
                  res.body,
                );
              }
              expect(res.status).not.toBe(403);
              expect(acceptable).toContain(res.status);
            }
          }

          // 2. Thao tác ghi ngoài nghiệp vụ: kỳ vọng đúng 403 Forbidden
          if (testRole.deniedWrites && testRole.deniedWrites.length > 0) {
            for (const w of testRole.deniedWrites) {
              let reqAgent: request.Test;
              if (w.method === 'post') {
                reqAgent = request(app.getHttpServer()).post(w.path);
              } else if (w.method === 'put') {
                reqAgent = request(app.getHttpServer()).put(w.path);
              } else if (w.method === 'delete') {
                reqAgent = request(app.getHttpServer()).delete(w.path);
              } else {
                reqAgent = request(app.getHttpServer()).patch(w.path);
              }

              reqAgent = reqAgent
                .set('X-Test-Tenant', 'tenant_matrix')
                .set('Authorization', `Bearer ${token}`);

              if (w.payload !== undefined) {
                reqAgent = reqAgent.send(w.payload);
              }

              const res = await reqAgent;
              if (res.status !== 403) {
                console.error(
                  `[FAIL DENIED WRITE] Role [${testRole.roleName}] ${w.method.toUpperCase()} ${w.path} expected 403 but got ${res.status}:`,
                  res.body,
                );
              }
              expect(res.status).toBe(403);
            }
          }

          console.log(
            `[RoleMatrix-Write] Nhóm [${testRole.roleName}]: OK - ${testRole.allowedWrites?.length || 0} API ghi cho phép (0 bị 403), ${testRole.deniedWrites?.length || 0} API ghi bị chặn (403)`,
          );
        });

        // ENFORCE-RISK (GET): Các API đọc sẽ 403 nhưng là thao tác chính của màn hình (chờ Owner/ENFORCE-FIX1 xử lý)
        if (testRole.enforceRisks && testRole.enforceRisks.length > 0) {
          for (const risk of testRole.enforceRisks) {
            it.todo(`ENFORCE-RISK: ${risk} — chờ Owner/ENFORCE-FIX1`);
          }
        }

        // ENFORCE-RISK (WRITE): Các thao tác ghi cần cho nghiệp vụ nhưng nhóm mẫu thiếu quyền
        if (testRole.enforceRiskWrites && testRole.enforceRiskWrites.length > 0) {
          for (const risk of testRole.enforceRiskWrites) {
            it.todo(`// ENFORCE-RISK: ${risk} — chờ Owner/ENFORCE-FIX1`);
          }
        }
      });
    }

    it('admin thuộc nhóm Quản trị (đủ quyền) gọi mọi endpoint ở ENFORCE -> 200', async () => {
      if (!dbAvailable) return;

      const tokenAdmin = jwtService.sign({
        sub: 8,
        username: 'admin',
        group_id: 1,
        tid: 'tenant_matrix',
      });

      const endpoints = [
        '/api/sales',
        '/api/customers',
        '/api/purchasing',
        '/api/inventory/stocks',
        '/api/planning',
        '/api/finance/transactions',
        '/api/hr/employees',
        '/api/users',
        '/api/users/groups',
      ];

      for (const ep of endpoints) {
        const res = await request(app.getHttpServer())
          .get(ep)
          .set('X-Test-Tenant', 'tenant_matrix')
          .set('Authorization', `Bearer ${tokenAdmin}`);

        expect(res.status).toBe(200);
      }
    });

    describe('Cost Price Visibility Verification at ENFORCE (P12b2-r3)', () => {
      it('user nhóm Kinh doanh (view_cost_price = false) gọi GET /products -> không có khoá cost_price, profit_margin', async () => {
        if (!dbAvailable) return;

        const token = jwtService.sign({
          sub: 2,
          username: 'user_sales',
          group_id: 2,
          tid: 'tenant_matrix',
        });

        const res = await request(app.getHttpServer())
          .get('/api/products')
          .set('X-Test-Tenant', 'tenant_matrix')
          .set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(200);
        expect(Array.isArray(res.body)).toBe(true);
        expect(res.body.length).toBeGreaterThan(0);
        for (const prod of res.body) {
          expect(prod).not.toHaveProperty('cost_price');
          expect(prod).not.toHaveProperty('profit_margin');
          expect('cost_price' in prod).toBe(false);
          expect('profit_margin' in prod).toBe(false);
        }

        const resOne = await request(app.getHttpServer())
          .get('/api/products/101')
          .set('X-Test-Tenant', 'tenant_matrix')
          .set('Authorization', `Bearer ${token}`);

        expect(resOne.status).toBe(200);
        expect(resOne.body).not.toHaveProperty('cost_price');
        expect(resOne.body).not.toHaveProperty('profit_margin');
        expect('cost_price' in resOne.body).toBe(false);
        expect('profit_margin' in resOne.body).toBe(false);
      });

      it('user nhóm Kế toán (có view_cost_price = true) gọi GET /products -> có khoá cost_price, profit_margin', async () => {
        if (!dbAvailable) return;

        const token = jwtService.sign({
          sub: 6,
          username: 'user_accounting',
          group_id: 6,
          tid: 'tenant_matrix',
        });

        const res = await request(app.getHttpServer())
          .get('/api/products')
          .set('X-Test-Tenant', 'tenant_matrix')
          .set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(200);
        expect(Array.isArray(res.body)).toBe(true);
        expect(res.body.length).toBeGreaterThan(0);
        const prod = res.body.find((p: any) => p.id === 101);
        expect(prod).toBeDefined();
        expect(prod).toHaveProperty('cost_price');
        expect(prod).toHaveProperty('profit_margin');
        expect('cost_price' in prod).toBe(true);
        expect('profit_margin' in prod).toBe(true);
        expect(prod.cost_price).toBeDefined();
        expect(prod.profit_margin).toBeDefined();

        const resOne = await request(app.getHttpServer())
          .get('/api/products/101')
          .set('X-Test-Tenant', 'tenant_matrix')
          .set('Authorization', `Bearer ${token}`);

        expect(resOne.status).toBe(200);
        expect(resOne.body).toHaveProperty('cost_price');
        expect(resOne.body).toHaveProperty('profit_margin');
        expect('cost_price' in resOne.body).toBe(true);
        expect('profit_margin' in resOne.body).toBe(true);
        expect(resOne.body.cost_price).toBeDefined();
        expect(resOne.body.profit_margin).toBeDefined();
      });

      it('user nhóm Kho (view_cost_price = false) gọi GET /products -> 200 nhưng không có cost_price, profit_margin', async () => {
        if (!dbAvailable) return;

        const token = jwtService.sign({
          sub: 3,
          username: 'user_warehouse',
          group_id: 3,
          tid: 'tenant_matrix',
        });

        const res = await request(app.getHttpServer())
          .get('/api/products')
          .set('X-Test-Tenant', 'tenant_matrix')
          .set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(200);
        expect(Array.isArray(res.body)).toBe(true);
        expect(res.body.length).toBeGreaterThan(0);
        for (const prod of res.body) {
          expect(prod).not.toHaveProperty('cost_price');
          expect(prod).not.toHaveProperty('profit_margin');
          expect('cost_price' in prod).toBe(false);
          expect('profit_margin' in prod).toBe(false);
        }
      });

      it('user nhóm Kho gọi GET /materials -> 200 nhưng không có cost_per_unit, cost_price', async () => {
        if (!dbAvailable) return;

        const token = jwtService.sign({
          sub: 3,
          username: 'user_warehouse',
          group_id: 3,
          tid: 'tenant_matrix',
        });

        const res = await request(app.getHttpServer())
          .get('/api/materials')
          .set('X-Test-Tenant', 'tenant_matrix')
          .set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(200);
        expect(Array.isArray(res.body)).toBe(true);
        expect(res.body.length).toBeGreaterThan(0);
        for (const mat of res.body) {
          expect(mat).not.toHaveProperty('cost_per_unit');
          expect(mat).not.toHaveProperty('cost_price');
          expect('cost_per_unit' in mat).toBe(false);
          expect('cost_price' in mat).toBe(false);
        }
      });

      it('user nhóm Mua hàng (PURCHASE:can_view = true) gọi GET /materials -> 200 và có cost_per_unit', async () => {
        if (!dbAvailable) return;

        const token = jwtService.sign({
          sub: 4,
          username: 'user_purchasing',
          group_id: 4,
          tid: 'tenant_matrix',
        });

        const res = await request(app.getHttpServer())
          .get('/api/materials')
          .set('X-Test-Tenant', 'tenant_matrix')
          .set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(200);
        expect(Array.isArray(res.body)).toBe(true);
        expect(res.body.length).toBeGreaterThan(0);
        const mat = res.body.find((m: any) => m.id === 901);
        expect(mat).toBeDefined();
        expect(mat).toHaveProperty('cost_per_unit');
        expect('cost_per_unit' in mat).toBe(true);
        expect(mat.cost_per_unit).toBeDefined();
      });

      it('user nhóm Mua hàng gọi GET /products -> 200 nhưng KHÔNG có cost_price, profit_margin', async () => {
        if (!dbAvailable) return;

        const token = jwtService.sign({
          sub: 4,
          username: 'user_purchasing',
          group_id: 4,
          tid: 'tenant_matrix',
        });

        const res = await request(app.getHttpServer())
          .get('/api/products')
          .set('X-Test-Tenant', 'tenant_matrix')
          .set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(200);
        expect(Array.isArray(res.body)).toBe(true);
        expect(res.body.length).toBeGreaterThan(0);
        for (const prod of res.body) {
          expect(prod).not.toHaveProperty('cost_price');
          expect(prod).not.toHaveProperty('profit_margin');
          expect('cost_price' in prod).toBe(false);
          expect('profit_margin' in prod).toBe(false);
        }
      });

      it('user nhóm Kinh doanh (view_cost_price = false) gọi GET /sales -> 200 nhưng KHÔNG có total_cost', async () => {
        if (!dbAvailable) return;

        const token = jwtService.sign({
          sub: 2,
          username: 'user_sales',
          group_id: 2,
          tid: 'tenant_matrix',
        });

        const res = await request(app.getHttpServer())
          .get('/api/sales')
          .set('X-Test-Tenant', 'tenant_matrix')
          .set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(200);
        const orders = Array.isArray(res.body) ? res.body : res.body.data;
        expect(Array.isArray(orders)).toBe(true);
        expect(orders.length).toBeGreaterThan(0);
        for (const order of orders) {
          expect(order).not.toHaveProperty('total_cost');
          expect('total_cost' in order).toBe(false);
        }

        const resOne = await request(app.getHttpServer())
          .get('/api/sales/601')
          .set('X-Test-Tenant', 'tenant_matrix')
          .set('Authorization', `Bearer ${token}`);

        expect(resOne.status).toBe(200);
        expect(resOne.body).not.toHaveProperty('total_cost');
        expect('total_cost' in resOne.body).toBe(false);
      });

      it('user nhóm Kế toán (view_cost_price = true) gọi GET /products và GET /sales -> 200 và có đầy đủ cost_price, total_cost', async () => {
        if (!dbAvailable) return;

        const token = jwtService.sign({
          sub: 6,
          username: 'user_accounting',
          group_id: 6,
          tid: 'tenant_matrix',
        });

        const resProd = await request(app.getHttpServer())
          .get('/api/products')
          .set('X-Test-Tenant', 'tenant_matrix')
          .set('Authorization', `Bearer ${token}`);

        expect(resProd.status).toBe(200);
        expect(Array.isArray(resProd.body)).toBe(true);
        const prod = resProd.body.find((p: any) => p.id === 101);
        expect(prod).toBeDefined();
        expect(prod).toHaveProperty('cost_price');
        expect('cost_price' in prod).toBe(true);

        const resSales = await request(app.getHttpServer())
          .get('/api/sales/601')
          .set('X-Test-Tenant', 'tenant_matrix')
          .set('Authorization', `Bearer ${token}`);

        expect(resSales.status).toBe(200);
        expect(resSales.body).toHaveProperty('total_cost');
        expect('total_cost' in resSales.body).toBe(true);
      });

      it('admin thuộc nhóm Quản trị (view_cost_price) gọi GET /products, GET /materials, GET /sales -> có đầy đủ giá vốn', async () => {
        if (!dbAvailable) return;

        const token = jwtService.sign({
          sub: 8,
          username: 'admin',
          group_id: 1,
          tid: 'tenant_matrix',
        });

        const resProd = await request(app.getHttpServer())
          .get('/api/products')
          .set('X-Test-Tenant', 'tenant_matrix')
          .set('Authorization', `Bearer ${token}`);

        expect(resProd.status).toBe(200);
        const prod = resProd.body.find((p: any) => p.id === 101);
        expect(prod).toBeDefined();
        expect(prod).toHaveProperty('cost_price');
        expect('cost_price' in prod).toBe(true);

        const resMat = await request(app.getHttpServer())
          .get('/api/materials')
          .set('X-Test-Tenant', 'tenant_matrix')
          .set('Authorization', `Bearer ${token}`);

        expect(resMat.status).toBe(200);
        const mat = resMat.body.find((m: any) => m.id === 901);
        expect(mat).toBeDefined();
        expect(mat).toHaveProperty('cost_per_unit');
        expect('cost_per_unit' in mat).toBe(true);

        const resSale = await request(app.getHttpServer())
          .get('/api/sales/601')
          .set('X-Test-Tenant', 'tenant_matrix')
          .set('Authorization', `Bearer ${token}`);

        expect(resSale.status).toBe(200);
        expect(resSale.body).toHaveProperty('total_cost');
        expect('total_cost' in resSale.body).toBe(true);
      });

      it('Write protection: user Kho có quyền update sản phẩm nhưng không có view_cost_price gửi PUT /products/101 -> DB cost_price không đổi', async () => {
        if (!dbAvailable) return;

        // Đảm bảo product 101 có cost_price = 70000 trước khi test write protection
        // (tránh trường hợp route calculate-cost trong bảng test trước đó tính lại thành 0 do fixture không có BOM)
        await adminDs.query(
          `UPDATE "tenant_matrix"."products" SET "cost_price" = 70000, "profit_margin" = 30.00 WHERE "id" = 101`,
        );

        // Cấp quyền PRODUCT:can_update cho group 3 (Kho), nhưng view_cost_price = false
        await adminDs.query(
          `DELETE FROM "tenant_matrix"."group_permissions" WHERE "group_id" = 3 AND "module_code" = 'PRODUCT'`,
        );
        await adminDs.query(
          `INSERT INTO "tenant_matrix"."group_permissions" ("group_id", "module_code", "can_view", "can_create", "can_update", "can_delete", "view_cost_price")
           VALUES (3, 'PRODUCT', true, false, true, false, false)`,
        );
        permCacheService.clearAll();

        const token = jwtService.sign({
          sub: 3,
          username: 'user_warehouse',
          group_id: 3,
          tid: 'tenant_matrix',
        });

        // Gửi PUT với cost_price sửa đổi và tên mới
        const res = await request(app.getHttpServer())
          .put('/api/products/101')
          .set('X-Test-Tenant', 'tenant_matrix')
          .set('Authorization', `Bearer ${token}`)
          .send({
            name: 'San pham Matrix Updated by Warehouse',
            cost_price: 999999,
            profit_margin: 99,
          });

        expect(res.status).toBe(200);

        // Kiểm tra trực tiếp trong DB: cost_price vẫn là 70000, profit_margin vẫn là 30.00
        const rows = await adminDs.query(
          `SELECT "name", "cost_price", "profit_margin" FROM "tenant_matrix"."products" WHERE "id" = 101`,
        );
        expect(rows.length).toBe(1);
        expect(rows[0].name).toBe('San pham Matrix Updated by Warehouse');
        expect(Number(rows[0].cost_price)).toBe(70000);
        expect(Number(rows[0].profit_margin)).toBe(30);
      });

      it('P12b3-r2 Mục 2: Kho và Mua hàng gọi GET /purchasing -> không có cost_price/profit_margin trong items[].product, không có total_cost trong pfo.sales_order; Mua hàng có items[].material.cost_per_unit', async () => {
        if (!dbAvailable) return;

        // 1. Mua hàng gọi GET /purchasing
        const tokenPurchasing = jwtService.sign({
          sub: 4,
          username: 'user_purchasing',
          group_id: 4,
          tid: 'tenant_matrix',
        });

        const resPurchasing = await request(app.getHttpServer())
          .get('/api/purchasing')
          .set('X-Test-Tenant', 'tenant_matrix')
          .set('Authorization', `Bearer ${tokenPurchasing}`);

        expect(resPurchasing.status).toBe(200);
        const posMuaHang = Array.isArray(resPurchasing.body) ? resPurchasing.body : resPurchasing.body.data;
        expect(Array.isArray(posMuaHang)).toBe(true);
        const po801MuaHang = posMuaHang.find((p: any) => p.id === 801);
        expect(po801MuaHang).toBeDefined();

        // Kiểm tra items.product: cost_price và profit_margin phải bị ẩn
        const itemProdMH = po801MuaHang.items.find((i: any) => i.product_id === 101);
        expect(itemProdMH).toBeDefined();
        expect(itemProdMH.product).toBeDefined();
        expect(itemProdMH.product).not.toHaveProperty('cost_price');
        expect(itemProdMH.product).not.toHaveProperty('profit_margin');
        expect('cost_price' in itemProdMH.product).toBe(false);
        expect('profit_margin' in itemProdMH.product).toBe(false);

        // Mua hàng phải thấy items.material.cost_per_unit
        const itemMatMH = po801MuaHang.items.find((i: any) => i.material_id === 901);
        expect(itemMatMH).toBeDefined();
        expect(itemMatMH.material).toBeDefined();
        expect(itemMatMH.material).toHaveProperty('cost_per_unit');
        expect('cost_per_unit' in itemMatMH.material).toBe(true);

        // Kiểm tra pfo.sales_order: total_cost phải bị ẩn
        expect(po801MuaHang.pfo).toBeDefined();
        expect(po801MuaHang.pfo.sales_order).toBeDefined();
        expect(po801MuaHang.pfo.sales_order).not.toHaveProperty('total_cost');
        expect('total_cost' in po801MuaHang.pfo.sales_order).toBe(false);

        // 2. Kho gọi GET /purchasing (khi được cấp quyền xem PO nhưng view_cost_price = false)
        await adminDs.query(
          `DELETE FROM "tenant_matrix"."group_permissions" WHERE "group_id" = 3 AND "module_code" = 'PURCHASE'`,
        );
        await adminDs.query(
          `INSERT INTO "tenant_matrix"."group_permissions" ("group_id", "module_code", "can_view", "can_create", "can_update", "can_delete", "view_cost_price")
           VALUES (3, 'PURCHASE', true, false, false, false, false)`,
        );
        permCacheService.clearAll();

        const tokenWarehouse = jwtService.sign({
          sub: 3,
          username: 'user_warehouse',
          group_id: 3,
          tid: 'tenant_matrix',
        });

        const resWarehouse = await request(app.getHttpServer())
          .get('/api/purchasing')
          .set('X-Test-Tenant', 'tenant_matrix')
          .set('Authorization', `Bearer ${tokenWarehouse}`);

        expect(resWarehouse.status).toBe(200);
        const posWarehouse = Array.isArray(resWarehouse.body) ? resWarehouse.body : resWarehouse.body.data;
        const po801Warehouse = posWarehouse.find((p: any) => p.id === 801);
        expect(po801Warehouse).toBeDefined();

        const itemProdWH = po801Warehouse.items.find((i: any) => i.product_id === 101);
        expect(itemProdWH.product).not.toHaveProperty('cost_price');
        expect(itemProdWH.product).not.toHaveProperty('profit_margin');
        expect('cost_price' in itemProdWH.product).toBe(false);
        expect('profit_margin' in itemProdWH.product).toBe(false);

        expect(po801Warehouse.pfo.sales_order).not.toHaveProperty('total_cost');
        expect('total_cost' in po801Warehouse.pfo.sales_order).toBe(false);
      });

      it('P12b3-r2 Mục 3: Mua hàng gọi route PFO có cả dòng NVL và dòng thành phẩm -> dòng NVL có unit_price, dòng thành phẩm không có', async () => {
        if (!dbAvailable) return;

        const tokenPurchasing = jwtService.sign({
          sub: 4,
          username: 'user_purchasing',
          group_id: 4,
          tid: 'tenant_matrix',
        });

        const res = await request(app.getHttpServer())
          .get('/api/planning/pfo/701')
          .set('X-Test-Tenant', 'tenant_matrix')
          .set('Authorization', `Bearer ${tokenPurchasing}`);

        expect(res.status).toBe(200);
        expect(res.body).toBeDefined();
        const reqs = res.body.material_requirements;
        expect(Array.isArray(reqs)).toBe(true);
        expect(reqs.length).toBeGreaterThanOrEqual(2);

        // Dòng NVL: có unit_price
        const nvlReq = reqs.find((r: any) => r.material_id === 901);
        expect(nvlReq).toBeDefined();
        expect(nvlReq).toHaveProperty('unit_price');
        expect('unit_price' in nvlReq).toBe(true);
        expect(Number(nvlReq.unit_price)).toBe(50000);

        // Dòng thành phẩm: KHÔNG có unit_price
        const prodReq = reqs.find((r: any) => r.product_id === 101);
        expect(prodReq).toBeDefined();
        expect(prodReq).not.toHaveProperty('unit_price');
        expect('unit_price' in prodReq).toBe(false);
      });
    });
  });
});
