import { ConflictException, INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { Request } from 'express';
import { DataSource } from 'typeorm';
import { AppModule } from '../../app.module';
import { buildDataSourceOptions } from '../../database/data-source';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { TENANT_REGISTRY, TenantRegistry } from '../../common/tenancy/tenant-registry.interface';
import { TENANT_RESOLVER, TenantResolver } from '../../common/tenancy/tenant-resolver.interface';
import { installTenantConnectionHook } from '../../common/tenancy/tenant-connection.hook';
import { stopBackgroundJobs } from '../../test-utils/stop-background-jobs';
import { FinanceService } from '../finance.service';
import { Transaction } from '../transaction.entity';

const TENANT_IDEM_PAY: TenantContext = { tenantId: 'tenant_idem_pay', schema: 'tenant_idem_pay' };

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

describe('Finance Payment Idempotency (Postgres Integration)', () => {
  jest.setTimeout(120_000);

  let adminDs: DataSource;
  let app: INestApplication;
  let financeService: FinanceService;

  const headerTenantResolver: TenantResolver = {
    async resolve(_req: Request): Promise<TenantContext> {
      return TENANT_IDEM_PAY;
    },
  };

  const testTenantRegistry: TenantRegistry = {
    async list(): Promise<TenantContext[]> {
      return [TENANT_IDEM_PAY];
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

      await adminDs.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp" SCHEMA public`);
      await adminDs.query(`DROP SCHEMA IF EXISTS "tenant_idem_pay" CASCADE`);
      await adminDs.query(`CREATE SCHEMA "tenant_idem_pay"`);

      await runMigrationsForSchema(TENANT_IDEM_PAY.schema);

      await adminDs.query(
        `INSERT INTO "tenant_idem_pay"."cash_accounts" ("id", "code", "name", "type", "is_system", "is_active", "is_default", "initial_balance") ` +
          `VALUES (10, 'CASH_IDEM', 'Quỹ Test Idem', 'CASH', false, true, false, 10000000) ON CONFLICT DO NOTHING`,
      );
      await adminDs.query(
        `INSERT INTO "tenant_idem_pay"."suppliers" ("id", "code", "name", "debt") ` +
          `VALUES (10, 'NCC-IDEM-01', 'NCC Demo 01', 500000) ON CONFLICT DO NOTHING`,
      );
      await adminDs.query(
        `INSERT INTO "tenant_idem_pay"."sales_orders" ("id", "order_code", "customer_name", "status", "total_amount", "paid_amount", "payment_status") ` +
          `VALUES (10, 'SO-IDEM-001', 'Khách hàng Demo 01', 'SO_PENDING', 500000, 0, 'UNPAID') ON CONFLICT DO NOTHING`,
      );
      await adminDs.query(
        `INSERT INTO "tenant_idem_pay"."purchase_orders" ("id", "po_code", "supplier_id", "status", "type", "total_amount", "paid_amount") ` +
          `VALUES (10, 'PO-IDEM-001', 10, 'ORDERED', 'MATERIAL', 300000, 0), (11, 'PO-IDEM-002', 10, 'ORDERED', 'MATERIAL', 200000, 0) ON CONFLICT DO NOTHING`,
      );
      await adminDs.query(
        `INSERT INTO "tenant_idem_pay"."goods_receipts" ("code", "po_id", "status", "payable_amount") ` +
          `VALUES ('PNK-IDEM-01', 10, 'COMPLETED', 300000), ('PNK-IDEM-02', 11, 'COMPLETED', 200000)`,
      );

      const moduleFixture: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(TENANT_RESOLVER)
        .useValue(headerTenantResolver)
        .overrideProvider(TENANT_REGISTRY)
        .useValue(testTenantRegistry)
        .compile();

      app = moduleFixture.createNestApplication();
      await app.init();
      stopBackgroundJobs(app);

      financeService = app.get(FinanceService);
    } catch (err: any) {
      console.warn('Skipping DB integration test setup (no local postgres):', err.message);
    }
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (adminDs?.isInitialized) {
      try {
        await adminDs.query(`DROP SCHEMA IF EXISTS "tenant_idem_pay" CASCADE`);
      } catch {
        // cleanup
      }
      await adminDs.destroy();
    }
  });

  it('concurrent SO receipt requests with same client_request_id create only 1 transaction and reject conflicting reuse', async () => {
    if (!app || !adminDs?.isInitialized) {
      console.log('Skipping integration test because DB is not available in local environment');
      return;
    }

    const today = new Date().toISOString().slice(0, 10);
    const payload = {
      refCode: 'SO-IDEM-001',
      amount: 200000,
      date: today,
      note: 'Thu SO trùng khóa',
      customerName: 'Khách hàng Demo 01',
      cash_account_id: 10,
      status: 'COMPLETED',
      client_request_id: 'INT-SO-PAY-01',
    };

    const [r1, r2] = await TenantContext.run(TENANT_IDEM_PAY, async () =>
      Promise.all([
        financeService.createPayment(payload),
        financeService.createPayment(payload),
      ]),
    );

    expect(r1.id).toBe(r2.id);

    await TenantContext.run(TENANT_IDEM_PAY, async () => {
      const ds = app.get(DataSource);
      const count = await ds.getRepository(Transaction).count({
        where: { client_request_id: 'INT-SO-PAY-01' },
      });
      expect(count).toBe(1);

      const soRows = await ds.query(`SELECT "paid_amount" FROM "sales_orders" WHERE "order_code" = $1`, ['SO-IDEM-001']);
      expect(Number(soRows[0]?.paid_amount)).toBe(200000);

      await expect(
        financeService.createPayment({ ...payload, amount: 250000 }),
      ).rejects.toThrow(ConflictException);
    });
  });

  it('duplicate PO payment and bulk PO payment with same client_request_id create only 1 transaction and adjust PO/debt once', async () => {
    if (!app || !adminDs?.isInitialized) {
      console.log('Skipping integration test because DB is not available in local environment');
      return;
    }

    const today = new Date().toISOString().slice(0, 10);
    const singlePayload = {
      poCode: 'PO-IDEM-001',
      amount: 300000,
      date: today,
      note: 'Chi PO lẻ trùng khóa',
      cash_account_id: 10,
      client_request_id: 'INT-PO-PAY-01',
    };

    const [p1, p2] = await TenantContext.run(TENANT_IDEM_PAY, async () =>
      Promise.all([
        financeService.createPOPayment(singlePayload),
        financeService.createPOPayment(singlePayload),
      ]),
    );
    expect(p1.id).toBe(p2.id);

    const bulkPayload = {
      supplier_id: 10,
      partnerName: 'NCC Demo 01',
      po_ids: [11],
      amount: 150000,
      date: today,
      note: 'Chi PO hàng loạt trùng khóa',
      cash_account_id: 10,
      allocations: [{ po_id: 11, poCode: 'PO-IDEM-002', amount: 150000 }],
      client_request_id: 'INT-BULK-PO-01',
    };

    const b1 = await TenantContext.run(TENANT_IDEM_PAY, () => financeService.createBulkPoPayment(bulkPayload));
    const b2 = await TenantContext.run(TENANT_IDEM_PAY, () => financeService.createBulkPoPayment(bulkPayload));
    expect(b1.id).toBe(b2.id);

    await TenantContext.run(TENANT_IDEM_PAY, async () => {
      const ds = app.get(DataSource);
      expect(await ds.getRepository(Transaction).count({ where: { client_request_id: 'INT-PO-PAY-01' } })).toBe(1);
      expect(await ds.getRepository(Transaction).count({ where: { client_request_id: 'INT-BULK-PO-01' } })).toBe(1);

      const po1Rows = await ds.query(`SELECT "paid_amount" FROM "purchase_orders" WHERE "id" = $1`, [10]);
      const po2Rows = await ds.query(`SELECT "paid_amount" FROM "purchase_orders" WHERE "id" = $1`, [11]);
      const supplierRows = await ds.query(`SELECT "debt" FROM "suppliers" WHERE "id" = $1`, [10]);
      expect(Number(po1Rows[0]?.paid_amount)).toBe(300000);
      expect(Number(po2Rows[0]?.paid_amount)).toBe(150000);
      expect(Number(supplierRows[0]?.debt)).toBe(50000);

      await expect(
        financeService.createBulkPoPayment({ ...bulkPayload, amount: 160000, allocations: [{ po_id: 11, poCode: 'PO-IDEM-002', amount: 160000 }] }),
      ).rejects.toThrow(ConflictException);
    });
  });
});
