import { DataSource, Table, TableForeignKey } from 'typeorm';
import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner';
import { ENTITIES } from '../entities';
import { CostFormulaStore1795318750000 } from '../migrations/1795318750000-CostFormulaStore';

describe('Migration 1795318750000 (CostFormulaStore)', () => {
  it('matches TypeORM Postgres DDL parity for cost_formula_definitions, cost_formula_versions and stock_history additions and reverts cleanly', async () => {
    const ds = new DataSource({
      type: 'postgres',
      entities: ENTITIES,
    });
    await (ds as any).buildMetadatas();

    const expectedTableSqls: string[] = [];
    const schemaQr = new PostgresQueryRunner(ds.driver as any, 'master');
    (schemaQr as any).query = async (q: string) => {
      if (String(q).includes('current_schema()')) {
        return [{ current_schema: 'public' }];
      }
      expectedTableSqls.push(q.trim());
      return [];
    };

    const targetTables = ['cost_formula_definitions', 'cost_formula_versions'];
    for (const tableName of targetTables) {
      const meta = ds.getMetadata(tableName);
      const table = Table.create(meta, ds.driver);
      // This column is added by VersionWeightedAverageCost.
      table.columns = table.columns.filter((column) => column.name !== 'supersedes_version_id');
      await schemaQr.createTable(table, false, true, true);
    }
    for (const tableName of targetTables) {
      const meta = ds.getMetadata(tableName);
      const table = Table.create(meta, ds.driver);
      for (const fk of meta.foreignKeys) {
        await schemaQr.createForeignKey(table, TableForeignKey.create(fk, ds.driver));
      }
    }

    const migration = new CostFormulaStore1795318750000();
    const upQueries: string[] = [];
    const downQueries: string[] = [];

    await migration.up({
      query: async (q: string) => {
        upQueries.push(q.trim());
        return [];
      },
    } as any);

    const stockHistoryIdx = upQueries.findIndex((q) =>
      q.startsWith('ALTER TABLE "stock_history"'),
    );
    expect(stockHistoryIdx).toBeGreaterThan(0);

    const newTableUpQueries = upQueries.slice(0, stockHistoryIdx);
    expect(newTableUpQueries).toEqual(expectedTableSqls);

    const stockHistoryUpQueries = upQueries.slice(stockHistoryIdx);
    expect(stockHistoryUpQueries).toHaveLength(3);
    expect(stockHistoryUpQueries[0]).toContain('ADD COLUMN IF NOT EXISTS "unit_cost" numeric(18,4)');
    expect(stockHistoryUpQueries[0]).toContain('ADD COLUMN IF NOT EXISTS "cost_before" numeric(18,4)');
    expect(stockHistoryUpQueries[0]).toContain('ADD COLUMN IF NOT EXISTS "cost_after" numeric(18,4)');
    expect(stockHistoryUpQueries[0]).toContain('ADD COLUMN IF NOT EXISTS "formula_version_id" integer');
    expect(stockHistoryUpQueries[0]).toContain('ADD COLUMN IF NOT EXISTS "cost_inputs_snapshot" jsonb');
    expect(stockHistoryUpQueries[1]).toContain('CREATE INDEX IF NOT EXISTS "IDX_stock_history_formula_version_id"');
    expect(stockHistoryUpQueries[2]).toContain('FK_stock_history_formula_version');

    await migration.down({
      query: async (q: string) => {
        downQueries.push(q.trim());
        return [];
      },
    } as any);

    expect(downQueries.some((q) => q.includes('DROP CONSTRAINT IF EXISTS "FK_stock_history_formula_version"'))).toBe(true);
    expect(downQueries.some((q) => q.includes('DROP INDEX IF EXISTS "IDX_stock_history_formula_version_id"'))).toBe(true);
    expect(downQueries.some((q) => q.includes('DROP COLUMN IF EXISTS "cost_inputs_snapshot"'))).toBe(true);
    expect(downQueries.some((q) => q.includes('DROP TABLE IF EXISTS "cost_formula_versions"'))).toBe(true);
    expect(downQueries.some((q) => q.includes('DROP TABLE IF EXISTS "cost_formula_definitions"'))).toBe(true);
  });
});
