import { Global, HttpStatus, INestApplication, Module } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import type { Request } from 'express';
import * as request from 'supertest';
import { DataSource, EntityManager } from 'typeorm';
import { Erp4uCoreModule } from '../../erp4u-core.module';
import { buildDataSourceOptions } from '../../database/data-source';
import {
  DEFAULT_TENANT_CONTEXT,
  TenantContext,
} from '../../common/tenancy/tenant-context';
import {
  TENANT_REGISTRY,
  TenantRegistry,
} from '../../common/tenancy/tenant-registry.interface';
import {
  TENANT_RESOLVER,
  TenantResolver,
} from '../../common/tenancy/tenant-resolver.interface';
import { installTenantConnectionHook } from '../../common/tenancy/tenant-connection.hook';
import {
  DESIGN_ORDER_HOOKS,
  DesignOrderHooks,
} from '../../common/extension-points';
import { RateLimitService } from '../../common/security/rate-limit';
import { costPart, snapshot } from '../../common/cost-snapshot/snapshot';
import { Customer, CustomerType } from '../../customers/customer.entity';
import { CustomerContact } from '../../customers/customer-contact.entity';
import { Product } from '../../products/product.entity';
import { stopBackgroundJobs } from '../../test-utils/stop-background-jobs';

const TENANT_SCHEMA =
  'tenant_portal_sec_' + randomUUID().replace(/-/g, '').slice(0, 12);
const TENANT_PORTAL: TenantContext = {
  tenantId: TENANT_SCHEMA,
  schema: TENANT_SCHEMA,
};

async function runMigrationsForSchema(schema: string): Promise<void> {
  const ds = new DataSource(
    buildDataSourceOptions(process.env, {
      schema,
      synchronize: false,
      migrationsRun: false,
      extra: {
        options: `-c search_path=${schema},public`,
      },
    }),
  );
  await ds.initialize();
  try {
    installTenantConnectionHook(ds);
    await TenantContext.run({ tenantId: schema, schema }, async () => {
      await ds.runMigrations();
    });
  } finally {
    await ds.destroy();
  }
}

/**
 * Open-core chỉ định nghĩa giao diện DESIGN_ORDER_HOOKS (module triển khai nằm ở gói ngoài).
 * Adapter test đọc/ghi trực tiếp bảng design_orders trên PostgreSQL trong transaction hiện tại.
 */
@Global()
@Module({
  providers: [
    {
      provide: DESIGN_ORDER_HOOKS,
      inject: [DataSource],
      useFactory: (dataSource: DataSource): DesignOrderHooks => ({
        async createDesignOrder() {
          throw new Error('createDesignOrder is not used in portal-quote-security.int-spec');
        },
        async getDesignOrderByUuid(uuid: string, manager?: EntityManager) {
          const m = manager ?? dataSource.manager;
          return (
            (await m.findOne('DesignOrder', {
              where: { uuid },
              relations: ['customer'],
            })) ?? null
          );
        },
        async updateDesignOrderStatus(
          id: number,
          status: string,
          manager?: EntityManager,
        ) {
          const m = manager ?? dataSource.manager;
          await m.update('DesignOrder', { id }, { status });
          return m.findOneBy('DesignOrder', { id });
        },
      }),
    },
  ],
  exports: [DESIGN_ORDER_HOOKS],
})
class TestDesignOrderHooksModule {}

const FORBIDDEN_QUOTE_KEYS = [
  'expected_cost_snapshot',
  'internal_note',
  'cost_price',
  'total_cost',
  'profit',
  'profit_margin',
  'gross_profit',
  'expected_profit',
  'cogs',
];

const FORBIDDEN_ACTION_CONTACT_KEYS = [
  'phone',
  'email',
  'contact_phone',
  'receiver_phone',
  'vat_email',
  'einvoice_email',
];

function collectKeyPaths(
  data: unknown,
  forbidden: readonly string[],
  path = '$',
): string[] {
  if (data === null || data === undefined || typeof data !== 'object') {
    return [];
  }
  if (Array.isArray(data)) {
    return data.flatMap((item, idx) =>
      collectKeyPaths(item, forbidden, `${path}[${idx}]`),
    );
  }
  return Object.entries(data as Record<string, unknown>).flatMap(([k, v]) => [
    ...(forbidden.includes(k) ? [`${path}.${k}`] : []),
    ...collectKeyPaths(v, forbidden, `${path}.${k}`),
  ]);
}

