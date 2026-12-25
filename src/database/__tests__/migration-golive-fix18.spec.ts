import { DataSource, QueryRunner } from 'typeorm';
import { ENTITIES } from '../entities';
import { ProductionOrderActualCost1795688820000 } from '../migrations/1795688820000-ProductionOrderActualCost';

describe('ProductionOrderActualCost migration (1795688820000)', () => {
  it('registers actual cost columns at the end of production_orders entity', async () => {
    const ds = new DataSource({ type: 'postgres', entities: ENTITIES });
    await (ds as any).buildMetadatas();

    const meta = ds.getMetadata('production_orders');
    const colNames = meta.columns.map((c) => c.databaseName);
    expect(colNames.slice(-5)).toEqual([
      'actual_material_cost',
      'actual_quantity',
      'actual_unit_cost',
      'cost_snapshot',
      'standard_cost_snapshot',
    ]);
    const byName = (n: string) => meta.columns.find((c) => c.databaseName === n)!;
    expect(byName('actual_material_cost')).toMatchObject({ type: 'numeric', precision: 18, scale: 4, isNullable: true });
    expect(byName('actual_quantity')).toMatchObject({ type: 'numeric', precision: 15, scale: 2, isNullable: true });
    expect(byName('actual_unit_cost')).toMatchObject({ type: 'numeric', precision: 18, scale: 4, isNullable: true });
    expect(byName('cost_snapshot')).toMatchObject({ type: 'jsonb', isNullable: true });
    expect(byName('standard_cost_snapshot')).toMatchObject({ type: 'jsonb', isNullable: true });
    const salesColumns = ds.getMetadata('sales_order_items').columns;
    expect(salesColumns.at(-1)).toMatchObject({ databaseName: 'expected_cost_snapshot', type: 'jsonb', isNullable: true });
    for (const n of ['actual_material_cost', 'actual_quantity', 'actual_unit_cost', 'cost_snapshot']) {
      expect(byName(n).default).toBeUndefined();
    }
  });

  it('adds and drops the columns cleanly', async () => {
    const migration = new ProductionOrderActualCost1795688820000();
    const queries: string[] = [];
    const runner = {
      query: async (sql: string) => {
        queries.push(sql);
        return [];
      },
    } as unknown as QueryRunner;

    await migration.up(runner);
    await migration.down(runner);

    expect(queries[0]).toContain('ADD "actual_material_cost" numeric(18,4)');
    expect(queries[0]).toContain('ADD "actual_quantity" numeric(15,2)');
    expect(queries[0]).toContain('ADD "actual_unit_cost" numeric(18,4)');
    expect(queries[0]).toContain('ADD "cost_snapshot" jsonb');
    expect(queries[1]).toContain('DROP COLUMN "cost_snapshot"');
    expect(queries[1]).toContain('DROP COLUMN "actual_material_cost"');
  });
});
