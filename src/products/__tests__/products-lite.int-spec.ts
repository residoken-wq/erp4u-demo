import { DataSource } from 'typeorm';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { Category } from '../../categories/category.entity';
import { buildDataSourceOptions } from '../../database/data-source';
import { ProductPackingSpec } from '../entities/product-packing-spec.entity';
import { ProductComponent } from '../product-component.entity';
import { Product } from '../product.entity';
import { ProductsService } from '../products.service';

describe('Products lite SQL (#711, INTCAPS3)', () => {
  jest.setTimeout(120_000);

  const schema = `intcaps3_${process.pid}_${Date.now()}`;
  let ds: DataSource;
  let created = false;
  let service: ProductsService;
  let first: Category, second: Category, unused: Category;
  let item: Product, combo: Product, inactive: Product;

  beforeAll(async () => {
    // Cùng cách dựng schema với recruitment-caps.int-spec.ts: migrations thật, không synchronize.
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
    const components = ds.getRepository(ProductComponent);
    const specs = ds.getRepository(ProductPackingSpec);
    service = new ProductsService(
      products, null, components, null, null, null, null, null, specs, null,
    );

    [first, second, unused] = await ds.getRepository(Category).save(
      [1, 2, 3].map(n => ({ code: `TEST-C0${n}`, name: `Loại Test 0${n}` })),
    );
    [item, combo, inactive] = await products.save([
      { sku: 'TEST-001', name: 'Sản phẩm Test 01', category_id: first.id, cost_price: 12000 },
      {
        sku: 'TEST-002', name: 'Sản phẩm Test 02', category_id: second.id,
        product_type: 'COMBO', unit: 'Bộ', base_price: 50000, cost_price: 24000,
        image_url: 'https://example.com/test-002.png',
      },
      { sku: 'TEST-003', name: 'Sản phẩm Test 03', is_active: false },
    ]);
    await components.save({ parent_product: combo, child_product: item, quantity: 2 });
    await specs.save([
      { name: 'Test chung' },
      { name: 'Test loại', category_ids: [first.id, second.id] },
      { name: 'Test sản phẩm', product_ids: [item.id, combo.id] },
      { name: 'Test đơn', category_id: first.id, product_id: combo.id },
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

  it('selects exactly nine fields (no cost price, no COMBO components)', async () => {
    {
      const rows = await service.findAll({ lite: true });
      expect(rows.map(row => row.id).sort()).toEqual([item.id, combo.id, inactive.id].sort());
      expect(rows.find(row => row.id === combo.id)).toMatchObject({
        sku: 'TEST-002', product_type: 'COMBO', category_id: second.id, is_active: true,
      });
      const keys = [
        'id', 'sku', 'name', 'category_id', 'product_type', 'unit', 'image_url', 'base_price', 'is_active',
      ].sort();
      for (const row of rows) {
        expect(Object.keys(row).sort()).toEqual(keys);
        for (const field of ['cost_price', 'profit_margin', 'boms', 'components', 'combo_components']) {
          expect(row).not.toHaveProperty(field);
        }
      }
    }
  });

  it('excludes inactive products only when activeOnly is set', async () => {
    const rows = await service.findAll({ lite: true, activeOnly: true });
    expect(rows.map(row => row.id).sort()).toEqual([item.id, combo.id].sort());
  });

  it('returns only referenced category labels, including legacy single IDs', async () => {
    const rows = await service.getPackingSpecs({ lite: true });
    const a = { id: first.id, name: first.name };
    const b = { id: second.id, name: second.name };
    expect(rows.map(({ name, categories }) => ({ name, categories }))).toEqual([
      { name: 'Test chung', categories: [] },
      { name: 'Test loại', categories: [a, b] },
      { name: 'Test sản phẩm', categories: [] },
      { name: 'Test đơn', categories: [a] },
    ]);
    for (const row of rows) expect(row).not.toHaveProperty('products');
  });

  async function names(filter: { category_id?: number; product_id?: number }) {
    const rows = await service.getPackingSpecs({ lite: true, ...filter });
    return rows.map(row => row.name);
  }

  it('matches category IDs and keeps specs without a category restriction', async () => {
    expect(await names({ category_id: first.id })).toEqual(['Test chung', 'Test loại', 'Test sản phẩm', 'Test đơn']);
    expect(await names({ category_id: second.id })).toEqual(['Test chung', 'Test loại', 'Test sản phẩm']);
    expect(await names({ category_id: unused.id })).toEqual(['Test chung', 'Test sản phẩm']);
  });

  it('matches product IDs and keeps specs without a product restriction', async () => {
    expect(await names({ product_id: combo.id })).toEqual(['Test chung', 'Test loại', 'Test sản phẩm', 'Test đơn']);
    expect(await names({ product_id: item.id })).toEqual(['Test chung', 'Test loại', 'Test sản phẩm']);
    expect(await names({ product_id: inactive.id })).toEqual(['Test chung', 'Test loại']);
  });
});
