import { DataSource, Table, TableForeignKey } from 'typeorm';
import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner';
import { ENTITIES } from '../entities';
import { SalesReturnAccountingAndVat1795318030000 } from '../migrations/1795318030000-SalesReturnAccountingAndVat';

describe('Migration 1795318030000 (SalesReturnAccountingAndVat)', () => {
  it('matches TypeORM Postgres DDL parity for sales_return_settlements and sales_return_vat_links and reverts cleanly', async () => {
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

    const targetTables = ['sales_return_settlements', 'sales_return_vat_links'];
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

    const migration = new SalesReturnAccountingAndVat1795318030000();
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

    expect(downQueries.some((q) => q.includes('DROP TABLE "sales_return_vat_links"'))).toBe(true);
    expect(downQueries.some((q) => q.includes('DROP TABLE "sales_return_settlements"'))).toBe(true);
  });
});
