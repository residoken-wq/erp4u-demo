import { DataSource } from 'typeorm';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { buildDataSourceOptions } from '../data-source';
import { PromoteLeadsWithOrders1796178820000 } from '../migrations/1796178820000-PromoteLeadsWithOrders';

describe('Migration 1796178820000 (PromoteLeadsWithOrders) trên Postgres', () => {
  jest.setTimeout(120_000);
  const schema = 'promote_old_' + process.pid + '_' + Date.now();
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

  const runUp = async () => {
    const runner = ds.createQueryRunner();
    try {
      await runner.startTransaction();
      await new PromoteLeadsWithOrders1796178820000().up(runner);
      await runner.commitTransaction();
    } finally {
      await runner.release();
    }
  };

  // [mã, loại, lead_status, các đơn [trạng thái, đã xác nhận], loại sau, lead_status sau]
  const cases: [string, string, string | null, [string, boolean][], string, string | null][] = [
    ['CONFIRMED', 'LEAD', 'QUALIFIED', [['SO_CONFIRMED', true]], 'CUSTOMER', 'QUALIFIED'],
    ['COMPLETED', 'LEAD', null, [['COMPLETED', false]], 'CUSTOMER', 'NEW'],
    ['DEPOSITED', 'LEAD', 'LOST', [['DEPOSITED', false]], 'CUSTOMER', 'LOST'],
    ['IN_PRODUCTION', 'LEAD', 'NEW', [['IN_PRODUCTION', false]], 'CUSTOMER', 'NEW'],
    ['PLANNED', 'LEAD', 'NEW', [['PLANNED', false]], 'CUSTOMER', 'NEW'],
    ['PARTIAL', 'LEAD', 'NEW', [['PARTIAL_DELIVERY', false]], 'CUSTOMER', 'NEW'],
    ['DELIVERED', 'LEAD', 'NEW', [['DELIVERED', false]], 'CUSTOMER', 'NEW'],
    ['SAMPLE-CONFIRMED', 'LEAD', 'NEW', [['SAMPLE_APPROVED', true]], 'CUSTOMER', 'NEW'],
    ['MIXED', 'LEAD', 'WON', [['CANCELLED', true], ['QUOTATION', false], ['DELIVERED', true], ['COMPLETED', true]], 'CUSTOMER', 'WON'],
    ['NO-ORDER', 'LEAD', null, [], 'LEAD', null],
    ['QUOTE', 'LEAD', null, [['QUOTATION', false]], 'LEAD', null],
    ['PENDING', 'LEAD', 'NEW', [['SO_PENDING', false]], 'LEAD', 'NEW'],
    ['SAMPLE', 'LEAD', 'NEW', [['SAMPLE_APPROVED', false]], 'LEAD', 'NEW'],
    ['CANCELLED', 'LEAD', 'NEW', [['CANCELLED', true]], 'LEAD', 'NEW'],
    ['ALREADY', 'CUSTOMER', null, [['COMPLETED', true]], 'CUSTOMER', null],
  ];

  it('chỉ chuyển khách có đơn chốt, ghi nhật ký một dòng mỗi khách, chạy lại không đổi gì', async () => {
    for (const [code, type, leadStatus, orders] of cases) {
      const [{ id }] = await ds.query(
        `INSERT INTO "customers" ("code", "name", "type", "lead_status", "updated_at")
         VALUES ($1::varchar, 'Khách hàng Test ' || $1::varchar, $2, $3, '2026-01-01') RETURNING "id"`,
        [code, type, leadStatus],
      );
      for (const [i, [status, confirmed]] of orders.entries()) {
        await ds.query(
          `INSERT INTO "sales_orders" ("order_code", "customer_id", "status", "confirmed_at") VALUES ($1, $2, $3, $4)`,
          [`DEMO-${code}-${i}`, id, status, confirmed ? new Date() : null],
        );
      }
    }
    // Đơn sản xuất nội bộ không gắn khách.
    await ds.query(`INSERT INTO "sales_orders" ("order_code", "status") VALUES ('DEMO-INTERNAL', 'COMPLETED')`);

    await runUp();

    const rows = await ds.query(
      `SELECT "code", "type", "lead_status", "updated_at" = '2026-01-01'::timestamp AS "same_time" FROM "customers"`);
    const actual = Object.fromEntries(rows.map((r: any) => [r.code, [r.type, r.lead_status, r.same_time]]));
    expect(actual).toEqual(Object.fromEntries(cases.map(c => [c[0], [c[4], c[5], true]])));

    const readLogs = () => ds.query(
      `SELECT c."code", l."details" FROM "activity_logs" l JOIN "customers" c ON c."id"::text = l."entity_id"
       WHERE l."module" = 'CUSTOMERS' AND l."action" = 'PROMOTE_LEAD' ORDER BY c."code"`);
    const logs = await readLogs();
    const moved = cases.filter(c => c[1] === 'LEAD' && c[4] === 'CUSTOMER');
    expect(logs).toEqual(moved.map(c => ({
      code: c[0],
      details: { old: { type: 'LEAD', lead_status: c[2] }, new: { type: 'CUSTOMER', lead_status: c[5] } },
    })).sort((a, b) => (a.code < b.code ? -1 : 1)));

    await runUp();
    expect(await readLogs()).toHaveLength(moved.length);
  });
});