function assertActionResponseHasNoContactInfo(body: unknown) {
  expect(collectKeyPaths(body, FORBIDDEN_ACTION_CONTACT_KEYS)).toEqual([]);
  const serialized = JSON.stringify(body).toLowerCase();
  for (const needle of [
    '0900000001',
    '+84900000001',
    '0900000002',
    '0900000003',
    'test01@example.com',
    'test02@example.com',
    'contact01@example.com',
    '@example.com',
  ]) {
    expect(serialized).not.toContain(needle);
  }
}

describe('Portal Quote & Design Order Security (Integration - P16-PORTAL-INT)', () => {
  jest.setTimeout(120_000);

  let adminDs: DataSource;
  let dataSource: DataSource;
  let app: INestApplication;
  let rateLimitService: RateLimitService;
  let dbAvailable = false;

  let quoteUuid: string;
  let designOrderPhoneUuid: string;
  let designOrderPhoneId: number;
  let designOrderReversePhoneUuid: string;
  let designOrderReversePhoneId: number;
  let designOrderEmailUuid: string;
  let designOrderEmailId: number;
  let designOrderContactPhoneUuid: string;
  let designOrderContactPhoneId: number;
  let designOrderRejectUuid: string;
  let designOrderRejectId: number;

  const headerTenantResolver: TenantResolver = {
    async resolve(req: Request): Promise<TenantContext> {
      const headerVal = req.headers['x-test-tenant'];
      const raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
      if (raw === TENANT_SCHEMA) return TENANT_PORTAL;
      return DEFAULT_TENANT_CONTEXT;
    },
  };

  const testTenantRegistry: TenantRegistry = {
    async list(): Promise<TenantContext[]> {
      return [TENANT_PORTAL];
    },
  };

  const publicGet = (path: string) =>
    request(app.getHttpServer())
      .get(path)
      .set('X-Test-Tenant', TENANT_SCHEMA);

  const publicPost = (path: string) =>
    request(app.getHttpServer())
      .post(path)
      .set('X-Test-Tenant', TENANT_SCHEMA);

  beforeAll(async () => {
    const isCiOrHost = Boolean(process.env.CI || process.env.DB_HOST);

    try {
      process.env.DB_AUTO_MIGRATE = 'false';
      process.env.SEED_ON_BOOT = 'false';

      adminDs = new DataSource(
        buildDataSourceOptions(process.env, {
          entities: [],
          migrations: [],
          synchronize: false,
          migrationsRun: false,
        }),
      );
      await adminDs.initialize();
      dbAvailable = true;
    } catch (err) {
      if (isCiOrHost) {
        throw new Error(
          `PostgreSQL connection failed in CI/DB_HOST environment: ${(err as Error).message}`,
        );
      }
      console.warn('Skipping integration tests: local PostgreSQL not available.');
      return;
    }

    await adminDs.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp" SCHEMA public`);
    await adminDs.query(`DROP SCHEMA IF EXISTS "${TENANT_SCHEMA}" CASCADE`);
    await adminDs.query(`CREATE SCHEMA "${TENANT_SCHEMA}"`);

    await runMigrationsForSchema(TENANT_PORTAL.schema);

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [
        Erp4uCoreModule.forRoot({
          plugins: [TestDesignOrderHooksModule],
        }),
      ],
    })
      .overrideProvider(TENANT_RESOLVER)
      .useValue(headerTenantResolver)
      .overrideProvider(TENANT_REGISTRY)
      .useValue(testTenantRegistry)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    stopBackgroundJobs(app);

    dataSource = moduleRef.get(DataSource);
    rateLimitService = moduleRef.get(RateLimitService);

    await TenantContext.run(TENANT_PORTAL, async () => {
      const customerRepo = dataSource.getRepository(Customer);
      const productRepo = dataSource.getRepository(Product);
      const salesOrderRepo = dataSource.getRepository<Record<string, any>>('SalesOrder');
      const salesItemRepo = dataSource.getRepository<Record<string, any>>('SalesOrderItem');
      const designRepo = dataSource.getRepository<Record<string, any>>('DesignOrder');

      // Khách hàng 1: DB lưu +84900000001 (để kiểm chuẩn hóa khi khách nhập 0900000001) + email + người liên hệ
      const customer1 = await customerRepo.save(
        customerRepo.create({
          code: 'KH-PORTAL-01',
          name: 'Khách Test 01',
          type: CustomerType.CUSTOMER,
          email: 'test01@example.com',
          phone: '+84900000001',
          contacts: [
            Object.assign(new CustomerContact(), {
              full_name: 'Liên hệ Test 01',
              job_title: 'Phụ trách đặt hàng',
              phone: '0900000002',
              email: 'contact01@example.com',
            }),
          ],
        }),
      );

      // Khách hàng 2: DB lưu 0900000003 (để kiểm chiều ngược lại khi khách nhập +84900000003)
      const customer2 = await customerRepo.save(
        customerRepo.create({
          code: 'KH-PORTAL-02',
          name: 'Khách Test 02',
          type: CustomerType.CUSTOMER,
          email: 'test02@example.com',
          phone: '0900000003',
        }),
      );

      const product = await productRepo.save(
        productRepo.create({
          sku: 'SKU-PORTAL-TEST-01',
          name: 'Sản phẩm Test Portal 01',
          unit: 'cái',
          base_price: 500000,
          cost_price: 300000,
          profit_margin: 40,
          is_active: true,
        }),
      );

      quoteUuid = randomUUID();
      const quote = await salesOrderRepo.save(
        salesOrderRepo.create({
          uuid: quoteUuid,
          order_code: 'BG-PORTAL-TEST-01',
          customer_id: customer1.id,
          customer_name: 'Khách Test 01',
          status: 'QUOTATION',
          note: 'Ghi chú gửi khách Demo',
          internal_note: 'Ghi chú nội bộ cấp đơn — không được ra portal',
          total_amount: 1000000,
          total_cost: 600000,
        }),
      );

      await salesItemRepo.save(
        salesItemRepo.create({
          order_id: quote.id,
          position: 0,
          sku: 'SKU-PORTAL-TEST-01',
          product_id: product.id,
          quantity: 2,
          unit_price: 500000,
          subtotal: 1000000,
          total_price: 1000000,
          customer_note: 'Ghi chú dòng gửi khách Demo',
          internal_note: 'Ghi chú nội bộ cấp dòng — không được ra portal',
          expected_cost_snapshot: snapshot(
            'SO_CONFIRMATION',
            new Date(),
            product.id,
            2,
            0,
            300000,
            [costPart('MATERIAL', null, 2, 150000)],
          ),
        }),
      );

      const makeDesignOrder = async (code: string, customerId: number) => {
        const uuid = randomUUID();
        const saved = await designRepo.save(
          designRepo.create({
            code,
            uuid,
            customer_id: customerId,
            school_name: 'Khách Test 01',
            contact_person: 'Người liên hệ Test 01',
            contact_phone: '0900000001',
            product_type: 'Áo đồng phục Demo',
            quantity: 10,
            status: 'DEMO_SENT',
          }),
        );
        return saved;
      };

      const doPhone = await makeDesignOrder('TK-PORTAL-01', customer1.id);
      designOrderPhoneUuid = doPhone.uuid;
      designOrderPhoneId = doPhone.id;

      const doReversePhone = await makeDesignOrder('TK-PORTAL-02', customer2.id);
      designOrderReversePhoneUuid = doReversePhone.uuid;
      designOrderReversePhoneId = doReversePhone.id;

      const doEmail = await makeDesignOrder('TK-PORTAL-03', customer1.id);
      designOrderEmailUuid = doEmail.uuid;
      designOrderEmailId = doEmail.id;

      const doContact = await makeDesignOrder('TK-PORTAL-04', customer1.id);
      designOrderContactPhoneUuid = doContact.uuid;
      designOrderContactPhoneId = doContact.id;

      const doReject = await makeDesignOrder('TK-PORTAL-05', customer1.id);
      designOrderRejectUuid = doReject.uuid;
      designOrderRejectId = doReject.id;
    });
  });

  beforeEach(async () => {
    if (rateLimitService) {
      await rateLimitService.clearAll();
    }
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (adminDs && adminDs.isInitialized) {
      await adminDs.query(`DROP SCHEMA IF EXISTS "${TENANT_SCHEMA}" CASCADE`);
      await adminDs.destroy();
    }
  });

  it('GET /api/public/portal/quote/:uuid loại bỏ expected_cost_snapshot, internal_note và trường giá vốn ở mọi cấp JSON', async () => {
    if (!dbAvailable) return;

    const res = await publicGet(`/api/public/portal/quote/${quoteUuid}`).expect(
      HttpStatus.OK,
    );

    expect(res.body.order_code).toBe('BG-PORTAL-TEST-01');
    expect(res.body.note).toBe('Ghi chú gửi khách Demo');
    expect(Array.isArray(res.body.items)).toBe(true);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].sku).toBe('SKU-PORTAL-TEST-01');
    expect(Number(res.body.items[0].unit_price)).toBe(500000);
    expect(res.body.items[0].customer_note).toBe('Ghi chú dòng gửi khách Demo');

    const leakedKeys = collectKeyPaths(res.body, FORBIDDEN_QUOTE_KEYS);
    expect(leakedKeys).toEqual([]);
  });

  it('GET đơn thiết kế theo UUID trả 200 và không lộ SĐT/email khách hàng', async () => {
    if (!dbAvailable) return;

    const res = await publicGet(`/api/public/portal/quote/${designOrderPhoneUuid}`).expect(HttpStatus.OK);
    expect(res.body).toMatchObject({
      id: designOrderPhoneId,
      is_design_order: true,
      order_code: 'TK-PORTAL-01',
      status: 'DEMO_SENT',
    });
    assertActionResponseHasNoContactInfo(res.body);
  });

  it('GET đơn thiết kế không rò khoá nội bộ/giá vốn ở mọi cấp JSON', async () => {
    if (!dbAvailable) return;

    const res = await publicGet(`/api/public/portal/quote/${designOrderPhoneUuid}`).expect(HttpStatus.OK);
    expect(collectKeyPaths(res.body, [...FORBIDDEN_QUOTE_KEYS, 'notes', 'sample_note'])).toEqual([]);
  });

  it('Đơn thiết kế ACCEPT: thiếu verification hoặc sai SĐT => 400 và giữ nguyên trạng thái DB; đúng SĐT 0xxxxxxxxx khi DB lưu +84xxxxxxxxx => CUSTOMER_APPROVED', async () => {
    if (!dbAvailable) return;

    await publicPost(`/api/public/portal/quote/${designOrderPhoneUuid}/action`)
      .send({ action: 'ACCEPT' })
      .expect(HttpStatus.BAD_REQUEST);

    await publicPost(`/api/public/portal/quote/${designOrderPhoneUuid}/action`)
      .send({ action: 'ACCEPT', verification: '0999999999' })
      .expect(HttpStatus.BAD_REQUEST);

    const [{ status: statusAfterFailed }] = await adminDs.query(
      `SELECT "status" FROM "${TENANT_SCHEMA}"."design_orders" WHERE "id" = $1`,
      [designOrderPhoneId],
    );
    expect(statusAfterFailed).toBe('DEMO_SENT');

    const okRes = await publicPost(
      `/api/public/portal/quote/${designOrderPhoneUuid}/action`,
    )
      .send({ action: 'ACCEPT', verification: '0900000001' })
      .expect(HttpStatus.CREATED);

    expect(okRes.body).toEqual({
      id: designOrderPhoneId,
      status: 'CUSTOMER_APPROVED',
    });
    assertActionResponseHasNoContactInfo(okRes.body);

    const [{ status: statusAfterOk }] = await adminDs.query(
      `SELECT "status" FROM "${TENANT_SCHEMA}"."design_orders" WHERE "id" = $1`,
      [designOrderPhoneId],
    );
    expect(statusAfterOk).toBe('CUSTOMER_APPROVED');

    // Đã duyệt: ACCEPT lần 2 và REJECT đều bị từ chối 409, trạng thái DB giữ nguyên.
    for (const body of [
      { action: 'ACCEPT', verification: '0900000001' },
      { action: 'REJECT' },
    ]) {
      await publicPost(`/api/public/portal/quote/${designOrderPhoneUuid}/action`)
        .send(body)
        .expect(HttpStatus.CONFLICT);
    }
    const [{ status: statusAfterConflict }] = await adminDs.query(
      `SELECT "status" FROM "${TENANT_SCHEMA}"."design_orders" WHERE "id" = $1`,
      [designOrderPhoneId],
    );
    expect(statusAfterConflict).toBe('CUSTOMER_APPROVED');
  });

  it('Đơn thiết kế ACCEPT: đúng SĐT +84xxxxxxxxx khi DB lưu 0xxxxxxxxx => CUSTOMER_APPROVED và không lộ SĐT/email', async () => {
    if (!dbAvailable) return;

    const res = await publicPost(
      `/api/public/portal/quote/${designOrderReversePhoneUuid}/action`,
    )
      .send({ action: 'ACCEPT', verification: '+84 900-000-003' })
      .expect(HttpStatus.CREATED);

    expect(res.body).toEqual({
      id: designOrderReversePhoneId,
      status: 'CUSTOMER_APPROVED',
    });
    assertActionResponseHasNoContactInfo(res.body);

    const [{ status }] = await adminDs.query(
      `SELECT "status" FROM "${TENANT_SCHEMA}"."design_orders" WHERE "id" = $1`,
      [designOrderReversePhoneId],
    );
    expect(status).toBe('CUSTOMER_APPROVED');
  });

  it('Đơn thiết kế ACCEPT: đúng email khác hoa/thường => CUSTOMER_APPROVED và không lộ SĐT/email', async () => {
    if (!dbAvailable) return;

    const res = await publicPost(
      `/api/public/portal/quote/${designOrderEmailUuid}/action`,
    )
      .send({ action: 'ACCEPT', verification: '  TEST01@Example.COM  ' })
      .expect(HttpStatus.CREATED);

    expect(res.body).toEqual({
      id: designOrderEmailId,
      status: 'CUSTOMER_APPROVED',
    });
    assertActionResponseHasNoContactInfo(res.body);

    const [{ status }] = await adminDs.query(
      `SELECT "status" FROM "${TENANT_SCHEMA}"."design_orders" WHERE "id" = $1`,
      [designOrderEmailId],
    );
    expect(status).toBe('CUSTOMER_APPROVED');
  });

  it('Đơn thiết kế ACCEPT: khớp SĐT người liên hệ => CUSTOMER_APPROVED và không lộ SĐT/email', async () => {
    if (!dbAvailable) return;

    const res = await publicPost(
      `/api/public/portal/quote/${designOrderContactPhoneUuid}/action`,
    )
      .send({ action: 'ACCEPT', verification: '0900000002' })
      .expect(HttpStatus.CREATED);

    expect(res.body).toEqual({
      id: designOrderContactPhoneId,
      status: 'CUSTOMER_APPROVED',
    });
    assertActionResponseHasNoContactInfo(res.body);

    const [{ status }] = await adminDs.query(
      `SELECT "status" FROM "${TENANT_SCHEMA}"."design_orders" WHERE "id" = $1`,
      [designOrderContactPhoneId],
    );
    expect(status).toBe('CUSTOMER_APPROVED');
  });

  it('Đơn thiết kế REJECT: không cần verification vẫn đạt và response không chứa SĐT/email', async () => {
    if (!dbAvailable) return;

    const res = await publicPost(
      `/api/public/portal/quote/${designOrderRejectUuid}/action`,
    )
      .send({ action: 'REJECT' })
      .expect(HttpStatus.CREATED);

    expect(res.body).toEqual({
      id: designOrderRejectId,
      status: 'DESIGNING',
    });
    assertActionResponseHasNoContactInfo(res.body);

    const [{ status }] = await adminDs.query(
      `SELECT "status" FROM "${TENANT_SCHEMA}"."design_orders" WHERE "id" = $1`,
      [designOrderRejectId],
    );
    expect(status).toBe('DESIGNING');

    // Đang DESIGNING (không còn chờ khách): REJECT lặp lại => 409, giữ nguyên.
    await publicPost(`/api/public/portal/quote/${designOrderRejectUuid}/action`)
      .send({ action: 'REJECT' })
      .expect(HttpStatus.CONFLICT);
  });
});
