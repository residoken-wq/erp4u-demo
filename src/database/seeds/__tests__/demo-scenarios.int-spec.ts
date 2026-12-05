import { DataSource, Like } from 'typeorm';
import { quoteSchemaIdentifier, TenantContext } from '../../../common/tenancy/tenant-context';
import { installTenantConnectionHook } from '../../../common/tenancy/tenant-connection.hook';
import { GoodsIssue, GoodsIssueStatus } from '../../../inventory/entities/goods-issue.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../../../inventory/entities/goods-receipt.entity';
import { StockHistory } from '../../../inventory/stock-history.entity';
import { Material } from '../../../materials/material.entity';
import { PfoQcRecord, QcStage, QcResult } from '../../../planning/pfo-qc-record.entity';
import { ProductionConsumption } from '../../../production/entities/production-consumption.entity';
import { ProductionOrder } from '../../../production/entities/production-order.entity';
import { POStatus, POType, PurchaseOrder } from '../../../purchasing/entities/purchase-order.entity';
import { Transaction } from '../../../finance/transaction.entity';
import { Product } from '../../../products/product.entity';
import { SalesDelivery } from '../../../sales/sales-delivery.entity';
import { SalesOrder, SalesOrderStatus } from '../../../sales/sales-order.entity';
import { buildDataSourceOptions } from '../../data-source';
import { parseScenarioOptions, runScenarios } from '../demo-scenarios';
import { withScenarioServices } from '../demo-scenarios/application';
import { DEMO_WAREHOUSE, OPENING_QUANTITY, productSku } from '../demo-scenarios/fixtures';
import { demoScenarios } from '../demo-scenarios/registry';
import { MATERIAL_WAREHOUSE, productionSku, SEMI_FINISHED_WAREHOUSE } from '../demo-scenarios/supply-fixtures';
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

  it('posts production, subcontracting and two purchase receipts once', async () => {
    const selected = { ...options, only: ['S03', 'S04', 'S05'] };
    const expected = (status: 'created' | 'skipped') =>
      selected.only.map(code => expect.objectContaining({ code, status }));

    expect(await runScenarios(selected, demoScenarios, withScenarioServices)).toEqual(expected('created'));

    const snapshot = () => TenantContext.run(options.tenant, () => withScenarioServices(async ({ manager, inventory }) => {
      const production = await manager.getRepository(ProductionOrder).findOneByOrFail({ code: 'DEMO-S03-LSX' });
      expect(production.status).toBe('COMPLETED');
      expect(Number(production.actual_received_quantity)).toBe(4);
      const quality = await manager.getRepository(PfoQcRecord).findBy({
        pfo_id: production.pfo_id, result: QcResult.PASS,
      });
      expect(quality.map(row => row.qc_stage).sort()).toEqual([QcStage.IN_PROCESS, QcStage.MATERIAL_FIRST_ARTICLE]);
      const consumption = await manager.getRepository(ProductionConsumption).findOneOrFail({
        where: { idempotency_key: 'DEMO-S03-CONSUMPTION' }, relations: ['items'],
      });
      expect(consumption.items.map(line => Number(line.quantity))).toEqual([8]);
      const history = await manager.getRepository(StockHistory).find({
        where: { item_type: 'PRODUCT', item_id: production.product_id, warehouse: DEMO_WAREHOUSE },
        order: { id: 'ASC' },
      });
      expect(history.map(row => [row.type, Math.abs(Number(row.quantity)), Number(row.balance_after)]))
        .toEqual([['IMPORT', 4, 4], ['EXPORT', 4, 0]]);
      expect(await inventory.getStockQuantity('PRODUCT', production.product_id, DEMO_WAREHOUSE)).toBe(0);

      const purchases = manager.getRepository(PurchaseOrder);
      const outsourced = await purchases.findOneByOrFail({ note: 'DEMO-S04', type: POType.OUTSOURCING });
      expect(outsourced.status).toBe(POStatus.DELIVERED);
      const issue = await manager.getRepository(GoodsIssue).findOneByOrFail({ code: 'DEMO-S04-PXK' });
      expect(issue).toMatchObject({ po_id: outsourced.id, status: GoodsIssueStatus.DELIVERED });
      const receipts = manager.getRepository(GoodsReceipt);
      const subcontractReceipt = await receipts.findOneOrFail({
        where: { po_id: outsourced.id, status: GoodsReceiptStatus.COMPLETED }, relations: ['items'],
      });
      expect(subcontractReceipt.items.map(item => Number(item.quantity))).toEqual([3]);
      const product = await manager.getRepository(Product).findOneByOrFail({ sku: productionSku('S04') });
      expect(await inventory.getStockQuantity('PRODUCT', product.id, SEMI_FINISHED_WAREHOUSE)).toBe(0);

      const materialPo = await purchases.findOneByOrFail({ po_code: 'DEMO-S05-PO' });
      expect(materialPo.status).toBe(POStatus.COMPLETED);
      expect(Number(materialPo.paid_amount)).toBe(150_000);
      const materialReceipts = await receipts.find({
        where: { po_id: materialPo.id, status: GoodsReceiptStatus.COMPLETED },
        relations: ['items'], order: { id: 'ASC' },
      });
      expect(materialReceipts.map(receipt => receipt.items.map(item => Number(item.quantity))))
        .toEqual([[4], [6]]);
      const material = await manager.getRepository(Material).findOneByOrFail({ code: 'DEMO-S05-NPL' });
      expect(await inventory.getStockQuantity('MATERIAL', material.id, MATERIAL_WAREHOUSE)).toBe(10);
      const payments = await manager.getRepository(Transaction).findBy({
        reference_type: 'PURCHASE', reference_code: materialPo.po_code, status: 'COMPLETED',
      });
      expect(payments.map(payment => Number(payment.amount))).toEqual([150_000]);
      return {
        production: production.id, subcontractReceipt: subcontractReceipt.id,
        issues: await manager.getRepository(GoodsIssue).countBy({ po_id: outsourced.id }),
        quality: quality.map(row => row.id).sort(), consumption: consumption.id,
        materialReceipts: materialReceipts.map(receipt => receipt.id), payments: payments.map(row => row.id),
      };
    }));

    const first = await snapshot();
    expect(first.issues).toBe(1);
    expect(await runScenarios(selected, demoScenarios, withScenarioServices)).toEqual(expected('skipped'));
    expect(await snapshot()).toEqual(first);
  });
});