import { DataSource, QueryRunner } from 'typeorm';
import { ENTITIES } from '../entities';
import { SalesOrderPostCreateAttempts1795718820000 } from '../migrations/1795718820000-SalesOrderPostCreateAttempts';

describe('SalesOrderPostCreateAttempts migration (1795718820000)', () => {
  it('registers post-create retry columns at the end of sales_orders entity', async () => {
    const ds = new DataSource({ type: 'postgres', entities: ENTITIES });
    await (ds as any).buildMetadatas();

    const meta = ds.getMetadata('sales_orders');
    const colNames = meta.columns.map((c) => c.databaseName);
    expect(colNames.slice(-4)).toEqual(['post_create_attempts', 'post_create_last_attempt_at', 'confirmed_estimate', 'internal_note']);
    expect(meta.columns.at(-2)).toMatchObject({ type: 'jsonb', isNullable: true });
    expect(meta.columns.at(-1)).toMatchObject({ databaseName: 'internal_note', type: 'text', isNullable: true });
    expect(ds.getMetadata('goods_receipt_items').columns.at(-1)).toMatchObject({
      databaseName: 'receipt_cost_snapshot', type: 'jsonb', isNullable: true,
    });
    const byName = (n: string) => meta.columns.find((c) => c.databaseName === n)!;
    expect(byName('post_create_attempts')).toMatchObject({ type: 'int', isNullable: false, default: 0 });
    expect(byName('post_create_last_attempt_at')).toMatchObject({ type: 'timestamp', isNullable: true });
    expect(byName('post_create_last_attempt_at').default).toBeUndefined();
  });

  it('adds and drops the columns cleanly', async () => {
    const migration = new SalesOrderPostCreateAttempts1795718820000();
    const queries: string[] = [];
    const runner = {
      query: async (sql: string) => {
        queries.push(sql);
        return [];
      },
    } as unknown as QueryRunner;

    await migration.up(runner);
    await migration.down(runner);

    expect(queries[0]).toContain(`ADD "post_create_attempts" integer NOT NULL DEFAULT '0'`);
    expect(queries[0]).toContain('ADD "post_create_last_attempt_at" TIMESTAMP');
    expect(queries[1]).toContain('DROP COLUMN "post_create_last_attempt_at"');
    expect(queries[1]).toContain('DROP COLUMN "post_create_attempts"');
  });
});
