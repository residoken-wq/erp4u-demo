import { DataSource } from 'typeorm';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { buildDataSourceOptions } from '../../database/data-source';
import { SuppliersService } from '../../suppliers/suppliers.service';
import { PurchaseOrder, POStatus } from '../entities/purchase-order.entity';
import { PurchaseOrderItem } from '../entities/purchase-order-item.entity';
import { PurchasingService } from '../purchasing.service';

describe('Supplier portal links on Postgres', () => {
  jest.setTimeout(120_000);
  const schema = `supplier_portal_${process.pid}_${Date.now()}`;
  let ds: DataSource;
  let created = false;

  beforeAll(async () => {
    ds = new DataSource(buildDataSourceOptions(process.env, {
      schema, synchronize: false, migrationsRun: false,
      extra: { options: `-c search_path=${schema},public` },
    }));
    await ds.initialize();
    await ds.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp" SCHEMA public');
    await ds.query(`CREATE SCHEMA "${schema}"`);
    created = true;
    await TenantContext.run({ tenantId: schema, schema }, () => ds.runMigrations());
  });

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    try {
      if (created) await ds.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await ds.destroy();
    }
  });

  it('invalidates both previous UUIDs and serializes the last QC attempt', async () => {
    await TenantContext.run({ tenantId: schema, schema }, async () => {
      const suppliers = ds.getRepository('Supplier');
      const orders = ds.getRepository(PurchaseOrder);
      const lines = ds.getRepository(PurchaseOrderItem);
      const purchasing = new PurchasingService(orders, lines, null, null, null, null, null, null);
      const catalog = new SuppliersService(suppliers as any, null, null, null, null);
      const supplier = await suppliers.save(suppliers.create({ code: 'DEMO01', name: 'NCC Demo 01' }));
      const po = await orders.save(orders.create({
        po_code: 'PO-DEMO-01', supplier_id: supplier.id, status: POStatus.ORDERED,
        portal_issued_at: new Date('2020-01-01T00:00:00Z'),
      }));
      const item = await lines.save(lines.create({ purchase_order: po, quantity: 1, unit_price: 1, subtotal: 1 }));
      await purchasing.getByUuid(po.uuid);
      const link = await purchasing.renewPortalLink(po.id);
      expect(link.expires_at).toBeNull();
      await expect(purchasing.getByUuid(po.uuid)).rejects.toMatchObject({ status: 404 });
      const dashboard = await catalog.renewPortalLink(supplier.id);
      await expect(purchasing.getSupplierPortalData(supplier.uuid)).rejects.toMatchObject({ status: 404 });
      expect((await purchasing.getSupplierPortalData(dashboard.uuid)).pos).toHaveLength(1);

      const submit = () => purchasing.supplierAction(link.uuid, {
        action: 'SUBMIT_QC', inspected_quantity: 1, passed_quantity: 1, defect_quantity: 0,
      });
      for (let i = 0; i < 4; i++) await submit();
      const results = await Promise.allSettled([submit(), submit()]);
      expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
      expect(results.find(r => r.status === 'rejected')).toMatchObject({ reason: { status: 400 } });
      expect(await ds.getRepository('QualityInspection').countBy({ po_id: po.id })).toBe(5);
      await purchasing.addQcExtra(po.id, item.id, 1);
      expect((await submit()).qc_remaining[item.id]).toBe(0);
      expect((await orders.findOneByOrFail({ id: po.id })).status).toBe(POStatus.ORDERED);
    });
  });
});
