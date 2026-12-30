import { DataSource } from 'typeorm';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { buildDataSourceOptions } from '../../database/data-source';
import { PortalController } from '../../public/portal.controller';
import { Customer } from '../customer.entity';
import { CustomerContact } from '../customer-contact.entity';
import { CustomersService } from '../customers.service';

describe('Đăng nhập cổng khách bằng email trên Postgres', () => {
  jest.setTimeout(120_000);

  const schema = `portal_login_${process.pid}_${Date.now()}`;
  let ds: DataSource;
  let created = false;
  let service: CustomersService;
  let portal: PortalController;
  let customer: Customer;
  const mails: Array<{ to: string; code: string }> = [];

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
    const contacts = ds.getRepository(CustomerContact);
    service = new CustomersService(
      customers, contacts, null as any, null as any, ds.getRepository('Transaction') as any,
      ds.getRepository('PortalSession') as any,
    );
    const email = {
      sendPortalOtp: async (to: string, _subject: string, html: string) => {
        mails.push({ to, code: /\b(\d{6})\b(?=\s*<\/div>)/.exec(html)![1] });
        return true;
      },
    };
    const rateLimit = {
      normalizeIdentifier: (v: unknown) => v, getClientIp: () => '127.0.0.1', buildKey: (...p: string[]) => p.join(':'),
      consume: async () => undefined, recordFailure: async () => ({ count: 1 }), reset: async () => undefined,
      getPortalOtpIpWindowMs: () => 1, getPortalOtpIpMax: () => 1,
      getPortalOtpIdentifierWindowMs: () => 1, getPortalOtpIdentifierMax: () => 1, getPortalOtpVerifyMax: () => 5,
    };
    portal = new PortalController(
      customers, contacts, ds.getRepository('PortalOtp') as any, ds.getRepository('PortalSession') as any,
      ds.getRepository('SalesOrder') as any, ds.getRepository('SystemConfig') as any,
      email as any, null as any, rateLimit as any,
    );
    customer = await customers.save(customers.create({
      code: 'KHTEST01', name: 'Khách hàng Test 01', email: 'Chinh01@Example.com',
      contacts: [
        { full_name: 'Liên hệ Test 01', email: 'lienhe01@example.com' },
        { full_name: 'Liên hệ Test 02', email: ' LienHe02@example.com ' },
        { full_name: 'Liên hệ Test 03', email: 'lienhe03@example.com' },
      ] as any,
    }));
  });

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    try {
      if (created) await ds.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await ds.destroy();
    }
  });

  const requestCode = async (email: string) => {
    mails.length = 0;
    await portal.requestOtp({ email } as any, {});
    return mails[0]?.code;
  };
  const login = async (email: string) =>
    portal.verifyOtp({ email, otp_code: await requestCode(email) } as any) as Promise<any>;
  const sessions = async () =>
    Number((await ds.query('SELECT count(*) FROM portal_sessions WHERE customer_id = $1', [customer.id]))[0].count);

  it('email lưu trong DB ở dạng mã hoá', async () => {
    const [row] = await ds.query('SELECT email FROM customers WHERE id = $1', [customer.id]);
    expect(row.email).not.toContain('@');
  });

  it.each(['chinh01@example.com', 'lienhe01@example.com', 'lienhe02@example.com', 'lienhe03@example.com'])(
    'gửi mã và đăng nhập được bằng %s', async email => {
      await expect(login(email)).resolves.toMatchObject({ success: true, customer: { id: customer.id } });
    });

  it('email cũ chưa mã hoá vẫn đăng nhập được, email lạ không được gửi mã', async () => {
    await ds.query(`INSERT INTO customers (code, name, email) VALUES ('KHTEST02', 'Khách hàng Test 02', 'cu02@example.com')`);
    await expect(login('cu02@example.com')).resolves.toMatchObject({ success: true });
    await expect(requestCode('la@example.com')).resolves.toBeUndefined();
  });

  it('sửa hồ sơ mà giữ email thì phiên còn; gỡ email thì phiên và mã cũ hết hiệu lực', async () => {
    await login('chinh01@example.com');
    const before = await sessions();
    await service.update(customer.id, { name: 'Khách hàng Test 01 mới' });
    expect(await sessions()).toBe(before);

    const code = await requestCode('lienhe03@example.com');
    await service.update(customer.id, {
      contacts: [{ full_name: 'Liên hệ Test 01', email: 'lienhe01@example.com' }],
    });
    expect(await sessions()).toBe(0);
    await expect(portal.verifyOtp({ email: 'lienhe03@example.com', otp_code: code } as any)).rejects.toMatchObject({ status: 401 });
    await expect(requestCode('lienhe03@example.com')).resolves.toBeUndefined();
    await expect(login('lienhe01@example.com')).resolves.toMatchObject({ success: true });
  });

  it('khách ngừng dùng không nhận mã và không mở được cổng thay', async () => {
    await expect(service.impersonate(customer.id)).resolves.toMatchObject({ token: expect.any(String) });
    await ds.query('UPDATE customers SET is_active = false WHERE id = $1', [customer.id]);
    await expect(requestCode('chinh01@example.com')).resolves.toBeUndefined();
    await expect(service.impersonate(customer.id)).rejects.toMatchObject({ status: 400 });
  });
});
