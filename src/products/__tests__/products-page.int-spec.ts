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
  let saved: Product[];
  let combos: Product[];
  let categoryA: number;
  let categoryB: number;

  const controller = (canView: boolean) => new ProductsController(service, {
    canViewCostPrice: jest.fn().mockResolvedValue(canView),
  } as any);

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
    const categories = ds.getRepository('Category');
    const [a, b] = await categories.save([
      { code: 'DEMO-A', name: 'Danh mục Demo A' },
      { code: 'DEMO-B', name: 'Danh mục Demo B' },
    ]);
    categoryA = a.id;
    categoryB = b.id;
    const base: Partial<Product>[] = [];
    for (let n = 1; n <= 12; n++) {
      base.push({
        sku: `TEST-${String(n).padStart(3, '0')}`, name: `Sản phẩm Demo ${n}`, cost_price: 1000 * n,
        quantity_in_stock: n * 3, is_active: n !== 5,
        category_id: n === 6 ? categoryB : n === 7 ? null : categoryA,
      });
    }
    base[3].name = base[4].name = 'Nhóm Demo trùng tên';
    base[5].name = 'Nhóm Demo B';
    base[6].name = 'Nhóm Demo tự do';
    base.push({ sku: 'TEST-100', name: 'Giảm 50% đặc biệt', cost_price: 1 });
    base.push({ sku: 'TEST_101', name: 'Đèn Ánh Sáng', cost_price: 1 });
    saved = await products.save(base);
    combos = await products.save([1, 2, 3].map(n => ({
      sku: 'TEST-COMBO-' + n, name: 'Nhóm Demo Combo ' + n, product_type: 'COMBO',
      category_id: categoryA, cost_price: 5 * n,
      attributes: { variants: [{ name: 'Demo', cost_price: 10 * n }] },
    })));
    await ds.getRepository(ProductComponent).save(combos.flatMap(parent_product => [
      { parent_product, child_product: saved[0], quantity: 2, sort_order: 1 },
      { parent_product, child_product: saved[1], quantity: 0, sort_order: 2 },
    ]));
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
    expect(r.total).toBe(17);
    const last = await page({ page: '2', page_size: '10' });
    expect(last.items).toHaveLength(7);
  });

  it.each(['name:asc', 'name:desc', 'id:asc'])('orders ties across single-row pages for %s', async sort => {
    const ids = [saved[3].id, saved[4].id].sort((a, b) => sort === 'id:asc' ? a - b : b - a);
    for (const [i, id] of ids.entries()) {
      const result = await page({ page: String(i + 1), page_size: '1', sort, q: 'trùng tên' });
      expect(result.total).toBe(2);
      expect(result.items.map(x => x.id)).toEqual([id]);
    }
  });

  it('sorts by sku', async () => {
    const r = await page({ page_size: '100', sort: 'sku:asc', q: 'TEST-0' });
    const skus = r.items.map(x => x.sku);
    expect(skus).toEqual([...skus].sort());
  });

  it('loads multiple combos in one page and matches legacy values', async () => {
    const legacy = await service.findAll({ activeOnly: false });
      const one = await page({ kind: 'COMBO', page_size: '1' });
      expect(one.items).toHaveLength(1);
      const many = await page({ kind: 'COMBO' });
      expect(many.total).toBe(combos.length);
      expect(many.items.map(x => x.id)).toEqual(combos.map(x => x.id).sort((a, b) => b - a));
      for (const row of many.items) {
        const original = legacy.find(x => x.id === row.id)!;
        expect(row.combo_components).toHaveLength(2);
        for (const k of ['quantity_in_stock', 'booking_stock', 'approved_booking_stock', 'combo_components', 'customer_description']) {
          expect(row[k]).toEqual(original[k]);
        }
      }
  });

  it('combines category, kind, include_inactive and search before counting and paging', async () => {
    const api = controller(true);
    const check = async (category: number | undefined, kind: string, inactive: string, expected: Product[]) => {
      const ids = expected.map(x => x.id).sort((a, b) => b - a);
      for (let i = 0; i < ids.length; i++) {
        const result: any = await api.findAll({ user: { id: 1 } }, inactive, undefined, String(i + 1),
          '1', 'Nhóm Demo', undefined, category?.toString(), kind);
        expect(result.total).toBe(ids.length);
        expect(result.items.map(x => x.id)).toEqual([ids[i]]);
      }
    };
    await check(categoryA, 'STANDARD', 'false', [saved[3]]);
    await check(categoryA, 'STANDARD', 'true', [saved[3], saved[4]]);
    await check(categoryB, 'STANDARD', 'true', [saved[5]]);
    await check(undefined, 'STANDARD', 'true', saved.slice(3, 7));
    await check(categoryA, 'COMBO', 'true', combos);
  });

  it('filters kind/category/inactive and treats q literally', async () => {
    expect((await page({ kind: 'STANDARD' })).total).toBe(14);
    expect((await page({}, false)).total).toBe(16);
    expect((await page({ q: '%' })).items.map(x => x.sku)).toEqual(['TEST-100']);
    expect((await page({ q: '_101' })).items.map(x => x.sku)).toEqual(['TEST_101']);
    expect((await page({ q: 'test-1' })).items.map(x => x.sku)).toEqual(['TEST-100']);
  });

  it('matches Vietnamese diacritics and case like the existing search', async () => {
    expect((await page({ q: 'ánh sáng' })).total).toBe(1);
    expect((await page({ q: 'ANH SANG' })).total).toBe(0);
  });

  it('exposes product and variant costs only with permission, preserving IDs and total', async () => {
    const list = (canView: boolean): Promise<any> => controller(canView).findAll(
      { user: { id: 1 } }, 'true', undefined, '1', '50',
    );
    const visible = await list(true);
    const hidden = await list(false);
    expect(visible.total).toBe(17);
    expect(hidden.total).toBe(visible.total);
    expect(hidden.items.map(x => x.id)).toEqual(visible.items.map(x => x.id));
    for (const combo of combos) {
      const row = visible.items.find(x => x.id === combo.id);
      expect(Number(row.cost_price)).toBe(Number(combo.cost_price));
      expect(row.attributes.variants).toEqual(combo.attributes.variants);
      expect(hidden.items.find(x => x.id === combo.id).attributes.variants).toEqual([{ name: 'Demo' }]);
    }
    expect(JSON.stringify(hidden)).not.toMatch(/cost_price|profit_margin/);
  });
});
