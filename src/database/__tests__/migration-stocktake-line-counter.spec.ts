import { DataSource, QueryRunner } from 'typeorm';
import { ENTITIES } from '../entities';
import { InventoryVoucherItemCountedBy1795938820000 } from '../migrations/1795938820000-InventoryVoucherItemCountedBy';

describe('InventoryVoucherItemCountedBy migration (1795938820000)', () => {
  it('registers counted_by_id and counted_by at the end of inventory_voucher_items entity', async () => {
    const ds = new DataSource({ type: 'postgres', entities: ENTITIES });
    await (ds as any).buildMetadatas();

    const meta = ds.getMetadata('inventory_voucher_items');
    const colNames = meta.columns.map((c) => c.databaseName);
    expect(colNames.slice(-2)).toEqual(['counted_by_id', 'counted_by']);

    const byName = (n: string) => meta.columns.find((c) => c.databaseName === n)!;
    expect(byName('counted_by_id')).toMatchObject({ type: 'integer', isNullable: true });
    expect(byName('counted_by')).toMatchObject({ type: 'varchar', isNullable: true });
    expect(byName('counted_by_id').default).toBeUndefined();
    expect(byName('counted_by').default).toBeUndefined();
  });

  it('adds columns with IF NOT EXISTS and drops them on down', async () => {
    const migration = new InventoryVoucherItemCountedBy1795938820000();
    const queries: string[] = [];
    const runner = {
      query: async (sql: string) => {
        queries.push(sql);
        return [];
      },
    } as unknown as QueryRunner;

    await migration.up(runner);
    await migration.down(runner);

    expect(queries[0]).toContain('ADD COLUMN IF NOT EXISTS "counted_by_id" integer');
    expect(queries[0]).toContain('ADD COLUMN IF NOT EXISTS "counted_by" character varying');
    expect(queries[1]).toContain('DROP COLUMN IF EXISTS "counted_by"');
    expect(queries[1]).toContain('DROP COLUMN IF EXISTS "counted_by_id"');
  });
});
