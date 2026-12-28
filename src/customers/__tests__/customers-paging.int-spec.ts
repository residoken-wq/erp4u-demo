import { DataSource } from 'typeorm';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { buildDataSourceOptions } from '../../database/data-source';
import { SalesOrder } from '../../sales/sales-order.entity';
import { Transaction } from '../../finance/transaction.entity';
import { Customer } from '../customer.entity';
import { CustomerContact } from '../customer-contact.entity';
import { CustomersService } from '../customers.service';

describe('Customers paging SQL (PAGING-PR1)', () => {
  jest.setTimeout(120_000);

  const schema = `paging1_${process.pid}_${Date.now()}`;
  let ds: DataSource;
  let created = false;
  let service: CustomersService;
  let scoped: CustomersService;
  const mine = 501;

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
    const customers = ds.getRepository(Customer);
    const make = (scope?: any) => new CustomersService(
      customers, ds.getRepository(CustomerContact), null as any, null as any,
      ds.getRepository(Transaction), null as any, undefined, scope,
    );
    service = make();
    // Scope giả: chỉ thấy khách có id chẵn (khách không FK tới users).
    scoped = make({
      predicate: async (_actor: any, alias: string) => alias === 'customer'
        ? { sql: `"customer"."id" % 2 = 0`, parameters: { salesOwnerScopeActorId: 1 } }
        : null,
    });

    const rows: Partial<Customer>[] = [];
    for (let n = 1; n <= 7; n++) {
      rows.push({ code: `KHDEMO${n}`, name: `Khách hàng Demo 0${n}`, is_active: n !== 6 });
    }
    rows.push({ code: 'KHDEMO8', name: '100% Khách_Demo' });
    rows.push({ code: 'KHDEMO9', name: 'Đặng Demo Tiếng Việt' });
    const saved = await customers.save(rows as Customer[]);
    const order = await ds.getRepository(SalesOrder).save({
      order_code: 'SO-DEMO-1', customer_id: saved[2].id, status: 'COMPLETED', total_amount: 1000, paid_amount: 400,
    } as any);
    void order;
  });

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    try {
      if (created) await ds.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await ds.destroy();
    }
  });

  const idsOf = (rows: any[]) => rows.map(r => r.id);

  it('concatenated pages equal the legacy list in the same id order; last/empty page keep total', async () => {
    const legacy: any[] = (await service.findAll({}, null)) as any[];
    const got: any[] = [];
    let total = -1;
    for (let page = 1; page <= 3; page++) {
      const r = await service.findPage({ page, pageSize: 3, sort: 'id:desc' }, null);
      total = r.total;
      got.push(...r.items);
    }
    expect(total).toBe(legacy.length);
    expect(idsOf(got)).toEqual(idsOf(legacy));
    const last = await service.findPage({ page: 3, pageSize: 3 }, null);
    expect(last.items.length).toBe(legacy.length - 6);
    const empty = await service.findPage({ page: 99, pageSize: 3 }, null);
    expect(empty).toEqual({ items: [], total: legacy.length });
    const asc = await service.findPage({ page: 1, pageSize: 100, sort: 'id:asc' }, null);
    expect(idsOf(asc.items)).toEqual(idsOf(legacy).reverse());
  });

  it('per-customer debt equals the legacy value', async () => {
    const legacy: any[] = (await service.findAll({}, null)) as any[];
    const paged = (await service.findPage({ page: 1, pageSize: 100 }, null)).items as any[];
    for (const row of legacy) {
      const p = paged.find(x => x.id === row.id);
      expect(p.current_debt).toBe(row.current_debt);
      expect(p.total_revenue).toBe(row.total_revenue);
    }
    expect(paged.find(x => x.code === 'KHDEMO3').current_debt).toBe(600);
  });

  it('q escapes LIKE wildcards, ignores case and matches Vietnamese text', async () => {
    expect((await service.findPage({ page: 1, pageSize: 10, q: '%' }, null)).total).toBe(1);
    expect((await service.findPage({ page: 1, pageSize: 10, q: '_' }, null)).total).toBe(1);
    expect((await service.findPage({ page: 1, pageSize: 10, q: 'khdemo2' }, null)).total).toBe(1);
    expect((await service.findPage({ page: 1, pageSize: 10, q: 'ĐẶNG' }, null)).total).toBe(1);
    expect((await service.findPage({ page: 1, pageSize: 10, q: "x' OR 1=1 --" }, null)).total).toBe(0);
  });

  it('inactive customers are hidden unless include_inactive', async () => {
    const all = await service.findPage({ page: 1, pageSize: 100, includeInactive: true }, null);
    const act = await service.findPage({ page: 1, pageSize: 100 }, null);
    expect(all.total).toBe(act.total + 1);
  });

  it('scope applies to both items and total', async () => {
    const legacy: any[] = (await scoped.findAll({}, { id: 1, groupId: 1 } as any)) as any[];
    const r = await scoped.findPage({ page: 1, pageSize: 2 }, { id: 1, groupId: 1 } as any);
    expect(r.total).toBe(legacy.length);
    expect(r.total).toBeGreaterThan(0);
    expect(r.items.every((c: any) => c.id % 2 === 0)).toBe(true);
    expect(idsOf(r.items)).toEqual(idsOf(legacy).slice(0, 2));
  });
});
