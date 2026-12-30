import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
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
import {
  TENANT_REGISTRY,
  TenantRegistry,
} from '../../common/tenancy/tenant-registry.interface';
import {
  TENANT_RESOLVER,
  TenantResolver,
} from '../../common/tenancy/tenant-resolver.interface';
import { installTenantConnectionHook } from '../../common/tenancy/tenant-connection.hook';
import { DEFAULT_GROUP_TEMPLATES } from '../default-group-templates';
import { SalesService } from '../../sales/sales.service';

const TENANT_SCHEMA = 'tenant_enforce_flows_' + randomUUID().replace(/-/g, '').slice(0, 12);
const TENANT_FLOWS: TenantContext = {
  tenantId: TENANT_SCHEMA,
  schema: TENANT_SCHEMA,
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

describe('RBAC ENFORCE Cross-Role Business Flows (Integration - ENFORCE-FLOW1)', () => {
  jest.setTimeout(180_000);

  let adminDs: DataSource;
  let app: INestApplication;
  let jwtService: JwtService;
  let dbAvailable = false;

  const headerTenantResolver: TenantResolver = {
    async resolve(req: Request): Promise<TenantContext> {
      const headerVal = req.headers['x-test-tenant'];
      const raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
      if (raw === TENANT_SCHEMA) return TENANT_FLOWS;
      return DEFAULT_TENANT_CONTEXT;
    },
  };

  const testTenantRegistry: TenantRegistry = {
    async list(): Promise<TenantContext[]> {
      return [TENANT_FLOWS];
    },
  };

  // Seeded users mapped to DEFAULT_GROUP_TEMPLATES (1..7)
  const USERS = {
    ADMIN: { id: 1, username: 'user_admin', groupId: 1, name: 'Quản trị viên' },
    SALES: { id: 2, username: 'user_sales', groupId: 2, name: 'Nhân viên kinh doanh' },
    WAREHOUSE: { id: 3, username: 'user_warehouse', groupId: 3, name: 'Thủ kho' },
    PURCHASING: { id: 4, username: 'user_purchasing', groupId: 4, name: 'Nhân viên mua hàng' },
    PRODUCTION: { id: 5, username: 'user_production', groupId: 5, name: 'Quản đốc sản xuất' },
    ACCOUNTING: { id: 6, username: 'user_accounting', groupId: 6, name: 'Kế toán viên' },
    HR: { id: 7, username: 'user_hr', groupId: 7, name: 'Chuyên viên nhân sự' },
  } as const;

  function signToken(user: { id: number; username: string; groupId: number }): string {
    return jwtService.sign({
      sub: user.id,
      username: user.username,
      group_id: user.groupId,
      tid: TENANT_SCHEMA,
    });
  }

  function authedRequest(
    user: { id: number; username: string; groupId: number },
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
  ) {
    return request(app.getHttpServer())
      [method](path)
      .set('X-Test-Tenant', TENANT_SCHEMA)
      .set('Authorization', `Bearer ${signToken(user)}`);
  }

  async function adminGet(path: string) {
    const res = await authedRequest(USERS.ADMIN, 'get', path).expect(200);
    return res.body;
  }

  function requireRows(rows: unknown): any[] {
    expect(Array.isArray(rows)).toBe(true);
    return rows as any[];
  }

  function requireId(value: unknown): number {
    const id = Number(value);
    expect(Number.isInteger(id) && id > 0).toBe(true);
    return id;
  }

  async function paymentSnapshot(refCode: string, cashAccountId: number, date: string) {
    const transactions = requireRows(await adminGet(`/api/finance/history/${refCode}`));
    const ledger = await adminGet(
      `/api/finance/cash-accounts/ledger?accountId=${cashAccountId}&month=${date.slice(0, 7)}`,
    );
    const account = requireRows(ledger.accounts).find(
      (row) => Number(row.account_id) === cashAccountId,
    );
    expect(account).toBeDefined();
    const balance = Number(account.closing_balance ?? NaN);
    expect(Number.isFinite(balance)).toBe(true);
    return { transactionCount: transactions.length, balance };
  }

  async function completionSnapshot(id: number) {
    const preview = await adminGet(`/api/production/orders/${id}/completion-preview`);
    expect(Number(preview.order?.id)).toBe(id);
    return {
      order: preview.order,
      draftReceipts: requireRows(preview.draft_goods_receipts),
      completedReceipts: requireRows(preview.existing_completed_receipts),
      stockImports: requireRows(preview.existing_order_stock_imports),
    };
  }

  async function expectConfirmedSalesOrder(id: number, confirmation: any) {
    expect(confirmation.confirmed_at).toBeTruthy();
    expect(Number(confirmation.confirmed_by_id)).toBe(USERS.SALES.id);
    const order = await adminGet(`/api/sales/${id}`);
    expect(order.status).toBe('SO_CONFIRMED');
    expect(order.confirmed_at).toBe(confirmation.confirmed_at);
    expect(Number(order.confirmed_by_id)).toBe(USERS.SALES.id);
  }

  async function getStockQuantity(
    warehouseCode: string,
    itemType: 'PRODUCT' | 'MATERIAL',
    itemId: number,
  ): Promise<number> {
    const stocks = requireRows(await adminGet('/api/inventory/stocks'));
    const match = stocks.find(
      (s: any) =>
        s.warehouse_code === warehouseCode &&
        s.item_type === itemType &&
        Number(s.item_id) === Number(itemId),
    );
    if (!match) {
      throw new Error(`Missing inventory stock row for ${warehouseCode}/${itemType}/${itemId}`);
    }
    const quantity = Number(match.quantity ?? NaN);
    expect(Number.isFinite(quantity)).toBe(true);
    return quantity;
  }

  async function getDefaultCashAccountId(): Promise<number> {
    const res = await authedRequest(USERS.ACCOUNTING, 'get', '/api/lookups/cash-accounts');
    expect(res.status).toBe(200);
    const list = Array.isArray(res.body) ? res.body : [];
    const preferred = list.find((a: any) => a.is_default) || list[0];
    expect(preferred).toBeDefined();
    return requireId(preferred.id);
  }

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
    await adminDs.query(`DROP SCHEMA IF EXISTS "${TENANT_SCHEMA}" CASCADE`);
    await adminDs.query(`CREATE SCHEMA "${TENANT_SCHEMA}"`);

    await runMigrationsForSchema(TENANT_FLOWS.schema);

    // Force ENFORCE mode
    await adminDs.query(
      `INSERT INTO "${TENANT_SCHEMA}"."system_configs" ("key", "value", "description") VALUES
       ('RBAC_MODE', 'ENFORCE', 'RBAC')
       ON CONFLICT ("key") DO UPDATE SET "value" = 'ENFORCE'`,
    );

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash('secret123', salt);

    // Seed the 7 default group templates and exact permissions
    for (let i = 0; i < DEFAULT_GROUP_TEMPLATES.length; i++) {
      const t = DEFAULT_GROUP_TEMPLATES[i];
      const groupId = i + 1;
      await adminDs.query(
        `INSERT INTO "${TENANT_SCHEMA}"."user_groups" ("id", "name", "description") VALUES ($1, $2, $3)`,
        [groupId, t.name, t.description],
      );

      for (const p of t.permissions) {
        await adminDs.query(
          `INSERT INTO "${TENANT_SCHEMA}"."group_permissions"
           ("group_id", "module_code", "can_view", "can_create", "can_update", "can_delete", "view_cost_price")
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            groupId,
            p.module_code,
            !!p.can_view,
            !!p.can_create,
            !!p.can_update,
            !!p.can_delete,
            !!p.view_cost_price,
          ],
        );
      }
    }

    for (const u of Object.values(USERS)) {
      await adminDs.query(
        `INSERT INTO "${TENANT_SCHEMA}"."users" ("id", "username", "password", "full_name", "group_id", "is_active")
         VALUES ($1, $2, $3, $4, $5, true)`,
        [u.id, u.username, passwordHash, u.name, u.groupId],
      );
    }

    await adminDs.query(
      `INSERT INTO "${TENANT_SCHEMA}"."employees" ("id", "user_id", "full_name", "base_salary", "is_active") VALUES
       (401, 7, 'Nhan vien Flow HR', 15000000, true),
       (402, 1, 'Quan tri vien Flow', 20000000, true),
       (403, 2, 'Nhan vien Kinh doanh Flow', 12000000, true),
       (404, 3, 'Thu kho Flow', 10000000, true),
       (405, 4, 'Nhan vien Mua hang Flow', 11000000, true),
       (406, 5, 'Quan doc San xuat Flow', 14000000, true),
       (407, 6, 'Ke toan vien Flow', 13000000, true)
       ON CONFLICT DO NOTHING`,
    );

    // Master fixtures:
    // - Product 101 (SKU-FLOW1-01) for Sales -> Delivery -> Payment
    // - Product 102 (SKU-FLOW3-01) + BOM with Material 902 (NVL-FLOW3-01) for Production
    // - Supplier 301 + Material 901 (NVL-FLOW2-01) for Purchasing -> Goods Receipt -> Supplier Payment
    await adminDs.query(
      `INSERT INTO "${TENANT_SCHEMA}"."products" ("id", "sku", "name", "unit", "base_price", "cost_price", "profit_margin", "is_active") VALUES
       (101, 'SKU-FLOW1-01', 'San pham Ban hang Test 01', 'cai', 100000, 70000, 30.00, true),
       (102, 'SKU-FLOW3-01', 'San pham San xuat Test 01', 'cai', 200000, 120000, 40.00, true)
       ON CONFLICT DO NOTHING`,
    );

    await adminDs.query(
      `INSERT INTO "${TENANT_SCHEMA}"."materials" ("id", "code", "name", "unit", "cost_per_unit", "cost_price") VALUES
       (901, 'NVL-FLOW2-01', 'Vat lieu Mua hang Test 01', 'm', 50000, 50000),
       (902, 'NVL-FLOW3-01', 'Vat lieu San xuat Test 01', 'm', 30000, 30000)
       ON CONFLICT DO NOTHING`,
    );

    await adminDs.query(
      `INSERT INTO "${TENANT_SCHEMA}"."product_bom" ("id", "product_id", "material_id", "quantity", "waste_percent") VALUES
       (1, 102, 902, 2, 0)
       ON CONFLICT DO NOTHING`,
    );

    await adminDs.query(
      `INSERT INTO "${TENANT_SCHEMA}"."suppliers" ("id", "uuid", "code", "name", "type", "debt") VALUES
       (301, 'c1000000-0000-0000-0000-000000000301', 'NCC-FLOW2-01', 'Nha cung cap Test 01', 'MATERIAL', 0)
       ON CONFLICT DO NOTHING`,
    );

    // Initial stock:
    // - KHO_TP has 50 units of Product 101 (so Sales Delivery can export 5 units)
    // - KHO_NPL has 30 units of Material 902 (so Production Goods Issue can export 10 units)
    // - Material 901 and Product 102 start with stock rows for the receipt and completion checks.
    await adminDs.query(
      `INSERT INTO "${TENANT_SCHEMA}"."inventory_stocks" ("id", "item_type", "item_id", "warehouse_code", "quantity") VALUES
       (1, 'PRODUCT', 101, 'KHO_TP', 50),
       (2, 'MATERIAL', 902, 'KHO_NPL', 30),
       (3, 'MATERIAL', 901, 'KHO_NPL', 10),
       (4, 'PRODUCT', 102, 'KHO_TP', 10)
       ON CONFLICT DO NOTHING`,
    );

    const seededTablesWithSerial = [
      'user_groups',
      'users',
      'employees',
      'products',
      'materials',
      'product_bom',
      'suppliers',
      'inventory_stocks',
    ];
    for (const tbl of seededTablesWithSerial) {
      await adminDs.query(
        `SELECT setval(pg_get_serial_sequence('"${TENANT_SCHEMA}"."${tbl}"', 'id'), (SELECT COALESCE(MAX(id), 1) FROM "${TENANT_SCHEMA}"."${tbl}"))`,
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

    const salesService = moduleRef.get(SalesService);
    jest.spyOn(salesService, 'issueVatInvoice').mockResolvedValue({ success: true, message: 'Demo' });
    jest.spyOn(salesService, 'sendVatInvoiceEmail').mockResolvedValue({ success: true, message: 'Demo' });
    jest.spyOn(salesService, 'deleteDraftVatInvoice').mockResolvedValue({ success: true, message: 'Demo', data: [] });

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();

    jwtService = moduleRef.get(JwtService);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (app) {
      await app.close();
    }
    if (adminDs && adminDs.isInitialized) {
      await adminDs.query(`DROP SCHEMA IF EXISTS "${TENANT_SCHEMA}" CASCADE`);
      await adminDs.destroy();
    }
  });

  // =========================================================================
  // CHUỖI 1: BÁN HÀNG -> GIAO -> THU TIỀN
  // =========================================================================
  describe('Chuỗi 1: Bán hàng -> Giao hàng -> Thu tiền', () => {
    // Task mục 4: Kho được giao "tạo/xác nhận phiếu giao", nhưng route POST /api/sales/:id/delivery
    // đang gắn @Perm('SALES', 'create') + @RequirePermission('SALES', 'can_create').
    // Nhóm mẫu Kho (DEFAULT_GROUP_TEMPLATES) chỉ có DASHBOARD:view và INVENTORY:all, không có SALES.
    // Không sửa quyền nhóm mẫu theo phạm vi task; đánh dấu todo và ghi câu hỏi Q1 trong status.
    it.todo(
      'GAP Q1: Kho tạo phiếu giao qua POST /api/sales/:id/delivery (bị 403 do @Perm(SALES, create), nhóm Kho không có SALES)',
    );

    it('Bàn giao liên nhóm: Kinh doanh (tạo KH, đơn bán, xác nhận, lập phiếu giao) -> Kho (xác nhận xuất giao) -> Kế toán (thu tiền, kiểm trạng thái & công nợ) + 3 bước vượt vai trò 403', async () => {
      if (!dbAvailable) return;

      const today = new Date().toISOString().split('T')[0];
      const cashAccountId = await getDefaultCashAccountId();
      const stockBefore = await getStockQuantity('KHO_TP', 'PRODUCT', 101);

      // 1. Kinh doanh tạo khách hàng
      const custRes = await authedRequest(USERS.SALES, 'post', '/api/customers').send({
        code: 'KH-TEST-FLOW1',
        name: 'Khách hàng Test 01',
        phone: '0900000001',
        email: 'khach01@example.com',
        address: '123 Đường Demo, Hà Nội',
      });
      expect(custRes.status).toBe(201);
      const customerId = requireId(custRes.body.id);

      // 2. Kinh doanh tạo đơn bán
      const soRes = await authedRequest(USERS.SALES, 'post', '/api/sales').send({
        order_code: 'SO-FLOW1-01',
        customer_id: customerId,
        order_date: today,
        delivery_date: today,
        require_invoice: false,
        items: [
          {
            sku: 'SKU-FLOW1-01',
            quantity: 5,
            unit_price: 100000,
          },
        ],
      });
      expect(soRes.status).toBe(201);
      expect(soRes.body?.status).toBe('SO_PENDING');
      const orderId = requireId(soRes.body.id);
      const orderCode = String(soRes.body.order_code);
      const totalAmount = Number(soRes.body.total_amount);
      expect(totalAmount).toBe(500000);

      // 3. Kinh doanh xác nhận đơn bán
      const confirmSoRes = await authedRequest(
        USERS.SALES,
        'post',
        `/api/sales/${orderId}/confirm`,
      ).send({});
      expect(confirmSoRes.status).toBe(201);
      await expectConfirmedSalesOrder(orderId, confirmSoRes.body);

      // Vượt vai trò 1a: Kho sửa giá bán đơn hàng -> 403 & tổng tiền không đổi
      const khoEditPriceRes = await authedRequest(
        USERS.WAREHOUSE,
        'put',
        `/api/sales/${orderId}`,
      ).send({
        items: [{ sku: 'SKU-FLOW1-01', quantity: 5, unit_price: 1 }],
      });
      expect(khoEditPriceRes.status).toBe(403);

      const orderAfterDeniedEdit = await adminGet(`/api/sales/${orderId}`);
      expect(Number(orderAfterDeniedEdit.total_amount)).toBe(500000);
      const editedLine = requireRows(orderAfterDeniedEdit.items).find(
        (item) => item.sku === 'SKU-FLOW1-01',
      );
      expect(Number(editedLine?.unit_price)).toBe(100000);

      // 4. Lập phiếu giao (tạm do Kinh doanh tạo vì route POST /api/sales/:id/delivery yêu cầu SALES:create; xem GAP Q1)
      // Đồng thời xác minh Kho gọi route này bị 403 và không tạo phiếu giao nào.
      const deliveriesPath = `/api/sales/${orderId}/deliveries`;
      const deliveryCount = requireRows(await adminGet(deliveriesPath)).length;
      const khoCreateDeliveryRes = await authedRequest(
        USERS.WAREHOUSE,
        'post',
        `/api/sales/${orderId}/delivery`,
      ).send({
        code: 'PX-FLOW1-DENIED',
        date: today,
        status: 'PENDING_EXPORT',
        items: [{ sku: 'SKU-FLOW1-01', quantity: 5 }],
      });
      expect(khoCreateDeliveryRes.status).toBe(403);
      expect(requireRows(await adminGet(deliveriesPath))).toHaveLength(deliveryCount);

      const createDeliveryRes = await authedRequest(
        USERS.SALES,
        'post',
        `/api/sales/${orderId}/delivery`,
      ).send({
        code: 'PX-FLOW1-01',
        date: today,
        status: 'PENDING_EXPORT',
        delivery_address: '123 Đường Demo, Hà Nội',
        contact_name: 'Khách hàng Test 01',
        contact_phone: '0900000001',
        items: [{ sku: 'SKU-FLOW1-01', quantity: 5 }],
      });
      expect(createDeliveryRes.status).toBe(201);
      expect(createDeliveryRes.body?.status).toBe('PENDING_EXPORT');
      const deliveryId = requireId(createDeliveryRes.body.id);

      // Vượt vai trò 1b: Kinh doanh tự xác nhận xuất kho phiếu giao -> 403 & tồn kho không đổi
      const getDelivery = async () =>
        requireRows(await adminGet(deliveriesPath)).find((row) => Number(row.id) === deliveryId);
      const deliveryBeforeDeniedConfirm = await getDelivery();
      expect(deliveryBeforeDeniedConfirm?.status).toBe('PENDING_EXPORT');
      const salesConfirmExportRes = await authedRequest(
        USERS.SALES,
        'post',
        `/api/inventory/deliveries/${deliveryId}/confirm`,
      ).send({ warehouse: 'KHO_TP' });
      expect(salesConfirmExportRes.status).toBe(403);
      expect(await getDelivery()).toEqual(deliveryBeforeDeniedConfirm);
      expect(await getStockQuantity('KHO_TP', 'PRODUCT', 101)).toBe(stockBefore);

      // 5. Kho kiểm tra hàng chờ giao & xác nhận phiếu giao
      const pendingDeliveriesRes = await authedRequest(
        USERS.WAREHOUSE,
        'get',
        '/api/inventory/deliveries/pending',
      );
      expect(pendingDeliveriesRes.status).toBe(200);
      expect(
        Array.isArray(pendingDeliveriesRes.body) &&
          pendingDeliveriesRes.body.some((d: any) => Number(d.id) === deliveryId),
      ).toBe(true);

      const confirmDeliveryRes = await authedRequest(
        USERS.WAREHOUSE,
        'post',
        `/api/inventory/deliveries/${deliveryId}/confirm`,
      ).send({ warehouse: 'KHO_TP' });
      expect(confirmDeliveryRes.status).toBe(201);
      expect(confirmDeliveryRes.body?.delivery?.status).toBe('SHIPPED');
      expect(await getStockQuantity('KHO_TP', 'PRODUCT', 101)).toBe(stockBefore - 5);

      // Kinh doanh tạo khoản thu -> luôn chờ kế toán xác nhận & công nợ chưa giảm
      const salesPayRes = await authedRequest(USERS.SALES, 'post', '/api/finance/payment').send({
        refCode: orderCode,
        amount: 500000,
        date: today,
        customerName: 'Khách hàng Test 01',
        cash_account_id: cashAccountId,
        type: 'INCOME',
        status: 'COMPLETED',
        note: 'Thu tiền đơn bán Flow 1',
      });
      expect(salesPayRes.status).toBe(201);
      expect(salesPayRes.body.status).toBe('DRAFT');
      const receiptId = requireId(salesPayRes.body.id);

      // Vượt vai trò 1c: Kinh doanh tự xác nhận khoản thu -> 403
      const salesApproveRes = await authedRequest(
        USERS.SALES,
        'put',
        `/api/finance/transactions/${receiptId}/approve`,
      ).send({ cash_account_id: cashAccountId });
      expect(salesApproveRes.status).toBe(403);

      const summaryBeforePay = await authedRequest(
        USERS.ACCOUNTING,
        'get',
        `/api/sales/${orderCode}/payment-summary`,
      );
      expect(summaryBeforePay.status).toBe(200);
      expect(Number(summaryBeforePay.body.paid_amount)).toBe(0);
      expect(Number(summaryBeforePay.body.remaining_amount)).toBe(500000);

      // Kế toán không tự tạo khoản thu cho đơn bán -> 403
      const accountantCreateRes = await authedRequest(
        USERS.ACCOUNTING,
        'post',
        '/api/finance/payment',
      ).send({
        refCode: orderCode,
        amount: 500000,
        date: today,
        cash_account_id: cashAccountId,
        type: 'INCOME',
        status: 'COMPLETED',
      });
      expect(accountantCreateRes.status).toBe(403);

      // 6. Kế toán xác nhận đã nhận tiền
      const payRes = await authedRequest(
        USERS.ACCOUNTING,
        'put',
        `/api/finance/transactions/${receiptId}/approve`,
      ).send({ cash_account_id: cashAccountId });
      expect(payRes.status).toBe(200);

      // 7. Kiểm trạng thái cuối và công nợ
      const finalSummaryRes = await authedRequest(
        USERS.ACCOUNTING,
        'get',
        `/api/sales/${orderCode}/payment-summary`,
      );
      expect(finalSummaryRes.status).toBe(200);
      expect(Number(finalSummaryRes.body.paid_amount)).toBe(500000);
      expect(Number(finalSummaryRes.body.remaining_amount)).toBe(0);
      expect(finalSummaryRes.body.payment_status).toBe('PAID');

      const finalOrderRes = await authedRequest(
        USERS.ACCOUNTING,
        'get',
        `/api/sales/${orderId}`,
      );
      expect(finalOrderRes.status).toBe(200);
      expect(finalOrderRes.body.status).toBe('DELIVERED');
      expect(finalOrderRes.body.payment_status).toBe('PAID');
      expect(Number(finalOrderRes.body.paid_amount)).toBe(500000);

      const financeHistoryRes = await authedRequest(
        USERS.ACCOUNTING,
        'get',
        `/api/finance/history/${orderCode}`,
      );
      expect(financeHistoryRes.status).toBe(200);
      expect(
        Array.isArray(financeHistoryRes.body) &&
          financeHistoryRes.body.some(
            (tx: any) => tx.type === 'INCOME' && Number(tx.amount) === 500000,
          ),
      ).toBe(true);
    });
  });

  // =========================================================================
  // CHUỖI 2: MUA HÀNG -> NHẬP KHO -> THANH TOÁN NCC
  // =========================================================================
  describe('Chuỗi 2: Mua hàng -> Nhập kho -> Thanh toán NCC', () => {
    it('Bàn giao liên nhóm: Mua hàng (tạo & xác nhận PO) -> Kho (tạo & xác nhận phiếu nhập, kiểm tồn tăng) -> Kế toán (thanh toán NCC, kiểm công nợ) + 3 bước vượt vai trò 403', async () => {
      if (!dbAvailable) return;

      const today = new Date().toISOString().split('T')[0];
      const cashAccountId = await getDefaultCashAccountId();
      const stockBefore = await getStockQuantity('KHO_NPL', 'MATERIAL', 901);

      // Vượt vai trò 2a: Kho tự tạo PO -> 403 & không tạo PO mới
      const deniedPoCode = 'PO-FLOW2-DENIED';
      const getSupplierPos = async () =>
        requireRows(await adminGet('/api/purchasing')).filter(
          (row) => Number(row.supplier_id) === 301 || row.po_code === deniedPoCode,
        );
      const supplierPoCount = (await getSupplierPos()).length;
      const khoCreatePoRes = await authedRequest(
        USERS.WAREHOUSE,
        'post',
        '/api/purchasing',
      ).send({
        po_code: deniedPoCode,
        supplier_id: 301,
        items: [{ material_id: 901, quantity: 10, unit_price: 50000 }],
      });
      expect(khoCreatePoRes.status).toBe(403);
      const supplierPosAfterDenial = await getSupplierPos();
      expect(supplierPosAfterDenial).toHaveLength(supplierPoCount);
      expect(supplierPosAfterDenial.some((row) => row.po_code === deniedPoCode)).toBe(false);

      // 1. Mua hàng tạo PO & xác nhận PO
      const createPoRes = await authedRequest(
        USERS.PURCHASING,
        'post',
        '/api/purchasing',
      ).send({
        po_code: 'PO-FLOW2-01',
        supplier_id: 301,
        note: 'PO nhập NPL Flow 2',
        items: [
          {
            material_id: 901,
            quantity: 20,
            unit_price: 50000,
          },
        ],
      });
      expect(createPoRes.status).toBe(201);
      expect(Number(createPoRes.body?.total_amount)).toBe(1000000);
      const poId = requireId(createPoRes.body.id);
      const poItemId = requireId(createPoRes.body.items[0].id);

      const confirmPoRes = await authedRequest(
        USERS.PURCHASING,
        'post',
        `/api/purchasing/${poId}/status`,
      ).send({ status: 'CONFIRMED' });
      expect(confirmPoRes.status).toBe(200);
      expect(confirmPoRes.body?.status).toBe('CONFIRMED');

      // 2. Kho tạo phiếu nhập nháp
      const draftReceiptRes = await authedRequest(
        USERS.WAREHOUSE,
        'post',
        '/api/inventory/goods-receipt/draft',
      ).send({
        po_id: poId,
        code: 'PNK-FLOW2-01',
        note: 'Nhập kho NPL Flow 2',
        items: [
          {
            material_id: 901,
            po_item_id: poItemId,
            quantity: 20,
          },
        ],
      });
      expect(draftReceiptRes.status).toBe(201);
      const receiptId = requireId(draftReceiptRes.body.id);

      // Vượt vai trò 2b: Mua hàng tự xác nhận nhập kho -> 403 & tồn kho chưa tăng
      const getReceipt = async () =>
        requireRows(await adminGet(`/api/inventory/goods-receipt/po/${poId}`)).find(
          (row) => Number(row.id) === receiptId,
        );
      const receiptBeforeDeniedConfirm = await getReceipt();
      const poBeforeDeniedConfirm = await adminGet(`/api/purchasing/${poId}`);
      expect(receiptBeforeDeniedConfirm?.status).toBe('DRAFT');
      expect(poBeforeDeniedConfirm.status).toBe('CONFIRMED');
      const purchasingConfirmReceiptRes = await authedRequest(
        USERS.PURCHASING,
        'post',
        `/api/inventory/goods-receipt/${receiptId}/confirm`,
      ).send({ actual_receive_date: today });
      expect(purchasingConfirmReceiptRes.status).toBe(403);
      expect(await getReceipt()).toEqual(receiptBeforeDeniedConfirm);
      expect((await adminGet(`/api/purchasing/${poId}`)).status).toBe(poBeforeDeniedConfirm.status);
      expect(await getStockQuantity('KHO_NPL', 'MATERIAL', 901)).toBe(stockBefore);

      // 3. Kho xác nhận nhập kho & kiểm tồn tăng
      const confirmReceiptRes = await authedRequest(
        USERS.WAREHOUSE,
        'post',
        `/api/inventory/goods-receipt/${receiptId}/confirm`,
      ).send({ actual_receive_date: today });
      expect(confirmReceiptRes.status).toBe(201);
      expect(confirmReceiptRes.body?.receipt?.status).toBe('COMPLETED');
      expect(await getStockQuantity('KHO_NPL', 'MATERIAL', 901)).toBe(stockBefore + 20);

      // Vượt vai trò 2c: Mua hàng tự ghi nhận thanh toán NCC -> 403 & paid_amount không đổi
      const paymentBeforeDeniedPurchase = await paymentSnapshot('PO-FLOW2-01', cashAccountId, today);
      const purchasingPayPoRes = await authedRequest(
        USERS.PURCHASING,
        'post',
        '/api/finance/payment/po',
      ).send({
        poCode: 'PO-FLOW2-01',
        client_request_id: 'test-flow2-payment-denied',
        supplier_id: 301,
        amount: 1000000,
        date: today,
        cash_account_id: cashAccountId,
        note: 'Mua hàng trả tiền trái quyền',
      });
      expect(purchasingPayPoRes.status).toBe(403);
      expect(await paymentSnapshot('PO-FLOW2-01', cashAccountId, today)).toEqual(
        paymentBeforeDeniedPurchase,
      );

      const poSummaryBeforePay = await authedRequest(
        USERS.ACCOUNTING,
        'get',
        `/api/purchasing/${poId}/payment-summary`,
      );
      expect(poSummaryBeforePay.status).toBe(200);
      expect(Number(poSummaryBeforePay.body.paid_amount)).toBe(0);
      expect(Number(poSummaryBeforePay.body.remaining_amount)).toBe(1000000);

      // 4. Kế toán thanh toán NCC
      const payPoRes = await authedRequest(
        USERS.ACCOUNTING,
        'post',
        '/api/finance/payment/po',
      ).send({
        poCode: 'PO-FLOW2-01',
        client_request_id: 'test-flow2-payment-approved',
        supplier_id: 301,
        amount: 1000000,
        date: today,
        cash_account_id: cashAccountId,
        note: 'Thanh toán NCC Flow 2',
      });
      expect(payPoRes.status).toBe(201);

      // 5. Kiểm tra công nợ & trạng thái PO cuối
      const poSummaryAfterPay = await authedRequest(
        USERS.ACCOUNTING,
        'get',
        `/api/purchasing/${poId}/payment-summary`,
      );
      expect(poSummaryAfterPay.status).toBe(200);
      expect(Number(poSummaryAfterPay.body.paid_amount)).toBe(1000000);
      expect(Number(poSummaryAfterPay.body.remaining_amount)).toBe(0);

      const poDetailAfterPay = await authedRequest(
        USERS.PURCHASING,
        'get',
        `/api/purchasing/${poId}`,
      );
      expect(poDetailAfterPay.status).toBe(200);
      expect(Number(poDetailAfterPay.body.paid_amount)).toBe(1000000);
      // Thanh toán đủ không tự chuyển trạng thái; PO giữ DELIVERED tới khi người dùng hoàn tất thủ công.
      expect(poDetailAfterPay.body.status).toBe('DELIVERED');
    });
  });

  // =========================================================================
  // CHUỖI 3: SẢN XUẤT (TẠO LỆNH -> XUẤT NPL -> HOÀN TẤT -> TỒN TP TĂNG 1 LẦN)
  // =========================================================================
  describe('Chuỗi 3: Sản xuất từ đơn bán -> Xuất NPL -> Hoàn tất -> Nhập TP đúng 1 lần', () => {
    it('Bàn giao liên nhóm: Kinh doanh (tạo đơn bán) -> Sản xuất (tạo PFO & lệnh SX) -> Kho (xuất NPL) -> Sản xuất (bắt đầu & hoàn tất, tồn TP tăng đúng 1 lần) + 3 bước vượt vai trò 403', async () => {
      if (!dbAvailable) return;

      const today = new Date().toISOString().split('T')[0];
      const nplBefore = await getStockQuantity('KHO_NPL', 'MATERIAL', 902);
      const tpBefore = await getStockQuantity('KHO_TP', 'PRODUCT', 102);

      // 0. Kinh doanh tạo & xác nhận đơn bán cho mặt hàng sản xuất SKU-FLOW3-01
      const custRes = await authedRequest(USERS.SALES, 'post', '/api/customers').send({
        code: 'KH-TEST-FLOW3',
        name: 'Khách hàng Test 03',
        phone: '0900000003',
        email: 'khach03@example.com',
      });
      expect(custRes.status).toBe(201);

      const soRes = await authedRequest(USERS.SALES, 'post', '/api/sales').send({
        order_code: 'SO-FLOW3-01',
        customer_id: requireId(custRes.body.id),
        order_date: today,
        delivery_date: today,
        require_invoice: false,
        items: [{ sku: 'SKU-FLOW3-01', quantity: 5, unit_price: 200000 }],
      });
      expect(soRes.status).toBe(201);
      const soCode = String(soRes.body.order_code);
      const sourceOrderId = requireId(soRes.body.id);

      const confirmSoRes = await authedRequest(
        USERS.SALES,
        'post',
        `/api/sales/${sourceOrderId}/confirm`,
      ).send({});
      expect(confirmSoRes.status).toBe(201);
      await expectConfirmedSalesOrder(sourceOrderId, confirmSoRes.body);

      // Vượt vai trò 3a: Kho tạo kế hoạch SX (PFO) -> 403
      const getSourcePfos = async () =>
        requireRows(await adminGet('/api/planning')).filter(
          (row) => Number(row.sales_order_id) === sourceOrderId || row.code === 'PFO-FLOW3-DENIED',
        );
      const sourcePfoCount = (await getSourcePfos()).length;
      const sourceOrderPath = `/api/sales/${sourceOrderId}`;
      const sourceStatus = (await adminGet(sourceOrderPath)).status;
      const khoGenPfoRes = await authedRequest(
        USERS.WAREHOUSE,
        'post',
        '/api/planning/pfo/generate',
      ).send({
        orderCode: soCode,
        code: 'PFO-FLOW3-DENIED',
      });
      expect(khoGenPfoRes.status).toBe(403);
      expect(await getSourcePfos()).toHaveLength(sourcePfoCount);
      expect((await adminGet(sourceOrderPath)).status).toBe(sourceStatus);

      // 1. Sản xuất tạo PFO và Lệnh sản xuất từ đơn bán
      const genPfoRes = await authedRequest(
        USERS.PRODUCTION,
        'post',
        '/api/planning/pfo/generate',
      ).send({
        orderCode: soCode,
        code: 'PFO-FLOW3-01',
        start_date: today,
        end_date: today,
      });
      expect(genPfoRes.status).toBe(201);
      const pfoId = requireId(genPfoRes.body.id);

      const createOrderRes = await authedRequest(
        USERS.PRODUCTION,
        'post',
        '/api/production/orders',
      ).send({
        code: 'LSX-FLOW3-01',
        product_id: 102,
        quantity: 5,
        pfo_id: pfoId,
        so_code: soCode,
        start_date: today,
        due_date: today,
      });
      expect(createOrderRes.status).toBe(201);
      expect(createOrderRes.body?.status).toBe('PLANNED');
      const prodOrderId = requireId(createOrderRes.body.id);

      // Vượt vai trò 3b: Sản xuất tự tạo phiếu xuất kho NPL -> 403 (chỉ có INVENTORY:view) & tồn NPL không đổi
      const getPfoIssues = async () => {
        const issues = await adminGet(`/api/planning/pfo/${pfoId}/pxks`);
        return [...requireRows(issues.pxk_npl), ...requireRows(issues.pxk_gc)];
      };
      const issuesBeforeDenial = await getPfoIssues();
      const prodCreateGiRes = await authedRequest(
        USERS.PRODUCTION,
        'post',
        '/api/inventory/goods-issue',
      ).send({
        code: 'PXK-FLOW3-DENIED',
        type: 'PRODUCTION',
        pfo_id: pfoId,
        production_order_id: prodOrderId,
        items: [{ material_id: 902, quantity: 10 }],
      });
      expect(prodCreateGiRes.status).toBe(403);
      expect(await getPfoIssues()).toEqual(issuesBeforeDenial);
      expect(await getStockQuantity('KHO_NPL', 'MATERIAL', 902)).toBe(nplBefore);

      // 2. Kho tạo và xác nhận phiếu xuất NPL cho lệnh SX (2 * 5 = 10 đơn vị NVL 902)
      const createGiRes = await authedRequest(
        USERS.WAREHOUSE,
        'post',
        '/api/inventory/goods-issue',
      ).send({
        code: 'PXK-FLOW3-01',
        client_request_id: 'flow3-pxk-01',
        type: 'PRODUCTION',
        pfo_id: pfoId,
        production_order_id: prodOrderId,
        issue_date: today,
        note: 'Xuất NPL cho LSX-FLOW3-01',
        items: [{ material_id: 902, quantity: 10 }],
      });
      expect(createGiRes.status).toBe(201);
      const giId = requireId(createGiRes.body.id);

      const confirmGiRes = await authedRequest(
        USERS.WAREHOUSE,
        'post',
        `/api/inventory/goods-issue/${giId}/confirm`,
      ).send({});
      expect(confirmGiRes.status).toBe(201);
      expect(confirmGiRes.body?.status).toBe('CONFIRMED');
      expect(await getStockQuantity('KHO_NPL', 'MATERIAL', 902)).toBe(nplBefore - 10);

      // 3. Sản xuất bắt đầu lệnh SX -> chuyển IN_PROGRESS và không trừ trùng NPL đã xuất
      const startRes = await authedRequest(
        USERS.PRODUCTION,
        'post',
        `/api/production/orders/${prodOrderId}/start`,
      ).send({});
      expect(startRes.status).toBe(201);
      expect(startRes.body?.status).toBe('IN_PROGRESS');
      expect(await getStockQuantity('KHO_NPL', 'MATERIAL', 902)).toBe(nplBefore - 10);

      // Vượt vai trò 3c: Kho tự hoàn tất lệnh sản xuất -> 403 & tồn thành phẩm chưa tăng
      const beforeDeniedCompletion = await completionSnapshot(prodOrderId);
      expect(beforeDeniedCompletion.order.status).toBe('IN_PROGRESS');
      const khoCompleteRes = await authedRequest(
        USERS.WAREHOUSE,
        'post',
        `/api/production/orders/${prodOrderId}/complete`,
      ).send({ warehouse_code: 'KHO_TP', quantity: 5 });
      expect(khoCompleteRes.status).toBe(403);
      expect(await completionSnapshot(prodOrderId)).toEqual(beforeDeniedCompletion);
      expect(await getStockQuantity('KHO_TP', 'PRODUCT', 102)).toBe(tpBefore);

      // 4. Sản xuất hoàn tất lệnh -> tồn thành phẩm tại KHO_TP tăng đúng 1 lần (+5)
      const completeRes = await authedRequest(
        USERS.PRODUCTION,
        'post',
        `/api/production/orders/${prodOrderId}/complete`,
      ).send({
        warehouse_code: 'KHO_TP',
        quantity: 5,
        note: 'Hoàn tất lệnh sản xuất Flow 3',
      });
      expect(completeRes.status).toBe(201);
      expect(completeRes.body?.status).toBe('COMPLETED');
      expect(await getStockQuantity('KHO_TP', 'PRODUCT', 102)).toBe(tpBefore + 5);

      // Gọi hoàn tất lần 2 -> phải bị từ chối (409) và tồn thành phẩm KHÔNG tăng thêm
      const beforeDuplicateCompletion = await completionSnapshot(prodOrderId);
      expect(beforeDuplicateCompletion.order.status).toBe('COMPLETED');
      const duplicateCompleteRes = await authedRequest(
        USERS.PRODUCTION,
        'post',
        `/api/production/orders/${prodOrderId}/complete`,
      ).send({
        warehouse_code: 'KHO_TP',
        quantity: 5,
      });
      expect(duplicateCompleteRes.status).toBe(409);
      expect(await completionSnapshot(prodOrderId)).toEqual(beforeDuplicateCompletion);
      expect(await getStockQuantity('KHO_TP', 'PRODUCT', 102)).toBe(tpBefore + 5);
    });
  });
});
