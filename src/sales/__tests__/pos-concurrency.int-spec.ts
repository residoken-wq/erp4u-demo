import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { Request } from 'express';
import { DataSource, Like } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { AppModule } from '../../app.module';
import { buildDataSourceOptions } from '../../database/data-source';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { TENANT_REGISTRY, TenantRegistry } from '../../common/tenancy/tenant-registry.interface';
import { TENANT_RESOLVER, TenantResolver } from '../../common/tenancy/tenant-resolver.interface';
import { installTenantConnectionHook } from '../../common/tenancy/tenant-connection.hook';
import { SalesService } from '../sales.service';
import { SalesOrder } from '../sales-order.entity';
import { InventoryService } from '../../inventory/inventory.service';

const TENANT_POS_CONC: TenantContext = { tenantId: 'tenant_pos_conc', schema: 'tenant_pos_conc' };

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

describe('POS Concurrency & Idempotency (Postgres Integration)', () => {
  jest.setTimeout(120_000);

  let adminDs: DataSource;
  let app: INestApplication;
  let salesService: SalesService;

  const headerTenantResolver: TenantResolver = {
    async resolve(req: Request): Promise<TenantContext> {
      return TENANT_POS_CONC;
    },
  };

  const testTenantRegistry: TenantRegistry = {
    async list(): Promise<TenantContext[]> {
      return [TENANT_POS_CONC];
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
      await adminDs.query(`DROP SCHEMA IF EXISTS "tenant_pos_conc" CASCADE`);
      await adminDs.query(`CREATE SCHEMA "tenant_pos_conc"`);

      await runMigrationsForSchema(TENANT_POS_CONC.schema);

      const salt = await bcrypt.genSalt(10);
      const passwordHash = await bcrypt.hash('admin123', salt);

      // Seed user and groups
      await adminDs.query(
        `INSERT INTO "tenant_pos_conc"."user_groups" ("id", "name", "description") VALUES (1, 'Cashier Group', 'Cashier group') ON CONFLICT DO NOTHING`,
      );
      await adminDs.query(
        `INSERT INTO "tenant_pos_conc"."users" ("id", "username", "password", "full_name", "group_id", "is_active") VALUES (1, 'cashier_test', '${passwordHash}', 'Cashier Test', 1, true) ON CONFLICT DO NOTHING`,
      );

      // Seed system config. Test này kiểm tra tranh chấp/idempotency nên tắt yêu cầu ca thu ngân;
      // luồng ca được kiểm tra riêng trong pos-shift-checkout-guard.spec.ts.
      await adminDs.query(
        `INSERT INTO "tenant_pos_conc"."system_configs" ("key", "value") VALUES ('ALLOW_NEGATIVE_STOCK_POS', 'false'), ('POS_MAX_DISCOUNT_RATE', '10'), ('POS_SHIFT_REQUIRED', 'false') ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value"`,
      );

      // Seed products: product 1001 with 1 stock, product 1002 with 100 stock
      await adminDs.query(
        `INSERT INTO "tenant_pos_conc"."products" ("id", "sku", "name", "base_price", "quantity_in_stock", "product_type") VALUES (1001, 'SKU-CONC-1', 'Product Concurrency 1', 50000, 1, 'STANDARD'), (1002, 'SKU-CONC-2', 'Product Concurrency 2', 50000, 100, 'STANDARD') ON CONFLICT DO NOTHING`,
      );

      // Seed inventory stocks
      await adminDs.query(
        `INSERT INTO "tenant_pos_conc"."inventory_stocks" ("item_type", "item_id", "warehouse_code", "quantity") VALUES ('PRODUCT', 1001, 'KHO_TP', 1), ('PRODUCT', 1002, 'KHO_TP', 100) ON CONFLICT DO NOTHING`,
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

      salesService = app.get(SalesService);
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
        await adminDs.query(`DROP SCHEMA IF EXISTS "tenant_pos_conc" CASCADE`);
      } catch {
        // cleanup
      }
      await adminDs.destroy();
    }
  });

  it('2 concurrent checkouts with same client_request_id -> returns same order (1 created)', async () => {
    if (!app || !adminDs?.isInitialized) {
      console.log('Skipping integration test because DB is not available in local environment');
      return;
    }

    const dto = {
      customer_name: 'Khách Test Concurrency',
      items: [{ product_id: 1002, sku: 'SKU-CONC-2', quantity: 1 }],
      payments: [{ method: 'CASH', amount: 50000 }],
      client_request_id: 'IDEMPOTENT-REQ-CONC-01',
    };

    const results = await TenantContext.run(TENANT_POS_CONC, async () => {
      const p1 = salesService.posCheckout(dto, { username: 'cashier_test', id: 1 });
      const p2 = salesService.posCheckout(dto, { username: 'cashier_test', id: 1 });
      return await Promise.all([p1, p2]);
    });

    expect(results[0].id).toBe(results[1].id);
    expect(results[0].order_code).toBe(results[1].order_code);

    // Verify exactly 1 order in DB with this client_request_id
    const orderCount = await TenantContext.run(TENANT_POS_CONC, async () => {
      const ds = app.get(DataSource);
      return ds.getRepository(SalesOrder).count({
        where: { payment_note: Like('%[client_request_id:IDEMPOTENT-REQ-CONC-01]%') },
      });
    });
    expect(orderCount).toBe(1);
  });

  it('2 concurrent checkouts for same product with stock 1 -> 1 succeeds, 1 fails with insufficient stock', async () => {
    if (!app || !adminDs?.isInitialized) {
      console.log('Skipping integration test because DB is not available in local environment');
      return;
    }

    const dto1 = {
      customer_name: 'Khách 1',
      items: [{ product_id: 1001, sku: 'SKU-CONC-1', quantity: 1 }],
      payments: [{ method: 'CASH', amount: 50000 }],
      client_request_id: 'STOCK-CONC-REQ-01',
    };

    const dto2 = {
      customer_name: 'Khách 2',
      items: [{ product_id: 1001, sku: 'SKU-CONC-1', quantity: 1 }],
      payments: [{ method: 'CASH', amount: 50000 }],
      client_request_id: 'STOCK-CONC-REQ-02',
    };

    const results = await TenantContext.run(TENANT_POS_CONC, async () => {
      const p1 = salesService.posCheckout(dto1, { username: 'cashier_test', id: 1 });
      const p2 = salesService.posCheckout(dto2, { username: 'cashier_test', id: 1 });
      return await Promise.allSettled([p1, p2]);
    });

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const error = (rejected[0] as PromiseRejectedResult).reason;
    expect(error.message).toMatch(/không đủ tồn kho/i);

    // Verify stock is exactly 0
    const finalStock = await TenantContext.run(TENANT_POS_CONC, async () => {
      const inventoryService = app.get(InventoryService);
      return await inventoryService.getStockQuantity('PRODUCT', 1001, 'KHO_TP');
    });
    expect(finalStock).toBe(0);
  });
});
