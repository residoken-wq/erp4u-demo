import { DataSource } from 'typeorm';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { buildDataSourceOptions } from '../../database/data-source';
import { Customer, CustomerType } from '../customer.entity';
import { promoteLeadToCustomer } from '../promote-lead';

describe('promoteLeadToCustomer trên Postgres', () => {
  jest.setTimeout(120_000);
  const schema = 'promote_lead_' + process.pid + '_' + Date.now();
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

  const make = (code: string, type: CustomerType, lead_status: string | null) => {
    const repo = ds.getRepository(Customer);
    return repo.save(repo.create({ code, name: `Khách hàng ${code}`, type, lead_status } as any) as any as Customer);
  };
  const reload = (id: number) => ds.getRepository(Customer).findOneOrFail({ where: { id } });
  const promote = (id: number | null | undefined) =>
    ds.transaction(manager => promoteLeadToCustomer(manager, id));

  it('LEAD thành CUSTOMER và giữ lead_status đang có', async () => {
    const c = await make('DEMO-PL-01', CustomerType.LEAD, 'QUALIFIED');
    await promote(c.id);
    const after = await reload(c.id);
    expect(after.type).toBe(CustomerType.CUSTOMER);
    expect(after.lead_status).toBe('QUALIFIED');
  });

  it('lead_status null thành NEW', async () => {
    const c = await make('DEMO-PL-02', CustomerType.LEAD, null);
    await promote(c.id);
    const after = await reload(c.id);
    expect(after.type).toBe(CustomerType.CUSTOMER);
    expect(after.lead_status).toBe('NEW');
  });

  it('CUSTOMER không đổi, kể cả lead_status null', async () => {
    const c = await make('DEMO-PL-03', CustomerType.CUSTOMER, null);
    await promote(c.id);
    const after = await reload(c.id);
    expect(after.type).toBe(CustomerType.CUSTOMER);
    expect(after.lead_status).toBeNull();
  });

  it('gọi lần hai không đổi gì', async () => {
    const c = await make('DEMO-PL-04', CustomerType.LEAD, 'NEGOTIATION');
    await promote(c.id);
    const first = await reload(c.id);
    await promote(c.id);
    const second = await reload(c.id);
    expect(second.type).toBe(CustomerType.CUSTOMER);
    expect(second.lead_status).toBe('NEGOTIATION');
    expect(second.updated_at).toEqual(first.updated_at);
  });

  it('không có customerId thì không lỗi và không ghi gì', async () => {
    await expect(promote(null)).resolves.toBeUndefined();
    await expect(promote(undefined)).resolves.toBeUndefined();
  });
});
