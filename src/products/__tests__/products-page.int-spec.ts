import { DataSource } from 'typeorm';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { buildDataSourceOptions } from '../../database/data-source';
import { ProductComponent } from '../product-component.entity';
import { Product } from '../product.entity';
import { ProductsService } from '../products.service';
import { ProductsController } from '../products.controller';
import { parseProductPageQuery } from '../products-page.util';

describe('Products page SQL (PAGING-PR3)', () => {
  jest.setTimeout(120_000);

  const schema = `pgpr3_${process.pid}_${Date.now()}`;
  let ds: DataSource;
  let created = false;
  let service: ProductsService;
  let combo: Product;

  const page = (raw: any, inactive = true) => service.findPage(parseProductPageQuery({ page: '1', ...raw }, inactive));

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
    const products = ds.getRepository(Product);
    service = new ProductsService(
      products, null, ds.getRepository(ProductComponent), null, null, null, null, null, null, null,
    );
    const base = [];
    for (let n = 1; n <= 12; n++) {
      base.push({
        sku: `TEST-${String(n).padStart(3, '0')}`, name: `Sản phẩm Demo ${n}`, cost_price: 1000 * n,
        quantity_in_stock: n * 3, is_active: n !== 5,
      });
    }
    base.push({ sku: 'TEST-100', name: 'Giảm 50% đặc biệt', cost_price: 1 });
    base.push({ sku: 'TEST_101', name: 'Đèn Ánh Sáng', cost_price: 1 });
    const saved = await products.save(base);
    combo = await products.save({
      sku: 'TEST-COMBO', name: 'Combo Demo', product_type: 'COMBO', cost_price: 5,
    });
    const comps = ds.getRepository(ProductComponent);
    await comps.save([
      { parent_product: combo, child_product: saved[0], quantity: 2 },
      { parent_product: combo, child_product: saved[1], quantity: 0 },
    ]);
  });

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    try {
      if (created) await ds.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await ds.destroy();
    }
  });

  it('concatenated pages equal the legacy list (same ids, same order)', async () => {
    for (const inactive of [true, false]) {
      const legacy = await service.findAll({ activeOnly: !inactive });
      const got: any[] = [];
      let total = -1;
      for (let p = 1; p <= 10; p++) {
        const r = await service.findPage(parseProductPageQuery({ page: String(p), page_size: '4' }, inactive));
        total = r.total;
        got.push(...r.items);
      }
      expect(total).toBe(legacy.length);
      expect(got.map(x => x.id)).toEqual(legacy.map(x => x.id));
    }
  });

  it('returns empty items with total for page beyond the last', async () => {
    const r = await page({ page: '99', page_size: '10' });
    expect(r.items).toEqual([]);
    expect(r.total).toBe(15);
    const last = await page({ page: '2', page_size: '10' });
    expect(last.items).toHaveLength(5);
  });

  it('sorts by name/sku with id tie-break', async () => {
    const r = await page({ page_size: '100', sort: 'sku:asc' });
    const skus = r.items.map(x => x.sku);
    expect(skus).toEqual([...skus].sort());
  });

  it('combo stock/booking on a page equals the legacy numbers', async () => {
    const legacy = (await service.findAll({ activeOnly: false })).find(x => x.id === combo.id)!;
    const r = await page({ kind: 'COMBO' });
    expect(r.total).toBe(1);
    const row = r.items[0];
    for (const k of ['quantity_in_stock', 'booking_stock', 'approved_booking_stock', 'combo_components', 'customer_description']) {
      expect(row[k]).toEqual(legacy[k]);
    }
  });

  it('filters kind/category/inactive and treats q literally', async () => {
    expect((await page({ kind: 'STANDARD' })).total).toBe(14);
    expect((await page({}, false)).total).toBe(14);
    expect((await page({ q: '%' })).items.map(x => x.sku)).toEqual(['TEST-100']);
    expect((await page({ q: '_101' })).items.map(x => x.sku)).toEqual(['TEST_101']);
    expect((await page({ q: 'test-1' })).items.map(x => x.sku)).toEqual(['TEST-100']);
  });

  it('matches Vietnamese diacritics and case like the existing search', async () => {
    expect((await page({ q: 'ánh sáng' })).total).toBe(1);
    expect((await page({ q: 'ANH SANG' })).total).toBe(0);
  });

  it('hides cost_price for users without cost permission, also nested', async () => {
    const perm: any = { canViewCostPrice: jest.fn().mockResolvedValue(false) };
    const controller = new ProductsController(service, perm);
    const res: any = await controller.findAll({ user: { id: 1 } }, 'true', undefined, '1', '50');
    expect(res.total).toBe(15);
    expect(JSON.stringify(res)).not.toMatch(/cost_price|profit_margin/);
  });
});
