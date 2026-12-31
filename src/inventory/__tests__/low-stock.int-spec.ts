import { DataSource } from 'typeorm';
import { buildDataSourceOptions } from '../../database/data-source';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { installTenantConnectionHook } from '../../common/tenancy/tenant-connection.hook';
import { countLowStockItems, listLowStockItems } from '../low-stock.query';

const SCHEMA = 'tenant_low_stock';

describe('Low stock query (Postgres Integration)', () => {
  jest.setTimeout(120_000);
  let adminDs: DataSource;
  let ds: DataSource;
  const inTenant = <T>(work: () => Promise<T>) => TenantContext.run({ tenantId: SCHEMA, schema: SCHEMA }, work);

  beforeAll(async () => {
    try {
      adminDs = new DataSource(
        buildDataSourceOptions(process.env, { entities: [], migrations: [], synchronize: false, migrationsRun: false }),
      );
      await adminDs.initialize();
      await adminDs.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp" SCHEMA public`);
      await adminDs.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
      await adminDs.query(`CREATE SCHEMA "${SCHEMA}"`);

      ds = new DataSource(
        buildDataSourceOptions(process.env, {
          schema: SCHEMA,
          synchronize: false,
          migrationsRun: false,
          extra: { options: `-c search_path=${SCHEMA},public` },
        }),
      );
      await ds.initialize();
      installTenantConnectionHook(ds);
      await TenantContext.run({ tenantId: SCHEMA, schema: SCHEMA }, async () => {
        await ds.runMigrations();
      });

      const s = `"${SCHEMA}"`;
      // Sản phẩm: 1 hết có dòng tồn, 2 min=10 tồn 8 (sắp hết), 3 min=0 tồn 0, 4 min NULL tồn dương,
      // 5 chưa có dòng tồn nhưng min=3, 6 chưa có dòng tồn và min NULL, 7 ngừng dùng, 8 COMBO,
      // 9 tồn âm, 10 chỉ có tồn ở kho lỗi (usable = 0) min NULL, 11 min=5 tồn 5 (đúng ngưỡng), 12 min=5 tồn 6.
      await ds.query(
        `INSERT INTO ${s}."products" ("id","sku","name","base_price","product_type","is_active","min_stock") VALUES
          (1,'SP-LS-01','Sản phẩm Demo 01',0,'STANDARD',true,NULL),
          (2,'SP-LS-02','Sản phẩm Demo 02',0,'STANDARD',true,10),
          (3,'SP-LS-03','Sản phẩm Demo 03',0,'STANDARD',true,0),
          (4,'SP-LS-04','Sản phẩm Demo 04',0,'STANDARD',true,NULL),
          (5,'SP-LS-05','Sản phẩm Demo 05',0,'STANDARD',true,3),
          (6,'SP-LS-06','Sản phẩm Demo 06',0,'STANDARD',true,NULL),
          (7,'SP-LS-07','Sản phẩm Demo 07',0,'STANDARD',false,10),
          (8,'SP-LS-08','Combo Demo 08',0,'COMBO',true,10),
          (9,'SP-LS-09','Sản phẩm Demo 09',0,'STANDARD',true,NULL),
          (10,'SP-LS-10','Sản phẩm Demo 10',0,'STANDARD',true,NULL),
          (11,'SP-LS-11','Sản phẩm Demo 11',0,'STANDARD',true,5),
          (12,'SP-LS-12','Sản phẩm Demo 12',0,'STANDARD',true,5)`,
      );
      await ds.query(
        `INSERT INTO ${s}."materials" ("id","code","name","unit","is_active","min_stock") VALUES
          (1,'NPL-LS-01','Nguyên liệu Demo 01','m',true,20),
          (2,'NPL-LS-02','Nguyên liệu Demo 02','m',true,NULL)`,
      );
      await ds.query(
        `INSERT INTO ${s}."inventory_stocks" ("item_type","item_id","warehouse_code","quantity") VALUES
          ('PRODUCT',1,'KHO_TP',0),
          ('PRODUCT',2,'KHO_TP',5),('PRODUCT',2,'KHO_BTP',3),('PRODUCT',2,'KHO_LOI',100),
          ('PRODUCT',3,'KHO_TP',0),
          ('PRODUCT',4,'KHO_TP',50),('PRODUCT',4,'KHO_LOI',0),
          ('PRODUCT',7,'KHO_TP',0),
          ('PRODUCT',8,'KHO_TP',0),
          ('PRODUCT',9,'KHO_TP',-4),
          ('PRODUCT',10,'KHO_LOI',30),
          ('PRODUCT',11,'KHO_TP',5),
          ('PRODUCT',12,'KHO_TP',6),('PRODUCT',12,'KHO_MAU',0),
          ('MATERIAL',1,'KHO_NPL',12),('MATERIAL',1,'KHO_THANH_LY',500),
          ('MATERIAL',2,'KHO_NPL',9)`,
      );
    } catch (err: any) {
      console.warn('Skipping DB integration test setup (no local postgres):', err.message);
    }
  });

  afterAll(async () => {
    if (ds?.isInitialized) await ds.destroy();
    if (adminDs?.isInitialized) {
      try {
        await adminDs.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
      } catch {
        // cleanup
      }
      await adminDs.destroy();
    }
  });

  it('đếm và liệt kê đúng quy tắc, total khớp, thứ tự thiếu nhiều trước', async () => {
    if (!ds?.isInitialized) {
      console.log('Skipping integration test because DB is not available in local environment');
      return;
    }
    const { items, total } = await inTenant(() => listLowStockItems(ds.manager, { page: 1, limit: 100 }));
    const keys = items.map((i) => `${i.item_type}:${i.item_id}`);

    // Có mặt: P1 (hết), P2 (8<=10, kho lỗi không tính), P3 (min 0, tồn 0), P5 (chưa có dòng, min 3),
    // P9 (tồn âm), P10 (chỉ kho lỗi, có dòng, usable 0), P11 (bằng ngưỡng), M1 (12<=20, thanh lý không tính).
    expect(new Set(keys)).toEqual(new Set([
      'PRODUCT:1', 'PRODUCT:2', 'PRODUCT:3', 'PRODUCT:5', 'PRODUCT:9', 'PRODUCT:10', 'PRODUCT:11', 'MATERIAL:1',
    ]));
    // Vắng: P4 (null, tồn dương), P6 (null, chưa có dòng), P7 (ngừng), P8 (COMBO), P12 (6>5), M2 (null, tồn dương).
    expect(total).toBe(items.length);
    expect(await inTenant(() => countLowStockItems(ds.manager))).toBe(total);

    const byKey = Object.fromEntries(items.map((i) => [`${i.item_type}:${i.item_id}`, i]));
    expect(byKey['PRODUCT:2']).toMatchObject({ stock: 8, min_stock: 10, shortage: 2 });
    expect(byKey['PRODUCT:5']).toMatchObject({ stock: 0, min_stock: 3, shortage: 3 });
    expect(byKey['PRODUCT:9']).toMatchObject({ stock: -4, min_stock: null, shortage: 4 });
    expect(byKey['MATERIAL:1']).toMatchObject({ stock: 12, min_stock: 20, shortage: 8 });

    const shortages = items.map((i) => i.shortage);
    expect(shortages).toEqual([...shortages].sort((a, b) => b - a));
  });

  it('phân trang và tìm kiếm giữ total ổn định', async () => {
    if (!ds?.isInitialized) return;
    const all = await inTenant(() => listLowStockItems(ds.manager, { page: 1, limit: 100 }));
    const p1 = await inTenant(() => listLowStockItems(ds.manager, { page: 1, limit: 3 }));
    const p2 = await inTenant(() => listLowStockItems(ds.manager, { page: 2, limit: 3 }));
    expect(p1.total).toBe(all.total);
    expect([...p1.items, ...p2.items].map((i) => i.item_id)).toEqual(all.items.slice(0, 6).map((i) => i.item_id));

    const found = await inTenant(() => listLowStockItems(ds.manager, { page: 1, limit: 20, search: 'npl-ls' }));
    expect(found.total).toBe(1);
    expect(found.items[0].code).toBe('NPL-LS-01');
    expect((await inTenant(() => listLowStockItems(ds.manager, { page: 1, limit: 20, search: '%' }))).total).toBe(0);
  });

  it('CHECK min_stock >= 0 chặn giá trị âm', async () => {
    if (!ds?.isInitialized) return;
    await expect(
      ds.query(`UPDATE "${SCHEMA}"."products" SET "min_stock" = -1 WHERE "id" = 1`),
    ).rejects.toThrow();
  });
});
