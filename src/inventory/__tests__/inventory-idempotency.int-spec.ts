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
import { InventoryService } from '../inventory.service';
import { StockHistory } from '../stock-history.entity';
import { INVENTORY_RESET_LOCK_NAMESPACE } from '../../common/advisory-lock-keys';

const TENANT_IDEM_INV: TenantContext = { tenantId: 'tenant_idem_inv', schema: 'tenant_idem_inv' };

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

describe('Inventory Idempotency & Reset Lock (Postgres Integration)', () => {
  jest.setTimeout(120_000);

  let adminDs: DataSource;
  let app: INestApplication;
  let inventoryService: InventoryService;

  const headerTenantResolver: TenantResolver = {
    async resolve(_req: Request): Promise<TenantContext> {
      return TENANT_IDEM_INV;
    },
  };

  const testTenantRegistry: TenantRegistry = {
    async list(): Promise<TenantContext[]> {
      return [TENANT_IDEM_INV];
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
      await adminDs.query(`DROP SCHEMA IF EXISTS "tenant_idem_inv" CASCADE`);
      await adminDs.query(`CREATE SCHEMA "tenant_idem_inv"`);

      await runMigrationsForSchema(TENANT_IDEM_INV.schema);

      await adminDs.query(
        `INSERT INTO "tenant_idem_inv"."warehouses" ("code", "name", "type", "allowed_types", "is_system", "is_active") VALUES ` +
          `('KHO_TP', 'Kho Thành Phẩm', 'FINISHED_GOODS', '["PRODUCT"]'::jsonb, true, true), ` +
          `('KHO_BTP', 'Kho Bán Thành Phẩm', 'SEMI_FINISHED', '["PRODUCT"]'::jsonb, true, true), ` +
          `('KHO_LOI', 'Kho Hàng Lỗi', 'DEFECTIVE', '["PRODUCT"]'::jsonb, true, true) ` +
          `ON CONFLICT ("code") DO NOTHING`,
      );
      await adminDs.query(
        `INSERT INTO "tenant_idem_inv"."products" ("id", "sku", "name", "base_price", "quantity_in_stock", "product_type") VALUES ` +
          `(10, 'SP-IDEM-M', 'Sản phẩm Demo Idem', 100000, 10, 'STANDARD'), ` +
          `(11, 'SP-IDEM-L', 'Sản phẩm Demo Idem', 100000, 0, 'STANDARD') ` +
          `ON CONFLICT DO NOTHING`,
      );
      await adminDs.query(
        `INSERT INTO "tenant_idem_inv"."inventory_stocks" ("item_type", "item_id", "warehouse_code", "quantity") VALUES ` +
          `('PRODUCT', 10, 'KHO_TP', 10), ` +
          `('PRODUCT', 10, 'KHO_BTP', 5) ` +
          `ON CONFLICT DO NOTHING`,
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

      inventoryService = app.get(InventoryService);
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
        await adminDs.query(`DROP SCHEMA IF EXISTS "tenant_idem_inv" CASCADE`);
      } catch {
        // cleanup
      }
      await adminDs.destroy();
    }
  });

  it('adjust, transfer, and convertBtp with duplicate client_request_id mutate stock only once and reject conflicts with 409', async () => {
    if (!app || !adminDs?.isInitialized) {
      console.log('Skipping integration test because DB is not available in local environment');
      return;
    }

    const [adj1, adj2] = await TenantContext.run(TENANT_IDEM_INV, async () =>
      Promise.all([
        inventoryService.adjustStock('IMPORT', 'PRODUCT', 10, 4, 'INT-ADJ', 'Nhập test', 'KHO_TP', 'tester', undefined, 'INT-INV-ADJ-01'),
        inventoryService.adjustStock('IMPORT', 'PRODUCT', 10, 4, 'INT-ADJ', 'Nhập test', 'KHO_TP', 'tester', undefined, 'INT-INV-ADJ-01'),
      ]),
    );
    expect(adj1.id).toBe(adj2.id);

    const [tr1, tr2] = await TenantContext.run(TENANT_IDEM_INV, async () =>
      Promise.all([
        inventoryService.transferStock('PRODUCT', 10, 3, 'KHO_TP', 'KHO_LOI', 'Chuyển lỗi', 'tester', 'INT-INV-XFER-01'),
        inventoryService.transferStock('PRODUCT', 10, 3, 'KHO_TP', 'KHO_LOI', 'Chuyển lỗi', 'tester', 'INT-INV-XFER-01'),
      ]),
    );
    expect(tr1).toEqual(tr2);

    const [btp1, btp2] = await TenantContext.run(TENANT_IDEM_INV, async () =>
      Promise.all([
        inventoryService.convertBtp('SP-IDEM-M', 'SP-IDEM-L', 2, 'tester', 'INT-INV-BTP-01'),
        inventoryService.convertBtp('SP-IDEM-M', 'SP-IDEM-L', 2, 'tester', 'INT-INV-BTP-01'),
      ]),
    );
    expect(btp1).toEqual(btp2);

    await TenantContext.run(TENANT_IDEM_INV, async () => {
      const ds = app.get(DataSource);
      expect(await ds.getRepository(StockHistory).count({ where: { client_request_id: 'INT-INV-ADJ-01' } })).toBe(1);
      expect(await ds.getRepository(StockHistory).count({ where: { client_request_id: 'INT-INV-XFER-01' } })).toBe(1);
      expect(await ds.getRepository(StockHistory).count({ where: { client_request_id: 'INT-INV-BTP-01' } })).toBe(1);

      const stocks = await ds.query(
        `SELECT "warehouse_code", "item_id", "quantity" FROM "inventory_stocks" WHERE "item_type" = 'PRODUCT'`,
      );
      const qtyOf = (wh: string, id: number) =>
        Number(stocks.find((r: any) => r.warehouse_code === wh && Number(r.item_id) === id)?.quantity ?? 0);

      expect(qtyOf('KHO_TP', 10)).toBe(11); // 10 + 4 - 3
      expect(qtyOf('KHO_LOI', 10)).toBe(3);
      expect(qtyOf('KHO_BTP', 10)).toBe(3); // 5 - 2
      expect(qtyOf('KHO_BTP', 11)).toBe(2);

      await expect(
        inventoryService.adjustStock('IMPORT', 'PRODUCT', 10, 99, 'INT-ADJ', 'Nhập test', 'KHO_TP', 'tester', undefined, 'INT-INV-ADJ-01'),
      ).rejects.toThrow(ConflictException);
    });
  });

  it('concurrent resetAllStocks returns 409 when reset advisory lock is already held in schema', async () => {
    if (!app || !adminDs?.isInitialized) {
      console.log('Skipping integration test because DB is not available in local environment');
      return;
    }

    const ds = app.get(DataSource);
    const holder = ds.createQueryRunner();
    await holder.connect();
    await holder.startTransaction();
    try {
      await holder.query(`SET LOCAL search_path TO "${TENANT_IDEM_INV.schema}", public`);
      await holder.query(
        "SELECT pg_advisory_xact_lock($1::int4, hashtext(current_schema() || ':' || $2))",
        [INVENTORY_RESET_LOCK_NAMESPACE, 'reset_all_stocks'],
      );

      await expect(
        TenantContext.run(TENANT_IDEM_INV, () => inventoryService.resetAllStocks()),
      ).rejects.toThrow(ConflictException);

      // Stock was NOT wiped while lock was held
      const countBefore = await TenantContext.run(TENANT_IDEM_INV, () =>
        ds.getRepository(StockHistory).count(),
      );
      expect(countBefore).toBeGreaterThan(0);
    } finally {
      await holder.rollbackTransaction();
      await holder.release();
    }

    // Once lock is released, resetAllStocks succeeds
    const resetRes = await TenantContext.run(TENANT_IDEM_INV, () =>
      inventoryService.resetAllStocks(),
    );
    expect(resetRes).toEqual({ message: 'Đã reset toàn bộ tồn kho về 0' });
  });
});
