import * as ExcelJS from 'exceljs';
import { DataSource } from 'typeorm';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { buildDataSourceOptions } from '../../database/data-source';
import { UploadService } from '../../upload/upload.service';
import { Customer } from '../customer.entity';
import { CustomerContact } from '../customer-contact.entity';
import { CustomersService } from '../customers.service';

describe('Kiểm tra trùng email khách hàng trên Postgres', () => {
  jest.setTimeout(120_000);
  const schema = 'email_dup_' + process.pid + '_' + Date.now();
  let ds: DataSource;
  let created = false;
  let service: CustomersService;
  let upload: UploadService;
  let inactive: Customer;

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
    service = new CustomersService(customers, ds.getRepository(CustomerContact), null, null,
      ds.getRepository('Transaction') as any, ds.getRepository('PortalSession') as any,
      { getValue: async () => 'block' } as any);
    upload = Object.assign(Object.create(UploadService.prototype), {
      customerRepo: customers, configRepo: { findOne: async () => ({ value: 'block' }) },
    });
    inactive = await customers.save(customers.create({
      code: 'DEMO01', name: 'Khách hàng Demo 01', email: ' Demo01@example.com ', is_active: false,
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

  it('tìm cả khách ngừng dùng và loại đúng ID', async () => {
    const [row] = await ds.query('SELECT email FROM customers WHERE id = $1', [inactive.id]);
    expect(row.email).not.toContain('@');
    const email = 'demo01@example.com';
    await expect(service.checkDuplicate({ email })).resolves.toMatchObject({
      duplicateType: 'email', customer: { id: inactive.id, code: 'DEMO01' },
    });
    await expect(service.checkDuplicate({ email, excludeId: inactive.id })).resolves.toEqual({ hasDuplicate: false });
    await expect(service.create({ code: 'DEMO02', name: 'Khách hàng Demo 02', email }))
      .rejects.toThrow('Email đã tồn tại ở khách hàng khác: DEMO01');
  });

  it('cho sửa tên khi đã trùng, chặn đổi sang email trùng khác', async () => {
    const repo = ds.getRepository(Customer);
    const customer = await repo.save(repo.create({ code: 'DEMO03', name: 'Demo 03', email: 'demo03@example.com' }));
    await repo.save(repo.create({ code: 'DEMO04', name: 'Demo 04', email: 'demo03@example.com' }));
    await expect(service.update(customer.id, { name: 'Demo', email: ' Demo03@example.com ' }))
      .resolves.toMatchObject({ name: 'Demo' });
    await expect(service.update(customer.id, { email: 'demo01@example.com' }))
      .rejects.toThrow('Email đã tồn tại ở khách hàng khác: DEMO01');
  });

  it('nhập lại không báo trùng cũ, phát hiện cả email trong DB và trong file', async () => {
    const repo = ds.getRepository(Customer);
    for (const code of ['A', 'B']) {
      await repo.save(repo.create({ code, name: 'Demo ' + code, email: 'old@example.com' }));
    }
    const book = new ExcelJS.Workbook();
    book.addWorksheet('Demo').addRows([
      ['Code', 'Email'], ['A', 'OLD@example.com'], ['B', 'old@example.com'],
      ['C', 'new@example.com'], ['D', 'New@example.com'], ['E', 'demo01@example.com'],
    ]);
    const buffer = Buffer.from(await book.xlsx.writeBuffer());
    for (let i = 0; i < 2; i++) {
      const result = await upload.importCustomers(buffer);
      expect(result.count).toBe(3);
      expect(result.warnings).toEqual([]);
      expect(result.errors).toEqual([
        { row: 5, code: 'D', error: 'Trùng email với khách hàng C' },
        { row: 6, code: 'E', error: 'Trùng email với khách hàng DEMO01' },
      ]);
    }
  });
});
