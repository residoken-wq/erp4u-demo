import { DataSource, In, Repository } from 'typeorm';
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
    const products = ds.getRepository<Product>('Product');
    service = new ProductsService(
      products, null, ds.getRepository('ProductComponent'), null, null, null, null, null, null, null,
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
        quantity_in_stock: (13 - n) * 3, is_active: n !== 5,
        category_id: n === 6 ? categoryB : n === 7 ? null : categoryA,
      });
    }
    // TEST-006 and TEST-007 straddle the six-row page boundary in both directions.
    base[6].cost_price = base[5].cost_price;
    base[6].quantity_in_stock = base[5].quantity_in_stock;
    base[3].name = base[4].name = 'Nhóm Demo trùng tên';
    base[5].name = 'Nhóm Demo B';
    base[6].name = 'Nhóm Demo tự do';
    base.push({ sku: 'TEST-100', name: 'Giảm 50% đặc biệt', cost_price: 1 });
    base.push({ sku: 'TEST_101', name: 'Đèn Ánh Sáng', cost_price: 1 });
    for (const index of [0, 1, 3]) {
      base[index].booking_stock = base[index].approved_booking_stock = index === 3 ? 5 : 20;
    }
    saved = await products.save(base);
    combos = await products.save([1, 2, 3].map(n => ({
      sku: 'TEST-COMBO-' + n, name: 'Nhóm Demo Combo ' + n, product_type: 'COMBO',
      category_id: categoryA, cost_price: 5 * n,
      attributes: { variants: [{ name: 'Demo', cost_price: 10 * n }] },
    })));
    await ds.getRepository('ProductComponent').save(combos.flatMap(parent_product => [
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
      const many = await service.findPage(parseProductPageQuery({ page: '1', kind: 'COMBO' }, true), { withBooking: true });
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
  describe('booking theo lô (PAGING-PR4)', () => {
    const book = (raw: any, withBooking = true) =>
      service.findPage(parseProductPageQuery({ page: '1', page_size: '100', ...raw }, true), { withBooking });
    const byId = (r: { items: any[] }, id: number) => r.items.find(x => x.id === id);

    beforeAll(async () => {
      const orders = ds.getRepository('SalesOrder');
      const items = ds.getRepository('SalesOrderItem');
      const mk = async (code: string, date: string, status: string, rows: [Product, number, string][]) => {
        const o: any = await orders.save({ order_code: code, delivery_date: date, status } as any);
        await items.save(rows.map(([p, q, st], i) => ({
          order_id: o.id, position: i, sku: p.sku, product_id: p.id, quantity: q, unit_price: 1, subtotal: q,
          total_price: q, booked_quantity: q, booking_status: st,
        })) as any);
      };
      await mk('DEMO-BK-1', '2026-11-15', 'SO_CONFIRMED', [[saved[0], 5, 'TEMPORARY'], [saved[2], 4, 'CONFIRMED'], [combos[0], 3, 'CONFIRMED']]);
      await mk('DEMO-BK-2', '2026-11-30', 'SO_CONFIRMED', [[saved[0], 7, 'CONFIRMED']]);
      await mk('DEMO-BK-3', '2026-12-01', 'SO_CONFIRMED', [[saved[0], 100, 'CONFIRMED']]);
      await mk('DEMO-BK-4', '2026-11-10', 'CANCELLED', [[saved[2], 50, 'CONFIRMED']]);
      await mk('DEMO-BK-5', '2026-11-20', 'SO_CONFIRMED', [[saved[3], 9, 'EXPIRED'], [saved[4], 1, 'NONE']]);
    });

    it('matches the legacy booking-stats formula for the page ids (combo expands to components)', async () => {
      const r = await book({ month: '2026-11' });
      expect(r.items).toHaveLength(17);
      expect(byId(r, saved[0].id)).toMatchObject({ display_booking_stock: 18, display_approved_booking_stock: 13 });
      expect(byId(r, saved[1].id)).toMatchObject({ display_booking_stock: 0, display_approved_booking_stock: 0 });
      expect(byId(r, saved[2].id)).toMatchObject({ display_booking_stock: 4, display_approved_booking_stock: 4 });
      expect(byId(r, combos[0].id)).toMatchObject({ display_booking_stock: 0, display_approved_booking_stock: 0 });
      expect(byId(r, saved[3].id)).toMatchObject({ display_booking_stock: 0 });
    });

    it('only batches the ids of the requested page', async () => {
      const r = await book({ month: '2026-11', page_size: '1', sort: 'sku:asc', q: 'TEST-001' });
      expect(r.items.map(x => x.id)).toEqual([saved[0].id]);
      expect(r.items[0].display_booking_stock).toBe(18);
    });

    it('month without bookings gives 0 with fields present', async () => {
      const r = await book({ month: '2027-03' });
      expect(r.items.every(x => x.display_booking_stock === 0 && x.display_approved_booking_stock === 0)).toBe(true);
    });

    it('without a month falls back to stored values', async () => {
      const r = await book({});
      expect(r.items.every(x => x.display_booking_stock === (Number(x.booking_stock) || 0))).toBe(true);
    });

    it.each(['booking', 'approved_booking'])('sorts by displayed combo %s before LIMIT without a month', async field => {
      // Search excludes the children but includes the standard product with 5.
      const r = await book({ q: 'Nhóm Demo', sort: field + ':desc', page_size: '1' });
      expect(r.items).toHaveLength(1);
      expect(r.items[0]).toMatchObject({ id: combos[2].id, [`display_${field}_stock`]: 10 });
    });

    it('omits booking fields without permission/package', async () => {
      const r = await book({ month: '2026-11' }, false);
      expect(JSON.stringify(r.items)).not.toContain('booking_stock');
      await expect(book({ month: '2026-11', sort: 'booking:desc' }, false)).rejects.toThrow(/PRODUCTION:view/);
    });

    it('sorts by monthly booking with id tie-break, paged in SQL', async () => {
      const r = await book({ month: '2026-11', sort: 'booking:desc', page_size: '3' });
      expect(r.total).toBe(17);
      const rest = saved.concat(combos).map(x => x.id).filter(id => id !== saved[0].id && id !== saved[2].id);
      expect(r.items.map(x => x.id)).toEqual([saved[0].id, saved[2].id, Math.max(...rest)]);
      const asc = await book({ month: '2026-11', sort: 'approved_booking:asc', page_size: '100' });
      expect(asc.items.map(x => x.display_approved_booking_stock)).toEqual(
        [...asc.items.map(x => x.display_approved_booking_stock)].sort((a, b) => a - b));
    });
  });

  describe('print export (PAGING-PR7)', () => {
    const page = (raw: any, inactive = true) => service.findPage(parseProductPageQuery({ page: '1', ...raw }, inactive));
    const exp = (canView: boolean, mode: string, inactive?: string, q?: string, sort?: string, category?: string, kind?: string): Promise<any> =>
      controller(canView).exportPrint({ user: { id: 1 } }, 'print', mode, inactive, q, sort, category, kind);

    it.each([
      ['true', undefined, undefined, undefined, undefined],
      ['false', undefined, 'name:asc', undefined, undefined],
      ['true', 'Nhóm Demo', 'sku:desc', undefined, 'STANDARD'],
      ['true', 'Nhóm Demo', 'name:desc', 'A', 'COMBO'],
      ['true', undefined, 'id:asc', 'B', undefined],
    ])('row count equals paged total and order equals concatenated pages (%s,%s,%s,%s,%s)', async (inactive, q, sort, cat, kind) => {
      const category = cat === 'A' ? String(categoryA) : cat === 'B' ? String(categoryB) : undefined;
      const printed = await exp(true, 'full', inactive, q, sort, category, kind);
      const got: any[] = [];
      let total = -1;
      for (let p = 1; p <= 20; p++) {
        const r: any = await controller(true).findAll({ user: { id: 1 } }, inactive, undefined, String(p), '3', q, sort, category, kind);
        total = r.total;
        got.push(...r.items);
        if (r.items.length === 0) break;
      }
      expect(printed.items).toHaveLength(total);
      expect(printed.total).toBe(total);
      expect(printed.items.map(x => x.id)).toEqual(got.map(x => x.id));
    });

    it('matches the legacy full list order (all rows, no loss)', async () => {
      const all = await exp(true, 'full', 'true');
      expect(all.items.map(x => x.id)).toEqual((await service.findAll({ activeOnly: false })).map(x => x.id));
    });

    it('returns only print fields after computing combo stock', async () => {
      const result = await exp(true, 'full', 'true', 'TEST-COMBO-1');
      expect(result.total).toBe(1);
      const [row] = result.items;
      // Harness không có gói Sản xuất/PRODUCTION:view nên mọi trường booking bị gỡ (PAGING-PR4).
      expect(Object.keys(row).sort()).toEqual([
        'id', 'sku', 'name', 'cost_price', 'base_price', 'image_url', 'quantity_in_stock',
      ].sort());
      // Tồn combo phải khớp đúng trang (cùng populateComboDescriptions).
      const [pageRow] = (await page({ q: 'TEST-COMBO-1' })).items;
      expect(Number(row.quantity_in_stock)).toBe(Number(pageRow.quantity_in_stock));
      expect(Number(row.quantity_in_stock)).toBeGreaterThan(0);
      expect(Number(row.cost_price)).toBe(5);
    });

    it.each([true, false])('hide_prices removes all costs with canViewCost=%s', async canView => {
      const r = await exp(canView, 'hide_prices', 'true');
      expect(r.total).toBe(17);
      expect(JSON.stringify(r)).not.toMatch(/cost_price|profit_margin/);
    });

    it('rejects full without cost permission', async () => {
      await expect(exp(false, 'full', 'true')).rejects.toMatchObject({ status: 403 });
    });

    it('accepts six rows at the cap and rejects six before loading details', async () => {
      const params = parseProductPageQuery({ page: '1', q: 'TEST-00', category_id: String(categoryA) }, true);
      // TEST-001..009 excluding 006 and 007, and excluding inactive 005 when activeOnly.
      const six = { ...params, activeOnly: true };
      expect((await service.findPrintSet(six, {}, 6)).total).toBe(6);
      const find = jest.spyOn(Repository.prototype, 'find');
      try {
        await expect(service.findPrintSet(six, {}, 5)).rejects.toMatchObject({ status: 413 });
        expect(find).not.toHaveBeenCalled();
      } finally {
        find.mockRestore();
      }
    });

    it('keeps tied names in page order across page and 500-row batch boundaries', async () => {
      const products = ds.getRepository(Product);
      const q = 'Demo PR7 batch';
      const rows = Array.from({ length: 501 }, (_, i) => ({
        sku: 'DEMO-PR7-' + i, name: q + ' ' + String(Math.floor((i + 1) / 2)).padStart(3, '0'),
        cost_price: 1,
      }));
      await products.insert(rows);
      try {
        const expected: number[] = [];
        for (let n = 1; n <= 6; n++) {
          const r = await page({ q, page: String(n), page_size: '100', sort: 'name:asc' });
          expected.push(...r.items.map(row => row.id));
        }
        const printed = await exp(true, 'full', 'true', q, 'name:asc');
        const ids = printed.items.map(row => row.id);
        expect(printed.total).toBe(501);
        expect(new Set(ids).size).toBe(501);
        expect(ids).toEqual(expected);
        for (const boundary of [100, 500]) {
          expect(printed.items[boundary - 1].name).toBe(printed.items[boundary].name);
          expect(ids[boundary - 1]).toBeGreaterThan(ids[boundary]);
        }
      } finally {
        await products.delete({ sku: In(rows.map(row => row.sku)) });
      }
    });
  });

  it('filters by several categories (union with category_id)', async () => {
    const api = controller(true);
    const list = (ids: string, id?: string): Promise<any> => api.findAll(
      { user: { id: 1 } }, 'true', undefined, '1', '20', undefined, undefined, id, 'STANDARD',
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, ids,
    );
    const expected = saved.slice(0, 12).filter(x => x.sku !== 'TEST-007').map(x => x.id);
    const both = await list(`${categoryA},${categoryB}`);
    const union = await list(String(categoryB), String(categoryA));
    const onlyB = await page({ category_ids: String(categoryB) });
    expect(onlyB.total).toBe(1);
    expect(onlyB.items.map(x => x.id)).toEqual([saved[5].id]);
    for (const result of [both, union]) {
      expect(result.total).toBe(expected.length);
      expect(result.items).toHaveLength(expected.length);
      expect(new Set(result.items.map(x => x.id))).toEqual(new Set(expected));
    }
  });

  it('sorts by base_price with id DESC tie-break', async () => {
    await ds.getRepository('Product').update({ sku: 'TEST-001' }, { base_price: 50 });
    await ds.getRepository('Product').update({ sku: 'TEST-002' }, { base_price: 50 });
    await ds.getRepository('Product').update({ sku: 'TEST-003' }, { base_price: 10 });
    const asc = (await page({ sort: 'base_price:asc', kind: 'STANDARD', page_size: '100' })).items;
    const desc = (await page({ sort: 'base_price:desc', kind: 'STANDARD', page_size: '100' })).items;
    const prices = (rows: any[]) => rows.map(x => Number(x.base_price));
    expect(prices(asc)).toEqual([...prices(asc)].sort((a, b) => a - b));
    expect(prices(desc)).toEqual([...prices(desc)].sort((a, b) => b - a));
    const tied = desc.filter(x => Number(x.base_price) === 50).map(x => Number(x.id));
    expect(tied).toEqual([...tied].sort((a, b) => b - a));
    expect(tied).toHaveLength(2);
  });

  it.each([
    ['cost_price:asc', true],
    ['cost_price:desc', false],
    ['quantity_in_stock:asc', false],
    ['quantity_in_stock:desc', true],
  ] as const)('orders IDs across pages for %s with id DESC on ties', async (sort, increasingSku) => {
    const api = controller(sort.startsWith('cost_price'));
    const tied = [saved[5].id, saved[6].id].sort((a, b) => b - a);
    const low = saved.slice(0, 5).map(x => x.id);
    const high = saved.slice(7, 12).map(x => x.id);
    const expected = increasingSku ? [...low, ...tied, ...high] : [...high.reverse(), ...tied, ...low.reverse()];
    for (const p of [1, 2]) {
      const result: any = await api.findAll(
        { user: { id: 1 } }, 'true', undefined, String(p), '6', 'TEST-0', sort, undefined, 'STANDARD',
      );
      expect(result.total).toBe(12);
      expect(result.items.map(x => x.id)).toEqual(expected.slice((p - 1) * 6, p * 6));
    }
  });

  it('rejects cost_price sort without cost permission', async () => {
    await expect(controller(false).findAll(
      { user: { id: 1 } }, 'true', undefined, '1', '10', undefined, 'cost_price:asc',
    )).rejects.toThrow('giá vốn');
  });
});

describe('Products tree & variants SQL (PAGING-PR5)', () => {
  jest.setTimeout(120_000);

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const feHierarchy = require('../../../frontend/src/utils/productHierarchy');
  const schema = `pgpr5_${process.pid}_${Date.now()}`;
  let ds: DataSource;
  let created = false;
  let service: ProductsService;
  let categoryA: number;
  let categoryB: number;
  let treeA: Product;
  let treeARed: Product;
  let treeARedL: Product;
  let linkedChild: Product;
  let treeAOff: Product;
  let treeB: Product;
  let treeBXL: Product;
  let treeOff: Product;

  const controller = (canView: boolean) => new ProductsController(service, {
    canViewCostPrice: jest.fn().mockResolvedValue(canView),
  } as any);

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
      { code: 'TREE-CAT-A', name: 'Danh mục Cây A' },
      { code: 'TREE-CAT-B', name: 'Danh mục Cây B' },
    ]);
    categoryA = a.id;
    categoryB = b.id;

    // Cây 3 cấp: TREE-A -> TREE-A_RED -> TREE-A_RED_L + LINKED-CHILD (qua product_type)
    treeA = await products.save({
      sku: 'TREE-A', name: 'Áo Gốc Demo A', category_id: categoryA, cost_price: 1000, profit_margin: 20, is_active: true,
    });
    treeARed = await products.save({
      sku: 'TREE-A_RED', name: 'Áo Demo Đỏ', category_id: categoryA, cost_price: 1100, profit_margin: 20,
      attributes: { color: 'Đỏ' }, is_active: true,
    });
    treeARedL = await products.save({
      sku: 'TREE-A_RED_L', name: 'Áo Demo Đỏ L', category_id: categoryB, cost_price: 1200, profit_margin: 20,
      attributes: { color: 'Đỏ', size: 'XXL', variants: [{ name: 'Chi tiết', cost_price: 555 }] }, is_active: true,
    });
    linkedChild = await products.save({
      sku: 'LINKED-CHILD', name: 'Biến thể đặc biệt', product_type: 'TREE-A_RED', category_id: categoryA,
      cost_price: 1300, profit_margin: 20, attributes: { material: 'Cotton' }, is_active: true,
    });
    treeAOff = await products.save({
      sku: 'TREE-A_OFF', name: 'Áo Ngừng Dùng', category_id: categoryA, cost_price: 1400, is_active: false,
    });

    // Loại trừ COMBO / SEMI_FINISHED khỏi cây nhưng giữ trong biến thể theo SKU prefix
    await products.save([
      { sku: 'TREE-A_COMBO', name: 'Combo Áo Demo', product_type: 'COMBO', category_id: categoryA, cost_price: 2000, is_active: true },
      { sku: 'TREE-A_BTP', name: 'BTP Áo Demo', product_type: 'SEMI_FINISHED', category_id: categoryA, cost_price: 500, is_active: true },
    ]);

    // Cây thứ 2 + gốc ngừng dùng + sản phẩm đơn
    treeB = await products.save({
      sku: 'TREE-B', name: 'Quần Gốc Demo B', category_id: categoryB, cost_price: 1500, is_active: true,
    });
    treeBXL = await products.save({
      sku: 'TREE-B_XL', name: 'Quần Demo XL', category_id: categoryB, cost_price: 1600, is_active: true,
    });
    treeOff = await products.save({
      sku: 'TREE-OFF', name: 'Gốc Ngừng Demo', category_id: categoryA, cost_price: 900, is_active: false,
    });
    await products.save([
      { sku: 'TREE-OFF_1', name: 'Con Ngừng Demo', category_id: categoryA, cost_price: 950, is_active: false },
      { sku: 'SOLO-01', name: 'Sản phẩm đơn Demo', category_id: categoryA, cost_price: 700, is_active: true },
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

  it('roots_only matches productHierarchy.ts root count and IDs for active and inactive scopes', async () => {
    for (const includeInactive of [false, true]) {
      const legacy = await service.findAll({ activeOnly: !includeInactive });
      const feResult = feHierarchy.buildProductHierarchy(legacy);
      const apiResult: any = await controller(true).findAll(
        { user: { id: 1 } },
        includeInactive ? 'true' : 'false',
        undefined, '1', '50', undefined, undefined, undefined, undefined, undefined, undefined, undefined, '1',
      );
      expect(apiResult.total).toBe(feResult.rootProducts.length);
      expect(apiResult.items.map((x: any) => x.id)).toEqual(feResult.rootProducts.map((x: any) => x.id));
    }
  });

  it('matches q on descendant name, sku and attributes in roots_only mode', async () => {
    const api = controller(true);
    const byAttr: any = await api.findAll({ user: { id: 1 } }, 'false', undefined, '1', '20', 'cotton', undefined, undefined, undefined, undefined, undefined, undefined, '1');
    expect(byAttr.total).toBe(1);
    expect(byAttr.items.map((x: any) => x.id)).toEqual([treeA.id]);

    const bySku: any = await api.findAll({ user: { id: 1 } }, 'false', undefined, '1', '20', 'TREE-B_XL', undefined, undefined, undefined, undefined, undefined, undefined, '1');
    expect(bySku.total).toBe(1);
    expect(bySku.items.map((x: any) => x.id)).toEqual([treeB.id]);

    // Hậu duệ ngừng dùng không khớp khi include_inactive=false, nhưng khớp khi include_inactive=true
    const inactiveDescHidden: any = await api.findAll({ user: { id: 1 } }, 'false', undefined, '1', '20', 'Áo Ngừng Dùng', undefined, undefined, undefined, undefined, undefined, undefined, '1');
    expect(inactiveDescHidden.total).toBe(0);
    const inactiveDescShown: any = await api.findAll({ user: { id: 1 } }, 'true', undefined, '1', '20', 'Áo Ngừng Dùng', undefined, undefined, undefined, undefined, undefined, undefined, '1');
    expect(inactiveDescShown.total).toBe(1);
    expect(inactiveDescShown.items[0].id).toBe(treeA.id);
  });

  it('returns 3-level descendants (array & paged) and respects include_inactive + cost visibility', async () => {
    const visible = controller(true);
    const hidden = controller(false);

    const activeList: any = await hidden.getDescendants(String(treeA.id), { user: { id: 1 } });
    expect(activeList.map((x: any) => ({ id: x.id, level: x.hierarchyLevel }))).toEqual([
      { id: treeARed.id, level: 1 },
      { id: linkedChild.id, level: 2 },
      { id: treeARedL.id, level: 2 },
    ]);
    expect(JSON.stringify(activeList)).not.toMatch(/cost_price|profit_margin/);

    const pagedWithInactive: any = await visible.getDescendants(String(treeA.id), { user: { id: 1 } }, 'true', '1', '2');
    expect(pagedWithInactive.total).toBe(4);
    expect(pagedWithInactive.items.map((x: any) => x.id)).toEqual([treeAOff.id, treeARed.id]);
    expect(Number(pagedWithInactive.items[0].cost_price)).toBe(1400);

    await expect(visible.getDescendants(String(treeOff.id), { user: { id: 1 } }, 'false')).rejects.toThrow();
  });

  it('returns SKU-prefix variants (array & paged) and hides inactive/cost', async () => {
    const visible = controller(true);
    const hidden = controller(false);

    const variantsFromLeaf: any = await hidden.getVariants(String(treeARedL.id), { user: { id: 1 } }, 'false');
    const leafVariantSkus = variantsFromLeaf.map((x: any) => x.sku).sort();
    expect(leafVariantSkus).toEqual(['TREE-A', 'TREE-A_BTP', 'TREE-A_COMBO', 'TREE-A_RED']);
    expect(JSON.stringify(variantsFromLeaf)).not.toMatch(/cost_price|profit_margin/);

    const pagedVariants: any = await visible.getVariants(String(treeA.id), { user: { id: 1 } }, 'true', '1', '2', undefined, 'sku:asc');
    expect(pagedVariants.total).toBe(5);
    expect(pagedVariants.items.map((x: any) => x.sku)).toEqual(['TREE-A_BTP', 'TREE-A_COMBO']);

    await expect(visible.getVariants(String(treeOff.id), { user: { id: 1 } }, 'false')).rejects.toThrow();
  });
});

describe('Products duplicates, summary & similar SQL (PAGING-PR6)', () => {
  jest.setTimeout(120_000);

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const feSimilarity = require('../../../frontend/src/utils/stringSimilarity');
  const schema = `pgpr6_${process.pid}_${Date.now()}`;
  let ds: DataSource;
  let created = false;
  let service: ProductsService;
  let categoryA: number;
  let categoryB: number;
  let dupA1: Product;
  let dupA2: Product;
  let dupBCombo: Product;
  let root1: Product;
  let root2: Product;

  const controller = (canView: boolean) => new ProductsController(service, {
    canViewCostPrice: jest.fn().mockResolvedValue(canView),
  } as any);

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
      { code: 'DUP-CAT-A', name: 'Danh mục Trùng A' },
      { code: 'DUP-CAT-B', name: 'Danh mục Trùng B' },
    ]);
    categoryA = a.id;
    categoryB = b.id;

    dupA1 = await products.save({
      sku: 'DUP-A1', name: 'Áo Sơ Mi Trắng Demo', category_id: categoryA, cost_price: 1000, profit_margin: 20, is_active: true, is_flagged: true,
    });
    dupA2 = await products.save({
      sku: 'DUP-A2', name: 'Ao so mi trang demo', category_id: categoryA, cost_price: 1100, profit_margin: 20, is_active: true, is_flagged: false,
    });
    dupBCombo = await products.save({
      sku: 'DUP-B-COMBO', name: 'Áo Sơ Mi Trắng Demo Bộ', product_type: 'COMBO', category_id: categoryB, cost_price: 2000, profit_margin: 25, is_active: true, is_flagged: true,
    });
    await products.save([
      { sku: 'DUP-SEMI-1', name: 'BTP Vải Lụa Demo', product_type: 'SEMI_FINISHED', category_id: categoryA, cost_price: 300, is_active: true },
      { sku: 'DUP-SEMI-2', name: 'BTP Vai lua demo', product_type: 'SEMI_FINISHED', category_id: categoryA, cost_price: 310, is_active: true },
      { sku: 'DUP-OFF', name: 'Áo Sơ Mi Trắng Demo Ngừng', category_id: categoryA, cost_price: 900, is_active: false },
    ]);
    root1 = await products.save({ sku: 'ROOT-DUP', name: 'Áo Gốc Trùng Demo', category_id: categoryA, cost_price: 500, is_active: true });
    await products.save({ sku: 'ROOT-DUP_1', name: 'Áo Gốc Trùng Demo S', category_id: categoryA, cost_price: 510, is_active: true });
    root2 = await products.save({ sku: 'ROOT-DUP2', name: 'Ao goc trung demo', category_id: categoryB, cost_price: 520, is_active: true });
    await products.save({ sku: 'ROOT-DUP2_1', name: 'Ao goc trung demo M', category_id: categoryB, cost_price: 530, is_active: true });
  });

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    try {
      if (created) await ds.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await ds.destroy();
    }
  });

  it('matches FE duplicate detection and summary counts before secondary filters', async () => {
    const api = controller(false);
    const legacyMain = (await service.findAll({ activeOnly: true })).filter((p: any) => p.product_type !== 'SEMI_FINISHED');
    const feDup = feSimilarity.findDuplicateProductGroups(legacyMain, { threshold: 0.5, sameCategoryOnly: false });

    const summary = await api.getSummary('false', undefined, String(categoryB), 'COMBO', undefined, 'MAIN', '1', '50', '0');
    expect(summary).toEqual({
      root_count: 2,
      duplicate_count: feDup.totalDuplicates,
      group_count: feDup.totalGroups,
    });

    const listAll: any = await api.findAll(
      { user: { id: 1 } }, 'false', undefined, '1', '50', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      'MAIN', '1', '50', '0',
    );
    expect(listAll.total).toBe(summary.duplicate_count);
    expect(listAll.items.map((x: any) => x.id)).toEqual(feDup.duplicateProducts.map((x: any) => x.id));
    expect(JSON.stringify(listAll)).not.toMatch(/cost_price|profit_margin/);

    // Secondary filter narrows list while summary keeps full mode duplicate count
    const comboOnly: any = await api.findAll(
      { user: { id: 1 } }, 'false', undefined, '1', '50', undefined, undefined, String(categoryB), 'COMBO', undefined, undefined, undefined, undefined,
      'MAIN', '1', '50', '0',
    );
    expect(comboOnly.total).toBe(1);
    expect(comboOnly.items[0].id).toBe(dupBCombo.id);

    // Turning duplicates off resets duplicate_count and group_count to 0
    const summaryOff = await api.getSummary('false', undefined, undefined, undefined, undefined, 'MAIN', '0');
    expect(summaryOff).toEqual({ root_count: 2, duplicate_count: 0, group_count: 0 });
  });

  it('supports mode=ROOT & mode=SEMI & same_category_only & similar endpoint + cache invalidation', async () => {
    const api = controller(false);

    const rootDupSummary = await api.getSummary('false', undefined, undefined, undefined, undefined, 'ROOT', '1', '50', '0');
    expect(rootDupSummary).toEqual({ root_count: 2, duplicate_count: 2, group_count: 1 });

    const rootDupSameCat = await api.getSummary('false', undefined, undefined, undefined, undefined, 'ROOT', '1', '50', '1');
    expect(rootDupSameCat).toEqual({ root_count: 2, duplicate_count: 0, group_count: 0 });

    const semiSummary = await api.getSummary('false', undefined, undefined, undefined, undefined, 'SEMI', '1', '50', '0');
    expect(semiSummary).toEqual({ root_count: 2, duplicate_count: 2, group_count: 1 });

    const similar: any = await api.getSimilar({ user: { id: 1 } }, 'Áo Sơ Mi Trắng Demo', String(dupA1.id), '50');
    expect(similar.total).toBeGreaterThanOrEqual(2);
    expect(similar.items.some((m: any) => m.product.id === dupA2.id)).toBe(true);
    expect(similar.items.some((m: any) => m.product.id === dupA1.id)).toBe(false);
    expect(JSON.stringify(similar)).not.toMatch(/cost_price|profit_margin/);

    // Write invalidates cache
    await service.create({ sku: 'DUP-NEW', name: 'Áo Sơ Mi Trắng Demo Mới', category_id: categoryA, is_active: true });
    const afterCreate = await api.getSummary('false', undefined, undefined, undefined, undefined, 'MAIN', '1', '50', '0');
    expect(afterCreate.duplicate_count).toBeGreaterThan(2);
  });
});
