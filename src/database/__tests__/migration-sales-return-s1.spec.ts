import { DataSource, Table, TableForeignKey } from 'typeorm';
import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner';
import { ENTITIES } from '../entities';
import { SalesReturnSourcesAndLedger1795318010000 } from '../migrations/1795318010000-SalesReturnSourcesAndLedger';

describe('Migration 1795318010000 (SalesReturnSourcesAndLedger)', () => {
  it('matches TypeORM Postgres DDL parity for sales_issue_allocations and sales_return_stock_lines and reverts cleanly', async () => {
    const ds = new DataSource({
      type: 'postgres',
      entities: ENTITIES,
    });
    await (ds as any).buildMetadatas();

    const expectedSqls: string[] = [];
    const schemaQr = new PostgresQueryRunner(ds.driver as any, 'master');
    (schemaQr as any).query = async (q: string) => {
      if (String(q).includes('current_schema()')) {
        return [{ current_schema: 'public' }];
      }
      expectedSqls.push(q.trim());
      return [];
    };

    const targetTables = ['sales_issue_allocations', 'sales_return_stock_lines'];
    for (const tableName of targetTables) {
      const meta = ds.getMetadata(tableName);
      const table = Table.create(meta, ds.driver);
      await schemaQr.createTable(table, false, true, true);
    }
    for (const tableName of targetTables) {
      const meta = ds.getMetadata(tableName);
      const table = Table.create(meta, ds.driver);
      // FK tới sales_returns / sales_return_items do migration 1795318020000 thêm sau.
      for (const fk of meta.foreignKeys.filter(
        (f) => !['sales_returns', 'sales_return_items'].includes(f.referencedTablePath),
      )) {
        await schemaQr.createForeignKey(table, TableForeignKey.create(fk, ds.driver));
      }
    }

    const migration = new SalesReturnSourcesAndLedger1795318010000();
    const upQueries: string[] = [];
    const downQueries: string[] = [];

    await migration.up({
      query: async (q: string) => {
        upQueries.push(q.trim());
        return [];
      },
    } as any);

    expect(upQueries).toEqual(expectedSqls);

    await migration.down({
      query: async (q: string) => {
        downQueries.push(q.trim());
        return [];
      },
    } as any);

    expect(downQueries.some((q) => q.includes('DROP TABLE "sales_return_stock_lines"'))).toBe(true);
    expect(downQueries.some((q) => q.includes('DROP TABLE "sales_issue_allocations"'))).toBe(true);
    expect(downQueries.filter((q) => q.includes('DROP CONSTRAINT'))).toHaveLength(9);
    expect(downQueries.filter((q) => q.includes('DROP INDEX'))).toHaveLength(12);
  });
});
