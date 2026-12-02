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
    for (const tableName of targetTables) {
      const meta = ds.getMetadata(tableName);
      const table = Table.create(meta, ds.driver);
      await schemaQr.createTable(table, false, true, true);
    }
    for (const tableName of targetTables) {
      const meta = ds.getMetadata(tableName);
      const table = Table.create(meta, ds.driver);
      for (const fk of meta.foreignKeys) {
        await schemaQr.createForeignKey(table, TableForeignKey.create(fk, ds.driver));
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
