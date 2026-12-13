import { DataSource, Table, TableForeignKey } from 'typeorm';
import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner';
import { ENTITIES } from '../entities';
import { SalesReturns1795318020000 } from '../migrations/1795318020000-SalesReturns';

describe('Migration 1795318020000 (SalesReturns)', () => {
  it('matches TypeORM Postgres DDL parity for sales_returns and sales_return_items and reverts cleanly', async () => {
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

    const targetTables = ['sales_returns', 'sales_return_items'];
    // Cột thêm bởi migration sau (1795338660000-AddPosReturnFields) — không thuộc phạm vi migration này.
    const laterColumns = new Set(['pos_shift_id', 'request_fingerprint']);
    const tableAtThisMigration = (tableName: string) => {
      const table = Table.create(ds.getMetadata(tableName), ds.driver);
      table.columns = table.columns.filter((c) => !laterColumns.has(c.name));
      table.indices = table.indices.filter((i) => !i.columnNames.some((c) => laterColumns.has(c)));
      return table;
    };
    for (const tableName of targetTables) {
      await schemaQr.createTable(tableAtThisMigration(tableName), false, true, true);
    }
    for (const tableName of targetTables) {
      const meta = ds.getMetadata(tableName);
      const table = tableAtThisMigration(tableName);
      for (const fk of meta.foreignKeys) {
        const tableFk = TableForeignKey.create(fk, ds.driver);
        if (tableFk.columnNames.some((c) => laterColumns.has(c))) continue;
        await schemaQr.createForeignKey(table, tableFk);
      }
    }

    const migration = new SalesReturns1795318020000();
    const upQueries: string[] = [];
    const downQueries: string[] = [];

    await migration.up({
      query: async (q: string) => {
        upQueries.push(q.trim());
        return [];
      },
    } as any);

    expect(upQueries.slice(0, expectedSqls.length)).toEqual(expectedSqls);
    expect(upQueries.some((q) => q.includes('ALTER TABLE "sales_return_stock_lines" ADD CONSTRAINT "FK_sales_return_stock_lines_return_id"'))).toBe(true);
    expect(upQueries.some((q) => q.includes('ALTER TABLE "sales_return_stock_lines" ADD CONSTRAINT "FK_sales_return_stock_lines_return_item_id"'))).toBe(true);

    await migration.down({
      query: async (q: string) => {
        downQueries.push(q.trim());
        return [];
      },
    } as any);

    expect(downQueries.some((q) => q.includes('DROP TABLE "sales_return_items"'))).toBe(true);
    expect(downQueries.some((q) => q.includes('DROP TABLE "sales_returns"'))).toBe(true);
  });
});
