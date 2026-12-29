import { DataSource } from 'typeorm';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { buildDataSourceOptions } from '../../database/data-source';
import { SalesOrder } from '../../sales/sales-order.entity';
import { Transaction } from '../../finance/transaction.entity';
import { SalesOwnerScopeService } from '../../system/sales-owner-scope.service';
import { Customer, CustomerType } from '../customer.entity';
import { CustomerCreditVisibilityInterceptor } from '../customer-credit-visibility.interceptor';
import { lastValueFrom, of } from 'rxjs';
import { CustomerContact } from '../customer-contact.entity';
import { CustomersService } from '../customers.service';
import { CustomersController } from '../customers.controller';
import { customerPhoneHash } from '../customer-phone-hash';

// Scope THẬT (SalesOwnerScopeService), không mock lọc id. CI chạy; không chạy ở máy local.
describe('Customers paging — real owner scope & debt parity (PAGING-PR1-FIX)', () => {
  jest.setTimeout(120_000);

  const schema = `paging1s_${process.pid}_${Date.now()}`;
  let ds: DataSource;
  let created = false;
  let open: CustomersService; // scope tắt
  let scoped: CustomersService; // scope bật
  let customers: ReturnType<DataSource['getRepository']>;
  const me = { id: 501, groupId: 7 };
  const other = 502;
  const idByCode: Record<string, number> = {};

  const make = (enabled: boolean, scopeAll = false) => {
    const scope = new SalesOwnerScopeService(
      { getValue: async () => (enabled ? 'true' : 'false') } as any,
      { hasAny: async () => scopeAll } as any,
    );
    return new CustomersService(
      ds.getRepository(Customer), ds.getRepository(CustomerContact), null as any, null as any,
      ds.getRepository(Transaction), null as any, undefined, scope,
    );
  };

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
    // Schema tạm: bỏ FK assigned_to_id -> users để khỏi phải dựng user.
    const fks: { conrelid: string; conname: string }[] = await ds.query(
      `SELECT conrelid::regclass::text AS conrelid, conname FROM pg_constraint c
       JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
       WHERE c.contype = 'f' AND a.attname = 'assigned_to_id'
         AND c.connamespace = (SELECT oid FROM pg_namespace WHERE nspname = $1)`, [schema]);
    for (const fk of fks) await ds.query(`ALTER TABLE ${fk.conrelid} DROP CONSTRAINT "${fk.conname}"`);

    customers = ds.getRepository(Customer);
    open = make(false);
    scoped = make(true);

    const defs: Partial<Customer>[] = [
      { code: 'S-MINE-1', name: 'Khách hàng Demo 01', assigned_to_id: me.id, phone_hash: customerPhoneHash('0900000001') },
      { code: 'S-MINE-2', name: 'Khách hàng Demo 02', assigned_to_id: me.id, type: CustomerType.CUSTOMER },
      { code: 'S-OTHER-1', name: 'Khách hàng Demo 03', assigned_to_id: other },
      { code: 'S-NONE-1', name: 'Khách hàng Demo 04' },
      { code: 'S-BS', name: 'Gạch \\ Demo', assigned_to_id: me.id },
    ];
    const saved = await customers.save(defs as Customer[]);
    saved.forEach(c => { idByCode[c.code] = c.id; });
    // Con của mình có mẹ ngoài quyền.
    const child = await customers.save({
      code: 'S-CHILD', name: 'Khách hàng Demo 05', assigned_to_id: me.id, parent_id: idByCode['S-OTHER-1'],
    } as any as Customer);
    idByCode['S-CHILD'] = child.id;

    const orders = ds.getRepository(SalesOrder);
    const o = (code: string, customer: string, owner: number | null, status: string, total: number, paid: number) =>
      ({ order_code: code, customer_id: idByCode[customer], assigned_to_id: owner, status, total_amount: total, paid_amount: paid }) as any;
    await orders.save([
      o('SO-S-1', 'S-MINE-1', me.id, 'COMPLETED', 1000.5, 400.25),
      o('SO-S-2', 'S-MINE-1', me.id, 'COMPLETED', 250.75, 0),
      o('SO-S-3', 'S-MINE-1', me.id, 'CANCELLED', 999, 0),
      o('SO-S-4', 'S-MINE-1', me.id, 'QUOTATION', 777, 0),
      o('SO-S-5', 'S-MINE-1', other, 'COMPLETED', 5000, 0), // đơn khác chủ
      o('SO-S-6', 'S-MINE-2', me.id, 'COMPLETED', 300.1, 300.1),
    ]);
    // Nhiều liên hệ cho một khách: không được nhân bản dòng/đơn.
    const contacts = ds.getRepository(CustomerContact);
    await contacts.save([1, 2, 3].map(n => ({
      full_name: `Liên hệ Demo ${n}`, phone: `090000010${n}`, email: `lh${n}@example.com`,
      customer: { id: idByCode['S-MINE-1'] },
    })) as any);
  });

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    try {
      if (created) await ds.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await ds.destroy();
    }
  });

  const codes = (rows: any[]) => rows.map(r => r.code).sort();

  it('actor null ⇒ không thấy khách nào khi scope bật', async () => {
    const r = await scoped.findPage({ page: 1, pageSize: 50 }, null);
    expect(r).toEqual({ items: [], total: 0 });
  });

  it('chỉ thấy khách của mình; total khớp findAll; đơn khác chủ không vào công nợ', async () => {
    const legacy: any[] = (await scoped.findAll({}, me)) as any[];
    const r = await scoped.findPage({ page: 1, pageSize: 50 }, me);
    expect(codes(r.items)).toEqual(codes(legacy));
    expect(r.total).toBe(legacy.length);
    expect(codes(r.items)).not.toContain('S-OTHER-1');
    expect(codes(r.items)).not.toContain('S-NONE-1');
    const mine1: any = r.items.find((c: any) => c.code === 'S-MINE-1');
    expect(mine1.total_revenue).toBe(1251.25);
    expect(mine1.current_debt).toBe(851); // 1000.5-400.25 + 250.75
  });

  it('mẹ ngoài quyền bị gỡ khỏi khách con', async () => {
    const r = await scoped.findPage({ page: 1, pageSize: 50 }, me);
    const child: any = r.items.find((c: any) => c.code === 'S-CHILD');
    expect(child).toBeDefined();
    expect(child.parent ?? null).toBeNull();
  });

  it('người phụ trách đổi giữa hai bước ⇒ không trả khách đó', async () => {
    const target = idByCode['S-MINE-2'];
    const proto = require('typeorm').SelectQueryBuilder.prototype;
    const realGetRaw = proto.getRawMany;
    // Bước chọn id chạy bình thường (khách còn của mình), rồi đổi chủ trước bước nạp chi tiết.
    const spy = jest.spyOn(proto, 'getRawMany').mockImplementationOnce(async function (this: any) {
      const rows = await realGetRaw.call(this);
      await customers.update({ id: target }, { assigned_to_id: other });
      return rows;
    });
    try {
      const r = await scoped.findPage({ page: 1, pageSize: 50 }, me);
      expect(r.total).toBeGreaterThan(0);
      expect(r.items.find((c: any) => c.id === target)).toBeUndefined();
    } finally {
      spy.mockRestore();
      await customers.update({ id: target }, { assigned_to_id: me.id });
    }
  });

  it('type, phone_hash (+84 / 0), dấu \\ trong q', async () => {
    expect((await scoped.findPage({ page: 1, pageSize: 10, type: CustomerType.CUSTOMER }, me)).total).toBe(1);
    expect(codes((await scoped.findPage({ page: 1, pageSize: 10, q: '0900000001' }, me)).items)).toEqual(['S-MINE-1']);
    expect(codes((await scoped.findPage({ page: 1, pageSize: 10, q: '+84900000001' }, me)).items)).toEqual(['S-MINE-1']);
    expect(codes((await scoped.findPage({ page: 1, pageSize: 10, q: '\\' }, me)).items)).toEqual(['S-BS']);
    expect((await scoped.findPage({ page: 1, pageSize: 10, q: '\\%' }, me)).total).toBe(0);
  });

  it('q không bị trim làm đổi tập; q toàn khoảng trắng = không lọc', async () => {
    const all = await open.findPage({ page: 1, pageSize: 50 }, null);
    const blank = await open.findPage({ page: 1, pageSize: 50, q: '   ' }, null);
    expect(blank.total).toBe(all.total);
    // "Demo 0" có khoảng trắng bên trong: khớp; "Demo  0" (2 khoảng trắng) thì không.
    expect((await open.findPage({ page: 1, pageSize: 50, q: 'Demo 0' }, null)).total).toBeGreaterThan(0);
    expect((await open.findPage({ page: 1, pageSize: 50, q: 'Demo  0' }, null)).total).toBe(0);
    // khoảng trắng cuối là một phần chuỗi: "Demo 01 " không khớp tên kết thúc bằng "Demo 01"
    expect((await open.findPage({ page: 1, pageSize: 50, q: 'Demo 01 ' }, null)).total).toBe(0);
    // SĐT có khoảng trắng vẫn chuẩn hoá để tìm theo hash
    expect(codes((await open.findPage({ page: 1, pageSize: 50, q: ' 090 000 0001 ' }, null)).items)).toEqual(['S-MINE-1']);
  });

  it('credit_balance bị ẩn qua controller khi thiếu FINANCE:view', async () => {
    await customers.update({ id: idByCode['S-MINE-1'] }, { credit_balance: 123 } as any);
    const mk = (allow: boolean) => new CustomersController(scoped, { hasAny: async () => allow } as any);
    const req = { user: { ...me } };
    const hidden: any = await mk(false).findAll(undefined, undefined, undefined, req, undefined, undefined, '1', '10');
    expect(hidden.items.length).toBeGreaterThan(0);
    for (const row of hidden.items) expect(row).not.toHaveProperty('credit_balance');
    const shown: any = await mk(true).findAll(undefined, undefined, undefined, req, undefined, undefined, '1', '10');
    expect(Number(shown.items.find((c: any) => c.code === 'S-MINE-1').credit_balance)).toBe(123);
  });

  it('credit_balance của công ty mẹ (quan hệ lồng) cũng bị ẩn qua interceptor khi thiếu FINANCE:view', async () => {
    const parent = await customers.save({ code: 'S-PARENT', name: 'Khách hàng Demo 06', assigned_to_id: me.id } as any) as Customer;
    await customers.update({ id: parent.id }, { credit_balance: 456 } as any);
    const kid = await customers.save({ code: 'S-KID', name: 'Khách hàng Demo 07', assigned_to_id: me.id, parent_id: parent.id } as any) as Customer;
    try {
      const run = async (allow: boolean) => {
        const req: any = { method: 'GET', user: { ...me, group_id: 1 } };
        const ctx: any = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => req }) };
        const icp = new CustomerCreditVisibilityInterceptor({ hasAny: async () => allow } as any);
        const page = await scoped.findPage({ page: 1, pageSize: 50, q: 'Demo 07' }, me);
        const obs = await icp.intercept(ctx, { handle: () => of(page) });
        return (await lastValueFrom(obs)) as any;
      };
      const hidden = await run(false);
      const row = hidden.items.find((c: any) => c.code === 'S-KID');
      expect(row?.parent?.id).toBe(parent.id);
      expect(row.parent).not.toHaveProperty('credit_balance');
      const shown = await run(true);
      expect(Number(shown.items.find((c: any) => c.code === 'S-KID').parent.credit_balance)).toBe(456);
    } finally {
      await customers.delete({ id: kid.id });
      await customers.delete({ id: parent.id });
    }
  });

  it('công nợ: nhiều trang cỡ nhỏ, mỗi khách = bản không phân trang', async () => {
    const legacy: any[] = (await open.findAll({}, null)) as any[];
    const got: any[] = [];
    for (let page = 1; page <= 10; page++) {
      const r = await open.findPage({ page, pageSize: 2 }, null);
      if (!r.items.length) break;
      got.push(...r.items);
    }
    expect(got.map(c => c.id)).toEqual(legacy.map(c => c.id)); // không trùng/thiếu qua trang
    for (const row of legacy) {
      const p = got.find(x => x.id === row.id);
      expect(p.current_debt).toBe(row.current_debt);
      expect(p.total_revenue).toBe(row.total_revenue);
      expect(p.opening_debt).toBe(row.opening_debt);
      expect((p.contacts ?? []).length).toBe((row.contacts ?? []).length);
    }
    const m1 = got.find(c => c.code === 'S-MINE-1');
    expect(m1.contacts).toHaveLength(3);
    expect(m1.current_debt).toBe(851 + 5000); // scope tắt: tính cả đơn khác chủ SO-S-5
    // đơn CANCELLED / QUOTATION không vào công nợ
    expect(m1.total_revenue).toBe(1000.5 + 250.75 + 5000);
  });
});
