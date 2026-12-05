import { DataSource, Like } from 'typeorm';
import { quoteSchemaIdentifier, TenantContext } from '../../../common/tenancy/tenant-context';
import { installTenantConnectionHook } from '../../../common/tenancy/tenant-connection.hook';
import { Transaction } from '../../../finance/transaction.entity';
import { Product } from '../../../products/product.entity';
import { SalesDelivery } from '../../../sales/sales-delivery.entity';
import { SalesOrder, SalesOrderStatus } from '../../../sales/sales-order.entity';
import { buildDataSourceOptions } from '../../data-source';
import { parseScenarioOptions, runScenarios } from '../demo-scenarios';
import { withScenarioServices } from '../demo-scenarios/application';
import { DEMO_WAREHOUSE, OPENING_QUANTITY, productSku } from '../demo-scenarios/fixtures';
import { salesScenarios } from '../demo-scenarios/sales';

describe('Demo scenarios on an isolated Postgres schema', () => {
  jest.setTimeout(120_000);
  const schema = `tenant_scn_${process.pid}_${Date.now()}`;
  const quotedSchema = quoteSchemaIdentifier(schema);
  const options = parseScenarioOptions(['--tenant', schema, '--allow-non-demo']);
  let admin: DataSource;
  let createdSchema = false;

  beforeAll(async () => {
    admin = await new DataSource(buildDataSourceOptions(process.env, {
      entities: [], migrations: [], synchronize: false, migrationsRun: false,
    })).initialize();
    await admin.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp" SCHEMA public');
    await admin.query(`CREATE SCHEMA ${quotedSchema}`);
    createdSchema = true;

    const migrations = await new DataSource(buildDataSourceOptions(process.env, {
      schema, synchronize: false, migrationsRun: false,
      extra: { options: `-c search_path=${schema},public` },
    })).initialize();
    try {
      installTenantConnectionHook(migrations);
      await TenantContext.run(options.tenant, () => migrations.runMigrations());
    } finally {
      await migrations.destroy();
    }
  });

  afterAll(async () => {
    if (!admin?.isInitialized) return;
    try {
      if (createdSchema) await admin.query(`DROP SCHEMA ${quotedSchema} CASCADE`);
    } finally {
      await admin.destroy();
    }
  });

  it('posts deliveries and receipts through services and skips the second run', async () => {
    const report = await runScenarios(options, salesScenarios, withScenarioServices);
    expect(report).toEqual([
      expect.objectContaining({ code: 'S01', status: 'created' }),
      expect.objectContaining({ code: 'S02', status: 'created' }),
    ]);

    const snapshot = () => TenantContext.run(options.tenant, () => withScenarioServices(async ctx => {
      const { manager, inventory, sales } = ctx;
      const orders = manager.getRepository(SalesOrder);
      const s01 = await orders.findOneByOrFail({ order_code: 'DEMO-S01-SO' });
      const s02 = await orders.findOneByOrFail({ order_code: 'DEMO-S02-SO' });
      expect(s01.status).toBe(SalesOrderStatus.COMPLETED);
      expect(s02.status).toBe(SalesOrderStatus.DELIVERED);
      expect((await sales.getPaymentSummary(s01.order_code)).remaining_amount).toBe(0);
      expect((await sales.getPaymentSummary(s02.order_code)).remaining_amount).toBe(500_000);

      for (const [number, exported] of [[1, 4], [2, 6], [3, 4]]) {
        const product = await manager.getRepository(Product).findOneByOrFail({ sku: productSku(number) });
        expect(await inventory.getStockQuantity('PRODUCT', product.id, DEMO_WAREHOUSE))
          .toBe(OPENING_QUANTITY - exported);
      }
      return {
        orders: await orders.countBy({ order_code: Like('DEMO-S%') }),
        deliveries: await manager.getRepository(SalesDelivery).countBy({ code: Like('DEMO-S%') }),
        payments: await manager.getRepository(Transaction).countBy({
          reference_type: 'SALES', reference_code: Like('DEMO-S%'),
        }),
      };
    }));

    const first = await snapshot();
    expect(first).toEqual({ orders: 2, deliveries: 3, payments: 2 });
    expect(await runScenarios(options, salesScenarios, withScenarioServices)).toEqual([
      expect.objectContaining({ code: 'S01', status: 'skipped' }),
      expect.objectContaining({ code: 'S02', status: 'skipped' }),
    ]);
    expect(await snapshot()).toEqual(first);
  });
});
